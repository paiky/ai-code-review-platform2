from __future__ import annotations

import json
from typing import Any

from sqlalchemy import delete, select
from sqlalchemy.orm import Session

from app.change_analysis.service import summarize_changes_without_rule_matching
from app.code_quality.models import (
    CodeQualityFixPreview,
    CodeQualityPushReviewGateDecision,
    CodeQualityReviewProgressEvent,
    CodeQualityReviewResult,
    CodeQualitySchedulerJob,
)
from app.code_quality.repository import has_historical_review, protect_historical_review
from app.core.errors import AppError
from app.core.json_utils import read_json_array
from app.project_integration.repository import find_project_by_id, project_review_binding
from app.project_integration.service import (
    _build_gitlab_changed_files_summary,
    handle_gitlab_webhook,
    process_existing_review_task,
)
from app.project_integration.models import GitLabMergeRequestEvent, GitLabPushEvent, Project
from app.project_integration import gitlab_client
from app.review_record.models import AUTO_FIX_REVIEW_TRIGGER, RETIRED_RULE_RISK_LEVEL, NotificationRecord, ReviewResult, ReviewTask
from app.review_record.repository import (
    auto_fix_review_files,
    create_review_task,
    get_review_task_detail,
    mark_task_failed,
    mark_task_success,
    save_change_analysis,
)


def create_manual_review(db: Session, request: dict[str, Any]) -> dict:
    project_id = request.get("projectId")
    if project_id is None:
        raise AppError("VALIDATION_ERROR", "projectId is required", 400)
    project = find_project_by_id(db, int(project_id))
    if project is None:
        raise AppError("RESOURCE_NOT_FOUND", f"Project not found: {project_id}", 404)

    changed_files = request.get("changedFiles") or []
    binding = project_review_binding(db, project.id)
    template_code = request.get("templateCode") or project.default_template_code
    profile_code = request.get("profileCode") or binding.profile_code
    task = create_review_task(
        db,
        project_id=project.id,
        trigger_type="MANUAL",
        external_source_id=None,
        external_url=None,
        source_branch=request.get("sourceBranch"),
        target_branch=request.get("targetBranch"),
        commit_sha=None,
        before_sha=None,
        after_sha=None,
        author_name=request.get("authorName"),
        author_username=request.get("authorUsername"),
        template_code=template_code,
        code_quality_profile_code=profile_code,
    )

    try:
        analysis = summarize_changes_without_rule_matching(changed_files, request.get("diffText"))
        result = save_change_analysis(db, task=task, analysis=analysis)
        mark_task_success(task, result.rule_risk_level)
        db.commit()
        return {
            "taskId": task.id,
            "status": "SUCCESS",
            "templateCode": template_code,
            "targetType": None,
            "targetTypes": [],
            "profileCode": profile_code,
            "reminderCardEnabled": result.reminder_card_enabled,
            "riskLevel": result.rule_risk_level,
        }
    except Exception as exception:
        mark_task_failed(task, str(exception))
        db.commit()
        raise


def historical_rerun_source(db: Session, task_id: int, version: str) -> dict:
    from app.auto_fix.gitlab import full_sha

    task = db.get(ReviewTask, task_id)
    if task is None:
        raise AppError("RESOURCE_NOT_FOUND", "Review task not found", 404)
    if task.trigger_type not in {"GITLAB_MR_WEBHOOK", "GITLAB_PUSH_WEBHOOK"}:
        raise AppError("BAD_REQUEST", "所选任务缺少可核实的 GitLab 差异版本", 400)
    base, head = task.before_sha, task.after_sha or task.commit_sha
    if version == "current" and task.trigger_type == "GITLAB_MR_WEBHOOK":
        project = db.get(Project, task.project_id)
        detail = gitlab_client.get_merge_request_detail(project.git_project_id, task.external_source_id)
        base, head = detail.get("baseSha"), detail.get("headSha")
    elif version != "original":
        raise AppError("VALIDATION_ERROR", "该任务不支持所选版本", 400)
    if not full_sha(base) or not full_sha(head) or set(base) == {"0"} or set(head) == {"0"}:
        raise AppError("REVIEW_VERSION_UNAVAILABLE", "无法核实所选版本的完整提交", 409)
    return {"version": version, "baseSha": base, "headSha": head}


def rerun_review_task(db: Session, source_task_id: int, revision: dict | None = None) -> dict:
    source = get_review_task_detail(db, source_task_id)
    if source["triggerType"] not in {"GITLAB_MR_WEBHOOK", "GITLAB_PUSH_WEBHOOK"}:
        raise AppError("BAD_REQUEST", "Only GitLab webhook tasks can be rerun", 400)
    if revision is not None or has_historical_review(db, source_task_id):
        from app.agent_review_spike.diff import has_complete_hunks
        from app.code_quality.service import _single_file_diff_text, create_manual_review as create_agent_review

        if not revision:
            raise AppError("REVIEW_VERSION_REQUIRED", "请确认新审查的版本和完整提交", 409)
        selected = historical_rerun_source(db, source_task_id, revision.get("version"))
        if selected != revision:
            raise AppError("REVIEW_VERSION_CHANGED", "版本已变化，请重新确认提交", 409)
        task = db.get(ReviewTask, source_task_id)
        project = db.get(Project, task.project_id)
        base, head = selected["baseSha"], selected["headSha"]
        if task.trigger_type == "GITLAB_MR_WEBHOOK":
            diffs = gitlab_client.list_merge_request_version_diffs(
                project.git_project_id, task.external_source_id, base, head, require_complete=True,
            )
        else:
            diffs = gitlab_client.compare(project.git_project_id, base, head, exact_range=True)
        files = _build_gitlab_changed_files_summary(diffs, "gitlab_api")["files"]
        if not files or any(
            file.get("collapsed") or file.get("tooLarge") or not has_complete_hunks((file.get("diffText") or "").rstrip("\r\n"))
            for file in files
        ):
            raise AppError("REVIEW_VERSION_UNAVAILABLE", "无法取得所选提交的完整 diff", 409)
        result = create_agent_review(db, {
            "projectId": task.project_id, "profileCode": task.code_quality_profile_code,
            "reviewEngine": "AGENT",
            "baseRef": base, "commitSha": head, "title": f"任务 #{task.id} 的独立审查",
            "changedFiles": files, "diffText": "\n".join(_single_file_diff_text(file) for file in files),
        }, confirmed_base_sha=base)
        return {**result, "sourceTaskId": source_task_id, **selected}
    raw_payload = source.get("rawPayload")
    if not isinstance(raw_payload, dict):
        raise AppError("BAD_REQUEST", "Source task raw payload is missing", 400)
    response = handle_gitlab_webhook(db, None, raw_payload, is_manual_rerun=True)
    return {
        "sourceTaskId": source_task_id,
        "taskId": response.get("taskId"),
        "status": response.get("status"),
        "triggerType": source["triggerType"],
    }


def rerun_review_task_in_place(db: Session, task_id: int) -> dict:
    task = db.get(ReviewTask, task_id)
    if task is None:
        raise AppError("RESOURCE_NOT_FOUND", f"Review task not found: {task_id}", 404)
    if task.trigger_type not in {"GITLAB_MR_WEBHOOK", "GITLAB_PUSH_WEBHOOK"}:
        raise AppError("BAD_REQUEST", "Only GitLab webhook tasks can be rerun in place", 400)
    protect_historical_review(db, task.id)
    if db.scalar(
        select(ReviewResult.id).where(
            ReviewResult.task_id == task.id, ReviewResult.risk_level != RETIRED_RULE_RISK_LEVEL,
        ).limit(1)
    ) is not None:
        raise AppError("HISTORICAL_RULE_CARD", "原任务保留历史规则卡，请选择「复制为新任务重跑」。", 409)
    if task.target_type or read_json_array(task.target_types_json):
        raise AppError("HISTORICAL_TARGET_SNAPSHOT", "请复制为新任务重跑，以保留原端类型快照", 409)
    changed_files = _refresh_mr_task_for_in_place_rerun(db, task) or _changed_files_for_task(db, task)
    _reset_task_for_in_place_rerun(db, task)
    try:
        result = process_existing_review_task(db, task, changed_files, None)
        db.commit()
        return {
            "sourceTaskId": task_id,
            "taskId": task_id,
            "status": "SUCCESS",
            "triggerType": task.trigger_type,
            "riskLevel": result["riskLevel"],
            "mode": "IN_PLACE",
        }
    except Exception as exception:
        mark_task_failed(task, str(exception))
        db.commit()
        raise


def _refresh_mr_task_for_in_place_rerun(db: Session, task: ReviewTask) -> list[dict[str, Any]] | None:
    if task.trigger_type != "GITLAB_MR_WEBHOOK":
        return None
    from app.agent_review.models import AgentReviewSettings
    from app.agent_review.repository import selected_agent_runtime_snapshot
    from app.agent_review.runtime import OPENAI_CHAT_RUNNER, OPENAI_RESPONSES_RUNNER

    settings = db.get(AgentReviewSettings, 1)
    local_git = settings and settings.enabled and selected_agent_runtime_snapshot(db)["runnerType"] in (
        OPENAI_CHAT_RUNNER, OPENAI_RESPONSES_RUNNER,
    )
    project = db.get(Project, task.project_id)
    event_record = db.query(GitLabMergeRequestEvent).filter_by(task_id=task.id).first()
    if project is None or event_record is None or not project.git_project_id or not task.external_source_id:
        if local_git:
            raise AppError("REVIEW_VERSION_UNAVAILABLE", "原地重跑缺少 MR 的项目或事件标识", 409)
        return None
    try:
        detail = gitlab_client.get_merge_request_detail(project.git_project_id, task.external_source_id)
    except AppError:
        if local_git:
            raise
        return None
    if local_git and not (detail.get("baseSha") and detail.get("headSha")):
        raise AppError("REVIEW_VERSION_UNAVAILABLE", "无法确认本次重跑的 MR 提交范围", 409)
    task.commit_sha = detail.get("commitSha") or task.commit_sha
    task.before_sha = detail.get("baseSha") or task.before_sha
    task.after_sha = detail.get("headSha") or task.after_sha or task.commit_sha
    try:
        if local_git:
            files = gitlab_client.list_merge_request_version_diffs(
                project.git_project_id, task.external_source_id, detail["baseSha"], detail["headSha"],
            )
            if not files:
                raise AppError("REVIEW_VERSION_UNAVAILABLE", "未取得本次重跑的 MR 版本清单", 409)
        else:
            files = gitlab_client.list_merge_request_diffs(project.git_project_id, task.external_source_id)
    except AppError:
        if local_git:
            raise
        return None
    summary = _build_gitlab_changed_files_summary(files, "gitlab_api")
    event_record.changed_files_summary = json.dumps(summary, ensure_ascii=False)
    return summary.get("files", [])


def get_diff_context(db: Session, task_id: int, file_path: str, view_type: str = "DIFF") -> dict[str, Any]:
    task = db.get(ReviewTask, task_id)
    if task is None:
        raise AppError("RESOURCE_NOT_FOUND", f"Review task not found: {task_id}", 404)
    if task.trigger_type not in {"GITLAB_MR_WEBHOOK", "GITLAB_PUSH_WEBHOOK", AUTO_FIX_REVIEW_TRIGGER}:
        raise AppError("BAD_REQUEST", "Diff context is only available for GitLab webhook tasks", 400)
    project = db.get(Project, task.project_id)
    if project is None:
        raise AppError("RESOURCE_NOT_FOUND", f"Project not found: {task.project_id}", 404)
    normalized_view_type = str(view_type or "DIFF").strip().upper()
    if task.trigger_type == AUTO_FIX_REVIEW_TRIGGER and normalized_view_type == "FIX_PREVIEW":
        raise AppError("BAD_REQUEST", "Auto-fix round reviews are read-only", 400)
    if normalized_view_type not in {"DIFF", "FIX_PREVIEW"}:
        raise AppError("VALIDATION_ERROR", f"Unsupported viewType: {view_type}", 400)
    normalized_path = _normalize_file_path(file_path)
    if not normalized_path:
        raise AppError("VALIDATION_ERROR", "filePath is required", 400)
    changed_file = _find_changed_file(_changed_files_for_task(db, task), normalized_path)
    if changed_file is None:
        raise AppError("BAD_REQUEST", f"File path is not part of task changes: {file_path}", 400)
    if normalized_view_type == "FIX_PREVIEW":
        return _fix_preview_context(task, project.git_project_id, changed_file, normalized_path)
    return _diff_context(task, project.git_project_id, changed_file, normalized_path)


def _changed_files_for_task(db: Session, task: ReviewTask) -> list[dict[str, Any]]:
    if task.trigger_type == AUTO_FIX_REVIEW_TRIGGER:
        return (auto_fix_review_files(db, task.id) or {}).get("files", [])
    event_record = None
    if task.trigger_type == "GITLAB_MR_WEBHOOK":
        event_record = db.query(GitLabMergeRequestEvent).filter_by(task_id=task.id).first()
    elif task.trigger_type == "GITLAB_PUSH_WEBHOOK":
        event_record = db.query(GitLabPushEvent).filter_by(task_id=task.id).first()
    summary = getattr(event_record, "changed_files_summary", None)
    if not summary:
        raise AppError("BAD_REQUEST", "Source task changed files summary is missing", 400)
    import json

    parsed = json.loads(summary)
    files = parsed.get("files") if isinstance(parsed, dict) else None
    if not isinstance(files, list) or not files:
        raise AppError("BAD_REQUEST", "Source task changed files are missing", 400)
    return files


def _find_changed_file(changed_files: list[dict[str, Any]], requested_path: str) -> dict[str, Any] | None:
    for changed_file in changed_files:
        if not isinstance(changed_file, dict):
            continue
        candidates = {
            _normalize_file_path(changed_file.get("path")),
            _normalize_file_path(changed_file.get("oldPath")),
            _normalize_file_path(changed_file.get("newPath")),
        }
        if requested_path in candidates:
            return changed_file
    return None


def _normalize_file_path(value: Any) -> str:
    normalized = str(value or "").strip().replace("\\", "/").lstrip("/")
    if normalized.startswith("a/") or normalized.startswith("b/"):
        normalized = normalized[2:]
    return normalized


def _changed_file_is(changed_file: dict[str, Any], flag: str, change_type: str) -> bool:
    return bool(changed_file.get(flag) or str(changed_file.get("changeType") or "").upper() == change_type)


def _diff_context(
    task: ReviewTask,
    git_project_id: str,
    changed_file: dict[str, Any],
    requested_path: str,
) -> dict[str, Any]:
    left = None
    right = None
    if not _changed_file_is(changed_file, "newFile", "ADDED"):
        if not task.before_sha:
            raise AppError("BAD_REQUEST", "Diff context base ref is unavailable for this task", 400)
        left_path = _normalize_file_path(changed_file.get("oldPath") or changed_file.get("path") or requested_path)
        left = _source_side(git_project_id, left_path, task.before_sha)
    if not _changed_file_is(changed_file, "deletedFile", "DELETED"):
        head_ref = task.after_sha or task.commit_sha
        if not head_ref:
            raise AppError("BAD_REQUEST", "Diff context head ref is unavailable for this task", 400)
        right_path = _normalize_file_path(changed_file.get("newPath") or changed_file.get("path") or requested_path)
        right = _source_side(git_project_id, right_path, head_ref)
    return _context_payload(task, requested_path, "DIFF", left, right)


def _fix_preview_context(
    task: ReviewTask,
    git_project_id: str,
    changed_file: dict[str, Any],
    requested_path: str,
) -> dict[str, Any]:
    if _changed_file_is(changed_file, "deletedFile", "DELETED"):
        raise AppError("BAD_REQUEST", "Fix preview context is unavailable for deleted files", 400)
    head_ref = task.after_sha or task.commit_sha
    if not head_ref:
        raise AppError("BAD_REQUEST", "Fix preview context head ref is unavailable for this task", 400)
    current_path = _normalize_file_path(changed_file.get("newPath") or changed_file.get("path") or requested_path)
    return _context_payload(task, requested_path, "FIX_PREVIEW", _source_side(git_project_id, current_path, head_ref), None)


def _source_side(git_project_id: str, file_path: str, ref: str) -> dict[str, Any]:
    return {
        "path": file_path,
        "ref": ref,
        "lines": gitlab_client.get_raw_file(git_project_id, file_path, ref),
    }


def _context_payload(
    task: ReviewTask,
    file_path: str,
    view_type: str,
    left: dict[str, Any] | None,
    right: dict[str, Any] | None,
) -> dict[str, Any]:
    return {
        "taskId": task.id,
        "filePath": file_path,
        "viewType": view_type,
        "language": _language_for_path(file_path),
        "left": left,
        "right": right,
    }


def _language_for_path(file_path: str) -> str:
    suffix = file_path.rsplit(".", 1)[-1].lower() if "." in file_path else ""
    return {
        "java": "java",
        "py": "python",
        "js": "javascript",
        "jsx": "jsx",
        "ts": "typescript",
        "tsx": "tsx",
        "sql": "sql",
        "xml": "xml",
        "json": "json",
        "yml": "yaml",
        "yaml": "yaml",
        "css": "css",
        "scss": "css",
        "sh": "shell",
        "bash": "shell",
        "md": "markdown",
    }.get(suffix, "text")


def _reset_task_for_in_place_rerun(db: Session, task: ReviewTask) -> None:
    from datetime import datetime

    db.execute(delete(CodeQualitySchedulerJob).where(CodeQualitySchedulerJob.task_id == task.id))
    db.execute(delete(CodeQualityFixPreview).where(CodeQualityFixPreview.task_id == task.id))
    db.execute(delete(CodeQualityReviewProgressEvent).where(CodeQualityReviewProgressEvent.task_id == task.id))
    db.execute(delete(CodeQualityReviewResult).where(CodeQualityReviewResult.task_id == task.id))
    db.execute(delete(CodeQualityPushReviewGateDecision).where(CodeQualityPushReviewGateDecision.task_id == task.id))
    db.execute(delete(NotificationRecord).where(NotificationRecord.task_id == task.id))
    db.execute(delete(ReviewResult).where(ReviewResult.task_id == task.id))
    now = datetime.now()
    task.status = "RUNNING"
    task.review_status = "NOT_TRIGGERED"
    task.risk_level = None
    task.error_message = None
    task.started_at = now
    task.finished_at = None
    task.updated_at = now
    db.flush()
