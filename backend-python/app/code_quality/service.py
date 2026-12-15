from __future__ import annotations

from datetime import datetime
from fnmatch import fnmatchcase
import hashlib
import json
import logging
import os
import re
from itertools import count
from queue import PriorityQueue
from threading import Lock, Thread
from typing import Any, Callable
from uuid import uuid4

from sqlalchemy import select
from sqlalchemy.orm import Session

from app.code_quality.severity_policy import read_policy
from app.code_quality.providers import run_fix_provider, test_provider_connection
from app.code_quality.refinement_repository import (
    find_refinement,
    list_refinement_responses,
    refinement_to_response,
    upsert_refinement,
)
from app.code_quality.repository import (
    append_progress,
    cancel_active_scheduler_jobs_for_task,
    cancel_scheduler_job,
    create_profile,
    create_scheduler_job,
    delete_provider,
    delete_progress,
    find_push_gate_decision,
    find_fix_preview_response,
    find_result_response,
    find_result_response_by_key,
    get_profile,
    get_provider,
    get_settings_record,
    has_recent_allowed_push_gate,
    list_ai_review_failure_notifications,
    list_result_responses,
    list_progress,
    list_latest_progress,
    list_group_pass_progress,
    list_fix_preview_responses,
    list_provider_responses,
    list_scheduler_queue_snapshot,
    mark_scheduler_job_finished,
    mark_scheduler_job_running,
    push_gate_to_dict,
    settle_retired_standard_jobs,
    protect_historical_review,
    reset_default_prompt,
    save_fix_preview,
    save_push_gate_decision,
    save_result,
    set_default_provider,
    settings_to_dict,
    update_profile,
    update_provider,
    update_settings_record,
)
from app.code_quality.scheduler_config import PROVIDER_SCHEDULER_CAPACITY
from app.core.database import SessionLocal
from app.core.errors import AppError
from app.core.json_utils import read_json, utc_now
from app.deterministic_checks.service import ensure_deterministic_preflight
from app.code_quality.models import (
    CodeQualityReviewResult,
)
from app.project_integration.models import GitLabMergeRequestEvent, GitLabPushEvent, Project
from app.project_integration.repository import (
    find_project_by_id,
    get_project_review_policy,
    list_project_ai_review_models,
    project_review_binding,
)
from app.review_context.service import build_review_context_pack
from app.notification.service import send_review_summary
from app.review_record.models import AUTO_FIX_REVIEW_TRIGGER, RETIRED_RULE_RISK_LEVEL, ReviewResult, ReviewTask
from app.review_record.repository import (
    create_review_task,
    mark_task_failed,
    mark_task_success,
    refresh_review_status,
    save_notification_records,
)
from app.review_feedback.service import ai_finding_fingerprint
from app.review_rules.catalog import built_in_catalog

_LOGGER = logging.getLogger(__name__)


FIX_PREVIEW_JOB_PRIORITY = 50
REFINEMENT_ALLOWED_SEVERITIES = {"CRITICAL", "MAJOR", "HIGH"}
REFINEMENT_ALLOWED_CONTEXT_STATUSES = {"PARTIAL", "INSUFFICIENT"}
SCHEDULER_MAX_WORKERS = PROVIDER_SCHEDULER_CAPACITY
_DIFF_HUNK = re.compile(r"^@@ -(\d+)(?:,(\d+))? \+(\d+)(?:,(\d+))? @@(?: .*)?$")


class _ProviderJobScheduler:
    def __init__(self, max_workers: int = SCHEDULER_MAX_WORKERS) -> None:
        self.max_workers = max_workers
        self._queue: PriorityQueue[tuple[int, int, int, Callable[..., Any], tuple[Any, ...], dict[str, Any]]] = PriorityQueue()
        self._counter = count()
        self._started = False
        self._lock = Lock()

    def submit(
        self,
        fn: Callable[..., Any],
        *args: Any,
        job_id: int | None = None,
        priority: int = FIX_PREVIEW_JOB_PRIORITY,
        **kwargs: Any,
    ) -> int | None:
        self._ensure_started()
        order = next(self._counter)
        self._queue.put((priority, order, int(job_id or 0), fn, args, kwargs))
        return job_id

    def _ensure_started(self) -> None:
        if self._started:
            return
        with self._lock:
            if self._started:
                return
            for index in range(self.max_workers):
                worker = Thread(
                    target=self._worker,
                    name=f"code-quality-provider-scheduler-{index + 1}",
                    daemon=True,
                )
                worker.start()
            self._started = True

    def _worker(self) -> None:
        while True:
            priority, _order, job_id, fn, args, kwargs = self._queue.get()
            db = SessionLocal()
            try:
                if job_id:
                    if not mark_scheduler_job_running(db, job_id):
                        db.commit()
                        continue
                    db.commit()
                outcome = fn(*args, **kwargs)
                if job_id:
                    mark_scheduler_job_finished(db, job_id, _scheduler_outcome_status(outcome))
                    db.commit()
            except Exception as exception:
                if job_id:
                    mark_scheduler_job_finished(db, job_id, "FAILED", str(exception))
                    db.commit()
            finally:
                db.close()
                self._queue.task_done()


_executor = _ProviderJobScheduler()


def _scheduler_outcome_status(outcome: Any) -> str:
    if isinstance(outcome, dict):
        status = str(outcome.get("status") or "").upper()
        if status in {"SUCCESS", "FAILED", "SKIPPED"}:
            return status
    return "SUCCESS"


def _running_result_payload() -> dict[str, Any]:
    return {
        "status": "RUNNING",
        "overallLevel": None,
        "summary": None,
        "findings": [],
        "rawOutput": None,
        "exitCode": None,
        "errorMessage": None,
        "startedAt": None,
        "finishedAt": None,
    }


def _submit_provider_job(
    db: Session,
    fn: Callable[..., Any],
    *args: Any,
    job_type: str,
    task_id: int,
    project_id: int | None,
    priority: int,
    label: str | None = None,
    finding_index: int | None = None,
    file_path: str | None = None,
    review_key: str | None = None,
) -> int:
    job = create_scheduler_job(
        db,
        job_type=job_type,
        task_id=task_id,
        project_id=project_id,
        review_key=review_key,
        finding_index=finding_index,
        priority=priority,
        label=label,
        file_path=file_path,
    )
    db.commit()
    try:
        _executor.submit(fn, *args, job_id=job.id, priority=priority)
    except TypeError:
        _executor.submit(fn, *args)
    return int(job.id)


def create_manual_review(
    db: Session, request: dict[str, Any], *, confirmed_base_sha: str | None = None,
) -> dict[str, Any]:
    if not _enabled(db):
        raise AppError("BAD_REQUEST", "Code quality review is disabled", 400)
    project_id = request.get("projectId")
    if project_id is None:
        raise AppError("VALIDATION_ERROR", "projectId is required", 400)
    project = find_project_by_id(db, int(project_id))
    if project is None:
        raise AppError("RESOURCE_NOT_FOUND", f"Project not found: {project_id}", 404)
    _validate_review_target(request)
    binding = project_review_binding(db, project.id)
    profile = _resolve_profile(db, request.get("profileCode") or binding.profile_code, project)
    if not profile.enabled:
        raise AppError(
            "BAD_REQUEST",
            f"Code quality review profile is disabled: {profile.profile_code}",
            400,
        )
    from app.agent_review.service import enqueue_agent_review, require_agent_review

    require_agent_review(db, project, request.get("reviewEngine"))
    if not _changed_file_paths(request.get("changedFiles") or []):
        raise AppError("VALIDATION_ERROR", "Agent Review requires changedFiles", 400)
    task = create_review_task(
        db,
        project_id=project.id,
        trigger_type="CODE_QUALITY_MANUAL",
        external_source_id=None,
        external_url=None,
        source_branch=None,
        target_branch=None,
        commit_sha=request.get("commitSha"),
        before_sha=confirmed_base_sha,
        after_sha=request.get("commitSha") if confirmed_base_sha else None,
        author_name=None,
        author_username=None,
        template_code=project.default_template_code,
        code_quality_profile_code=profile.profile_code,
    )
    append_progress(db, task.id, "QUEUED", "INFO", "手动 Agent Review 已创建", profile.profile_code)
    request = {
        **request,
        "severityPolicy": read_policy(db),
        "_deterministicPreflightSummary": ensure_deterministic_preflight(
            db, task.id, changed_files=_manual_preflight_changed_files(request),
        ),
    }
    try:
        agent_response = enqueue_agent_review(
            db,
            task=task,
            project=project,
            profile=profile,
            request=_build_review_request(profile, request),
        )
        return {**agent_response, "reviews": list_result_responses(db, task.id)}
    except AppError as exception:
        if exception.code not in {"AGENT_NO_REVIEWABLE_FILES", "AGENT_SAFE_DIFF_UNAVAILABLE"}:
            mark_task_failed(task, exception.code)
            append_progress(db, task.id, "FAILED", "WARN", "Agent Review 入队失败", exception.code)
            db.commit()
            raise
        _save_agent_sensitive_path_skip(
            db,
            task=task,
            project=project,
            profile=profile,
            changed_files=_changed_file_paths(request.get("changedFiles") or []),
            failure_code=exception.code,
        )
        reviews = list_result_responses(db, task.id)
        return {**reviews[0], "taskId": task.id, "projectId": project.id, "reviews": reviews}


def retry_review_task(db: Session, task_id: int, request: dict[str, Any] | None = None) -> dict[str, Any]:
    request = request or {}
    task = db.get(ReviewTask, task_id)
    if task is None:
        raise AppError("RESOURCE_NOT_FOUND", f"Review task not found: {task_id}", 404)
    project = find_project_by_id(db, task.project_id)
    if project is None:
        raise AppError("RESOURCE_NOT_FOUND", f"Project not found: {task.project_id}", 404)
    if not _enabled(db):
        raise AppError("BAD_REQUEST", "Code quality review is disabled", 400)
    from app.agent_review.service import enqueue_agent_review, require_agent_review

    _validate_review_target(request, allow_review_key=True)
    protect_historical_review(db, task_id)
    require_agent_review(db, project, request.get("reviewEngine"))
    if request.get("reviewKey"):
        from app.agent_review.repository import selected_agent_runtime_snapshot
        from app.agent_review.runtime import runtime_review_key

        runtime = selected_agent_runtime_snapshot(db)
        if request["reviewKey"] != runtime_review_key(runtime["runtimeCode"]):
            raise AppError("VALIDATION_ERROR", "请选择当前 Agent Runtime 对应的 Review", 400)
    severity_policy = read_policy(db)
    profile = _resolve_profile(db, task.code_quality_profile_code, project)
    if not profile.enabled:
        raise AppError("BAD_REQUEST", "Review Profile 已停用", 400)
    review_request = _request_from_task_event(db, task, profile)
    if not review_request["changedFiles"]:
        raise AppError("REVIEW_INPUT_UNAVAILABLE", "此任务缺少可重放的差异，请按指定提交发起新审查", 409)
    preflight_summary = ensure_deterministic_preflight(db, task_id)
    review_request["severityPolicy"] = severity_policy
    review_request["_deterministicPreflightSummary"] = preflight_summary
    response = enqueue_agent_review(
        db,
        task=task,
        project=project,
        profile=profile,
        request=review_request,
        comparison_mode=True,
    )
    return {**response, "reviews": list_result_responses(db, task_id)}


def _validate_review_target(request: dict[str, Any], *, allow_review_key: bool = False) -> None:
    if str(request.get("reviewEngine") or "").strip().upper() in {"STANDARD", "STANDARD_FALLBACK"}:
        raise AppError("STANDARD_REVIEW_RETIRED", "Standard Review 已退役", 409)
    if request.get("comparisonMode"):
        raise AppError("VALIDATION_ERROR", "新审查不支持引擎对照模式", 400)
    if (request.get("reviewKey") and not allow_review_key) or any(
        request.get(name) for name in ("providerCode", "provider", "model")
    ):
        raise AppError("VALIDATION_ERROR", "新审查使用当前 Agent Runtime，请移除旧审查目标", 400)


def _save_agent_sensitive_path_skip(
    db: Session,
    *,
    task: ReviewTask,
    project: Project,
    profile: Any,
    changed_files: list[str],
    failure_code: str,
) -> None:
    from app.agent_review.repository import AGENT_REVIEW_KEY

    excluded_paths = [
        str(path or "").strip().replace("\\", "/")
        for path in changed_files
        if str(path or "").strip()
    ]
    summary = {
        "status": "SKIPPED",
        "fallbackTriggered": False,
        "failureCode": failure_code,
        "failureMessage": "没有可安全发送给 Agent 的变更文件，已停止外部模型审查",
        "totalChangedFileCount": len(excluded_paths),
        "includedFileCount": 0,
        "excludedFileCount": len(excluded_paths),
        "excludedPaths": excluded_paths,
    }
    save_result(
        db,
        task_id=task.id,
        review_key=AGENT_REVIEW_KEY,
        project_id=project.id,
        profile_code=profile.profile_code,
        provider="-",
        model=None,
        display_name="Agent · 安全跳过",
        sort_order=5,
        result={
            "status": "SKIPPED",
            "overallLevel": None,
            "summary": summary["failureMessage"],
            "findings": [],
            "rawOutput": None,
            "exitCode": None,
            "errorMessage": summary["failureMessage"],
            "startedAt": utc_now(),
            "finishedAt": utc_now(),
            "requestedEngine": "AGENT",
            "effectiveEngine": "NONE",
            "agentRunSummary": summary,
        },
    )
    append_progress(
        db,
        task.id,
        "AGENT_ALL_PATHS_EXCLUDED",
        "WARN",
        "全部变更文件均被敏感路径策略排除，未发送给外部模型",
        json.dumps(summary, ensure_ascii=False),
        review_key=AGENT_REVIEW_KEY,
    )
    _sync_task_status_after_review(db, task.id, {"status": "SKIPPED"})
    db.commit()


def _build_agent_completion_context(
    *,
    rule_result_id: int | None,
    focus_change_types: list[str] | None,
    focus_rule_codes: list[str] | None,
    notification_context: dict | None,
    reminder_card_enabled: bool,
) -> dict[str, Any]:
    from app.agent_review.repository import AGENT_COMPLETION_CONTEXT_SCHEMA_VERSION

    return {
        "schemaVersion": AGENT_COMPLETION_CONTEXT_SCHEMA_VERSION,
        "autoNotification": True,
        "ruleResultId": rule_result_id,
        "focusChangeTypes": focus_change_types or [],
        "focusRuleCodes": focus_rule_codes or [],
        "notificationContext": notification_context or {},
        "reminderCardEnabled": reminder_card_enabled,
    }


def _review_config_digest(*values: Any) -> str:
    return hashlib.sha256(json.dumps(values, default=str).encode("utf-8")).hexdigest()


def review_profile_digest(profile: Any) -> str:
    return _review_config_digest(profile.profile_code, profile.enabled, profile.review_instructions)


def review_runtime_digest(runtime: dict[str, Any]) -> str:
    return _review_config_digest(sorted(runtime.items()))


def review_hunk_digest(changed_files: list[dict[str, Any]]) -> str | None:
    files = []
    for file in changed_files:
        path = _normalize_path(file.get("path") or file.get("newPath") or file.get("oldPath"))
        hunks: list[list[str]] = []
        remaining = [0, 0]
        had_change = False
        for line in str(file.get("diffText") or "").splitlines():
            header = _DIFF_HUNK.fullmatch(line)
            if header:
                if any(remaining):
                    return None
                old_start, old_count, new_start, new_count = header.groups()
                remaining = [int(old_count or 1), int(new_count or 1)]
                hunks.append([f"{old_start},{remaining[0]}:{new_start},{remaining[1]}"])
            elif not hunks:
                continue
            elif line.startswith("\\ "):
                hunks[-1].append(line)
            elif line and line[0] in " -+":
                remaining[0] -= int(line[0] in " -")
                remaining[1] -= int(line[0] in " +")
                if min(remaining) < 0:
                    return None
                had_change = had_change or line[0] in "-+"
                hunks[-1].append(line)
            elif line.strip():
                return None
        if not path or not hunks or not had_change or any(remaining):
            return None
        files.append((path, hunks))
    return _review_config_digest(sorted(files)) if files else None


def _review_input_snapshot(
    task: ReviewTask, profile: Any, request: dict[str, Any],
) -> dict[str, Any] | None:
    if task.trigger_type not in {"GITLAB_MR_WEBHOOK", AUTO_FIX_REVIEW_TRIGGER}:
        return None
    base_sha, head_sha = (str(value or "").lower() for value in (task.before_sha, task.after_sha))
    if not all(re.fullmatch(r"[0-9a-f]{40}", sha) and sha != "0" * 40 for sha in (base_sha, head_sha)):
        return None
    if base_sha == head_sha or str(request.get("commitSha") or "").lower() != head_sha:
        return None
    changed_files = request.get("changedFileDetails") or []
    changed_paths = _changed_file_paths(changed_files)
    diff_text = str(request.get("diffText") or "")
    hunk_digest = None
    if all(isinstance(file, dict) for file in changed_files):
        hunk_digest = review_hunk_digest(changed_files)
    expected_diff = _diff_text(changed_files)
    if task.trigger_type == AUTO_FIX_REVIEW_TRIGGER:
        expected_diff = "".join(str(file.get("diffText") or "") for file in changed_files)
    complete = bool(
        diff_text.strip()
        and hunk_digest
        and diff_text == expected_diff
        and changed_paths
        and len(changed_paths) == len(changed_files) == len(set(changed_paths))
        and all(
            isinstance(file, dict)
            and not any(file.get(key) for key in ("collapsed", "tooLarge", "truncated"))
            and str(file.get("diffText") or "").strip()
            for file in changed_files
        )
    )
    snapshot = {
        "executionId": uuid4().hex,
        "baseSha": base_sha,
        "headSha": head_sha,
        "diffSha256": hashlib.sha256(diff_text.encode("utf-8")).hexdigest(),
        "hunkDigest": hunk_digest,
        "profileDigest": review_profile_digest(profile),
        "isPrimary": False,
        "complete": complete,
        "changedPaths": sorted(changed_paths),
    }
    if task.trigger_type == AUTO_FIX_REVIEW_TRIGGER:
        snapshot["changedFiles"] = [
            {
                key: file[key]
                for key in ("path", "oldPath", "newPath", "changeType", "deletedFile", "newFile")
                if key in file
            }
            for file in changed_files if isinstance(file, dict)
        ]
    if len(json.dumps(snapshot, ensure_ascii=False).encode("utf-8")) > 30_000:
        snapshot.pop("changedPaths")
        snapshot.pop("changedFiles", None)
        snapshot["complete"] = False
    return snapshot


def record_auto_fix_candidate(db: Session, saved: CodeQualityReviewResult) -> None:
    snapshot = read_json(saved.review_snapshot_json, {})
    if (
        saved.status != "SUCCESS"
        or saved.effective_engine != "AGENT"
        or not isinstance(snapshot, dict)
        or not snapshot.get("isPrimary")
        or not snapshot.get("complete")
        or snapshot.get("trustedIngress") is not True
    ):
        return
    from app.auto_fix.service import record_review_candidate

    record_review_candidate(db, saved)


def trigger_auto_review(
    db: Session,
    *,
    task_id: int,
    project: Project,
    changed_files: list[dict[str, Any]],
    diff_text: str | None = None,
    rule_result_id: int | None = None,
    risk_card: dict | None = None,
    focus_change_types: list[str] | None = None,
    focus_rule_codes: list[str] | None = None,
    notification_context: dict | None = None,
    reminder_card_enabled: bool = True,
    trusted_auto_fix_ingress: bool = False,
) -> bool:
    task = db.get(ReviewTask, task_id)
    if task is None:
        return False
    if not _enabled(db):
        if task.trigger_type == "GITLAB_PUSH_WEBHOOK":
            _save_push_gate_rejection(
                db,
                task=task,
                changed_files=changed_files,
                risk_card=risk_card,
                focus_change_types=focus_change_types,
                focus_rule_codes=focus_rule_codes,
                reason_code="GLOBAL_DISABLED",
                reason_summary="代码质量 AI Review 全局能力未启用，Push 不会进入 AI Review。",
            )
        return False
    if task.trigger_type == "GITLAB_PUSH_WEBHOOK":
        return _trigger_push_auto_review(
            db,
            task=task,
            project=project,
            changed_files=changed_files,
            diff_text=diff_text,
            rule_result_id=rule_result_id,
            risk_card=risk_card,
            focus_change_types=focus_change_types or [],
            focus_rule_codes=focus_rule_codes or [],
            notification_context=notification_context or {},
            reminder_card_enabled=reminder_card_enabled,
        )
    if task.trigger_type != "GITLAB_MR_WEBHOOK":
        return False
    if list_result_responses(db, task_id):
        return False
    profile = _resolve_auto_profile_or_save_failure(db, task, project)
    if profile is None:
        return False
    ai_policy = get_project_review_policy(db, project)
    _LOGGER.info(
        "Project review trigger decision projectId=%s trigger=MR enabled=%s source=%s",
        project.id,
        bool(ai_policy.get("triggerOnMr")),
        ai_policy.get("source"),
    )
    if not profile.enabled or not ai_policy.get("aiReviewEnabled") or not ai_policy.get("triggerOnMr"):
        return False
    from app.agent_review.service import enqueue_agent_review, require_agent_review

    try:
        require_agent_review(db, project)
    except AppError as exception:
        task.review_status = "SKIPPED"
        task.updated_at = datetime.now()
        append_progress(db, task.id, "SKIPPED", "INFO", exception.message, exception.code)
        return False
    base_request = {
        "severityPolicy": read_policy(db),
        "mode": "DIFF_TEXT",
        "baseRef": task.target_branch,
        "commitSha": task.commit_sha,
        "title": f"{task.trigger_type} {task.external_source_id or ''}".strip(),
        "diffText": diff_text or _diff_text(changed_files),
        "changedFiles": [file.get("path") for file in changed_files if file.get("path")],
        "changedFileDetails": changed_files,
    }
    # Existing automatic repair starts only on CRITICAL and measures convergence on that same scale.
    if trusted_auto_fix_ingress:
        from app.auto_fix.models import AutoFixSettings
        from app.auto_fix.service import schema_ready
        from app.project_integration.repository import project_auto_fix_enabled

        auto_fix = db.get(AutoFixSettings, 1) if schema_ready(db) else None
        if auto_fix and auto_fix.enabled and project_auto_fix_enabled(db, project.id):
            base_request.pop("severityPolicy")
    input_snapshot = (
        _review_input_snapshot(task, profile, base_request)
        if task.trigger_type == "GITLAB_MR_WEBHOOK" or trusted_auto_fix_ingress
        else None
    )
    if input_snapshot is not None and trusted_auto_fix_ingress:
        input_snapshot["trustedIngress"] = True
    delete_progress(db, task.id)
    task.review_status = "REVIEWING"
    task.updated_at = datetime.now()
    preflight_summary = ensure_deterministic_preflight(db, task.id, changed_files=changed_files)
    agent_request = _build_review_request(profile, base_request)
    agent_request["_deterministicPreflightSummary"] = preflight_summary
    if input_snapshot is not None:
        agent_request["_reviewSnapshot"] = {**input_snapshot, "isPrimary": True}
    try:
        enqueue_agent_review(
            db,
            task=task,
            project=project,
            profile=profile,
            request=agent_request,
            completion_context=_build_agent_completion_context(
                rule_result_id=rule_result_id,
                focus_change_types=focus_change_types,
                focus_rule_codes=focus_rule_codes,
                notification_context=notification_context,
                reminder_card_enabled=reminder_card_enabled,
            ),
        )
        return True
    except AppError as exception:
        if exception.code in {"AGENT_NO_REVIEWABLE_FILES", "AGENT_SAFE_DIFF_UNAVAILABLE"}:
            _save_agent_sensitive_path_skip(
                db,
                task=task,
                project=project,
                profile=profile,
                changed_files=base_request["changedFiles"],
                failure_code=exception.code,
            )
            return True
        task.review_status = "REVIEW_FAILED"
        task.updated_at = datetime.now()
        append_progress(db, task.id, "AGENT_PREFLIGHT_FAILED", "WARN", "Agent Review 入队失败", exception.code)
        return False


def _trigger_push_auto_review(
    db: Session,
    *,
    task: ReviewTask,
    project: Project,
    changed_files: list[dict[str, Any]],
    diff_text: str | None,
    rule_result_id: int | None,
    risk_card: dict | None,
    focus_change_types: list[str],
    focus_rule_codes: list[str],
    notification_context: dict,
    reminder_card_enabled: bool,
) -> bool:
    if list_result_responses(db, task.id):
        return False
    profile = _resolve_auto_profile_or_save_failure(db, task, project)
    if profile is None:
        return False
    ai_policy = get_project_review_policy(db, project)
    trigger_enabled = bool(ai_policy.get("triggerOnPush"))
    _LOGGER.info(
        "Project review trigger decision projectId=%s trigger=PUSH enabled=%s source=%s",
        project.id,
        trigger_enabled,
        ai_policy.get("source"),
    )
    if not profile.enabled:
        _save_push_gate_rejection(
            db,
            task=task,
            changed_files=changed_files,
            risk_card=risk_card,
            focus_change_types=focus_change_types,
            focus_rule_codes=focus_rule_codes,
            profile_code=profile.profile_code,
            reason_code="PROFILE_DISABLED",
            reason_summary="当前项目 AI Review Profile 未启用。",
        )
        return False
    if not trigger_enabled:
        _save_push_gate_rejection(
            db,
            task=task,
            changed_files=changed_files,
            risk_card=risk_card,
            focus_change_types=focus_change_types,
            focus_rule_codes=focus_rule_codes,
            profile_code=profile.profile_code,
            reason_code="PROJECT_TRIGGER_DISABLED",
            reason_summary="当前项目 Review 设置未开启 Push 自动触发。",
        )
        return False
    from app.agent_review.service import enqueue_agent_review, require_agent_review

    try:
        require_agent_review(db, project)
    except AppError as exception:
        _save_push_gate_rejection(
            db,
            task=task,
            changed_files=changed_files,
            risk_card=risk_card,
            focus_change_types=focus_change_types,
            focus_rule_codes=focus_rule_codes,
            profile_code=profile.profile_code,
            reason_code=exception.code,
            reason_summary=exception.message,
        )
        return False
    gate = _evaluate_push_gate(
        db,
        task=task,
        profile=profile,
        push_policy=ai_policy,
        provider_code=None,
        changed_files=changed_files,
        diff_text=diff_text,
        risk_card=risk_card,
        focus_change_types=focus_change_types,
        focus_rule_codes=focus_rule_codes,
    )
    _LOGGER.info(
        "Project Push gate decision projectId=%s decision=%s reasonCode=%s source=%s",
        project.id,
        gate.get("decision"),
        gate.get("reason_code"),
        ai_policy.get("source"),
    )
    if gate["decision"] != "ALLOWED":
        save_push_gate_decision(db, **gate)
        task.review_status = "SKIPPED"
        return False

    request_diff_text = diff_text or _diff_text(changed_files)
    base_request = {
        "severityPolicy": read_policy(db),
        "mode": "DIFF_TEXT",
        "baseRef": task.source_branch,
        "commitSha": task.commit_sha,
        "title": f"{task.trigger_type} {task.external_source_id or ''}".strip(),
        "diffText": request_diff_text,
        "changedFiles": [file.get("path") for file in changed_files if file.get("path")],
        "changedFileDetails": changed_files,
    }
    delete_progress(db, task.id)
    task.review_status = "REVIEWING"
    task.updated_at = datetime.now()
    preflight_summary = ensure_deterministic_preflight(db, task.id, changed_files=changed_files)
    gate["ai_review_scheduled"] = True
    save_push_gate_decision(db, **gate)
    agent_request = _build_review_request(profile, base_request)
    agent_request["_deterministicPreflightSummary"] = preflight_summary
    try:
        enqueue_agent_review(
            db,
            task=task,
            project=project,
            profile=profile,
            request=agent_request,
            completion_context=_build_agent_completion_context(
                rule_result_id=rule_result_id,
                focus_change_types=focus_change_types,
                focus_rule_codes=focus_rule_codes,
                notification_context=notification_context,
                reminder_card_enabled=reminder_card_enabled,
            ),
        )
        return True
    except AppError as exception:
        if exception.code in {"AGENT_NO_REVIEWABLE_FILES", "AGENT_SAFE_DIFF_UNAVAILABLE"}:
            _save_agent_sensitive_path_skip(
                db,
                task=task,
                project=project,
                profile=profile,
                changed_files=base_request["changedFiles"],
                failure_code=exception.code,
            )
            return True
        task.review_status = "REVIEW_FAILED"
        task.updated_at = datetime.now()
        append_progress(db, task.id, "AGENT_PREFLIGHT_FAILED", "WARN", "Agent Review 入队失败", exception.code)
        gate["ai_review_scheduled"] = False
        save_push_gate_decision(db, **gate)
        return False


def fail_auto_fix_review(
    db: Session, task_id: int, review_key: str | None, error_message: str,
) -> None:
    review = db.scalar(
        select(CodeQualityReviewResult)
        .where(CodeQualityReviewResult.task_id == task_id)
        .where(CodeQualityReviewResult.review_key == review_key)
    )
    if review is None or review.status != "RUNNING":
        return
    review.status = "FAILED"
    review.error_message = error_message[:1024]
    review.finished_at = utc_now()
    review.updated_at = review.finished_at
    snapshot = read_json(review.review_snapshot_json, {})
    if isinstance(snapshot, dict):
        review.review_snapshot_json = json.dumps({**snapshot, "complete": False}, ensure_ascii=False)
    refresh_review_status(db, task_id)
    _sync_task_status_after_review(db, task_id, {"status": "FAILED", "errorMessage": error_message})


def dispatch_auto_fix_review(
    db: Session,
    *,
    task_id: int,
    source: dict[str, Any],
    diff_text: str,
    changed_files: list[dict[str, Any]],
) -> None:
    task = db.get(ReviewTask, task_id)
    if task is None or task.trigger_type != AUTO_FIX_REVIEW_TRIGGER:
        raise AppError("RESOURCE_NOT_FOUND", "Auto-fix review task not found", 404)
    if source["effectiveEngine"] != "AGENT":
        raise AppError("STANDARD_REVIEW_RETIRED", "Standard 来源的自动修复复审已退役", 409)
    if find_result_response_by_key(db, task_id, source["reviewKey"]):
        return
    project = find_project_by_id(db, task.project_id)
    if project is None:
        raise AppError("RESOURCE_NOT_FOUND", "Auto-fix review project not found", 404)
    profile = get_profile(db, source["profileCode"])
    original_snapshot = source.get("reviewSnapshot") or {}
    if not profile.enabled or review_profile_digest(profile) != original_snapshot.get("profileDigest"):
        raise AppError("AUTO_FIX_REVIEW_CONFIG_CHANGED", "Review profile changed since the original result", 409)
    file_rule_version = original_snapshot.get("fileRuleCatalogVersion")
    if file_rule_version and file_rule_version != built_in_catalog().version:
        raise AppError("AUTO_FIX_REVIEW_CONFIG_CHANGED", "File review rules changed since the original result", 409)
    request = _build_review_request(
        profile,
        {
            "mode": "DIFF_TEXT",
            "baseRef": task.before_sha,
            "commitSha": task.after_sha,
            "title": "自动修复后的复审",
            "diffText": diff_text,
            "changedFiles": changed_files,
            "changedFileDetails": changed_files,
            "model": source["model"],
        },
    )
    review_key = source["reviewKey"]
    snapshot = _review_input_snapshot(task, profile, request)
    if not snapshot or not snapshot["complete"] or task.commit_sha != task.after_sha:
        raise AppError("AUTO_FIX_REVIEW_INPUT_INCOMPLETE", "Auto-fix review requires a complete SHA-bound diff", 409)
    request["reviewKey"] = review_key
    request["_skipFileRules"] = not file_rule_version
    if file_rule_version:
        snapshot["fileRuleCatalogVersion"] = file_rule_version
    request["_reviewSnapshot"] = snapshot
    from app.agent_review.service import enqueue_agent_review, require_agent_review

    if not _enabled(db):
        raise AppError("BAD_REQUEST", "Code quality review is disabled", 409)
    require_agent_review(db, project)
    enqueue_agent_review(
        db,
        task=task,
        project=project,
        profile=profile,
        request=request,
        expected_runtime={
            "runtimeCode": original_snapshot.get("runtimeCode"),
            "runtimeDigest": original_snapshot.get("runtimeDigest"),
            "reviewKey": review_key,
            "provider": source["provider"],
            "model": source["model"],
        },
    )


def finish_unsuccessful_agent_review(db: Session, task: ReviewTask, run) -> dict[str, Any]:
    from app.agent_review.repository import run_to_summary
    from app.agent_review.service import _finish_existing_review_flow
    from app.review_memory.summary import retain_memory_summary

    run.input_json = retain_memory_summary(run.input_json)
    result = {
        **_running_result_payload(),
        "status": "SKIPPED" if run.status == "CANCELLED" else "FAILED",
        "requestedEngine": "AGENT",
        "effectiveEngine": "AGENT",
        "agentRunId": run.id,
        "agentRunSummary": run_to_summary(run),
        "errorMessage": run.failure_message or run.failure_code or "Agent Review failed",
        "startedAt": run.started_at,
        "finishedAt": run.finished_at,
    }
    existing = find_result_response_by_key(db, task.id, run.review_key)
    if existing and (existing.get("agentRunId") != run.id or existing.get("effectiveEngine") != "AGENT"):
        return result
    if (existing or {}).get("reviewSnapshot"):
        result["reviewSnapshot"] = {**existing["reviewSnapshot"], "complete": False}
    saved = save_result(
        db,
        task_id=task.id,
        review_key=run.review_key,
        project_id=task.project_id,
        profile_code=(existing or {}).get("profileCode") or task.code_quality_profile_code,
        provider=run.provider,
        model=run.model,
        display_name=(existing or {}).get("displayName"),
        sort_order=(existing or {}).get("sortOrder") or 5,
        result=result,
    )
    result.update(reviewKey=run.review_key, provider=run.provider, model=run.model)
    _finish_existing_review_flow(db, run, {**result, "_resultId": saved.id})
    return result


def get_push_gate_response(db: Session, task_id: int) -> dict[str, Any]:
    task = db.get(ReviewTask, task_id)
    if task is None:
        raise AppError("RESOURCE_NOT_FOUND", f"Review task not found: {task_id}", 404)
    record = find_push_gate_decision(db, task_id)
    if record is not None:
        return push_gate_to_dict(record)
    return {
        "taskId": task_id,
        "projectId": task.project_id,
        "branchName": task.source_branch,
        "decision": "NOT_EVALUATED",
        "reasonCode": "NOT_EVALUATED",
        "reasonSummary": "该任务尚未进入 Push AI Review 自动审核，或不是 GitLab Push 任务。",
        "aiReviewScheduled": False,
        "profileCode": None,
        "provider": None,
        "metrics": {},
        "matchedRules": [],
        "createdAt": None,
        "updatedAt": None,
    }


def _save_push_gate_rejection(
    db: Session,
    *,
    task: ReviewTask,
    changed_files: list[dict[str, Any]],
    risk_card: dict | None,
    focus_change_types: list[str] | None,
    focus_rule_codes: list[str] | None,
    reason_code: str,
    reason_summary: str,
    profile_code: str | None = None,
    provider: str | None = None,
) -> None:
    task.review_status = "SKIPPED"
    metrics, matched_rules = _push_gate_metrics_and_rules(
        task=task,
        changed_files=changed_files,
        diff_text=None,
        risk_card=risk_card,
        focus_change_types=focus_change_types or [],
        focus_rule_codes=focus_rule_codes or [],
    )
    save_push_gate_decision(
        db,
        task_id=task.id,
        project_id=task.project_id,
        branch_name=task.source_branch,
        profile_code=profile_code,
        provider=provider,
        decision="REJECTED",
        ai_review_scheduled=False,
        reason_code=reason_code,
        reason_summary=reason_summary,
        metrics=metrics,
        matched_rules=matched_rules,
    )


def _evaluate_push_gate(
    db: Session,
    *,
    task: ReviewTask,
    profile,
    push_policy: dict[str, Any],
    provider_code: str | None,
    changed_files: list[dict[str, Any]],
    diff_text: str | None,
    risk_card: dict | None,
    focus_change_types: list[str],
    focus_rule_codes: list[str],
) -> dict[str, Any]:
    request_diff_text = diff_text or _diff_text(changed_files)
    metrics, matched_rules = _push_gate_metrics_and_rules(
        task=task,
        changed_files=changed_files,
        diff_text=request_diff_text,
        risk_card=risk_card,
        focus_change_types=focus_change_types,
        focus_rule_codes=focus_rule_codes,
    )
    branch_patterns = push_policy.get("pushBranchPatterns") or []
    branch_matched = _branch_matches(task.source_branch, branch_patterns)
    matched_rules.append(
        {
            "code": "branch",
            "label": f"分支 {task.source_branch or '-'}",
            "matched": branch_matched,
            "detail": ",".join(branch_patterns),
        }
    )
    if not branch_matched:
        return _push_gate_payload(
            task,
            profile.profile_code,
            provider_code,
            "REJECTED",
            False,
            "BRANCH_NOT_MATCHED",
            "推送分支不在 Push AI Review 自动触发范围内。",
            metrics,
            matched_rules,
        )

    debounce_seconds = int(push_policy.get("pushDebounceSeconds") or 0)
    debounced = has_recent_allowed_push_gate(
        db,
        project_id=task.project_id,
        branch_name=task.source_branch,
        task_id=task.id,
        debounce_seconds=debounce_seconds,
    )
    matched_rules.append(
        {
            "code": "debounce",
            "label": "Debounce 不限制" if debounce_seconds <= 0 else f"{debounce_seconds} 秒内同项目同分支仅触发一次",
            "matched": not debounced,
        }
    )
    if debounced:
        return _push_gate_payload(
            task,
            profile.profile_code,
            provider_code,
            "REJECTED",
            False,
            "DEBOUNCED",
            "同项目同分支近期已有 Push AI Review，本次自动拦截以避免频繁触发。",
            metrics,
            matched_rules,
        )

    diff_available = bool(request_diff_text.strip())
    matched_rules.append({"code": "diffText", "label": "存在可审查 diff 文本", "matched": diff_available})
    if not diff_available:
        return _push_gate_payload(
            task,
            profile.profile_code,
            provider_code,
            "REJECTED",
            False,
            "NO_DIFF_TEXT",
            "本次 Push 没有可提供给模型审查的 diff 文本，仅保留规则提醒结果。",
            metrics,
            matched_rules,
        )

    too_large = (
        _over_limit(metrics["changedFileCount"], push_policy.get("pushMaxChangedFiles"))
        or _over_limit(metrics["diffBytes"], push_policy.get("pushMaxDiffBytes"))
    )
    matched_rules.append(
        {
            "code": "hardLimit",
            "label": "未超过 Push AI Review 硬上限",
            "matched": not too_large,
            "detail": _push_hard_limit_detail(push_policy),
        }
    )
    if too_large:
        return _push_gate_payload(
            task,
            profile.profile_code,
            provider_code,
            "REJECTED",
            False,
            "DIFF_TOO_LARGE",
            "本次 Push 超出 AI Review 自动触发硬上限，避免模型输入失控。",
            metrics,
            matched_rules,
        )

    risk_matched = _risk_matched(metrics)
    large_change = _matches_push_size_policy(metrics, push_policy)
    large_change_detail = _push_large_change_detail(metrics, push_policy)
    matched_rules.append({"code": "riskMatched", "label": "命中高风险或重点提醒", "matched": risk_matched})
    matched_rules.append(
        {
            "code": "largeChange",
            "label": "满足 Push 策略指标",
            "matched": large_change,
            "detail": large_change_detail,
        }
    )
    if large_change:
        return _push_gate_payload(
            task,
            profile.profile_code,
            provider_code,
            "ALLOWED",
            False,
            "LARGE_CHANGE",
            f"Push 审核策略已满足，允许进入 AI Review：{_push_large_change_summary(metrics, push_policy)}。",
            metrics,
            matched_rules,
        )
    return _push_gate_payload(
        task,
        profile.profile_code,
        provider_code,
        "REJECTED",
        False,
        "NOT_SIGNIFICANT",
        f"本次 Push 未满足自动 AI Review 的 Push 审核策略：{large_change_detail}",
        metrics,
        matched_rules,
    )


def _push_gate_payload(
    task: ReviewTask,
    profile_code: str | None,
    provider_code: str | None,
    decision: str,
    ai_review_scheduled: bool,
    reason_code: str,
    reason_summary: str,
    metrics: dict[str, Any],
    matched_rules: list[dict[str, Any]],
) -> dict[str, Any]:
    return {
        "task_id": task.id,
        "project_id": task.project_id,
        "branch_name": task.source_branch,
        "profile_code": profile_code,
        "provider": provider_code,
        "decision": decision,
        "ai_review_scheduled": ai_review_scheduled,
        "reason_code": reason_code,
        "reason_summary": reason_summary,
        "metrics": metrics,
        "matched_rules": matched_rules,
    }


def _push_gate_metrics_and_rules(
    *,
    task: ReviewTask,
    changed_files: list[dict[str, Any]],
    diff_text: str | None,
    risk_card: dict | None,
    focus_change_types: list[str],
    focus_rule_codes: list[str],
) -> tuple[dict[str, Any], list[dict[str, Any]]]:
    risk_items = risk_card.get("riskItems") if isinstance(risk_card, dict) else []
    if not isinstance(risk_items, list):
        risk_items = []
    focus_indicators = risk_card.get("focusIndicators") if isinstance(risk_card, dict) else []
    if not isinstance(focus_indicators, list):
        focus_indicators = []
    matched_change_types = sorted(
        {
            item.get("category")
            for item in risk_items
            if isinstance(item, dict) and item.get("category")
        }
        | {
            change_type
            for indicator in focus_indicators
            if isinstance(indicator, dict) and indicator.get("matched")
            for change_type in (indicator.get("sourceChangeTypes") or [])
        }
    )
    focus_risk_items = [
        item
        for item in risk_items
        if isinstance(item, dict)
        and (
            item.get("category") in focus_change_types
            or item.get("ruleCode") in focus_rule_codes
            or item.get("riskLevel") in {"HIGH", "CRITICAL"}
        )
    ]
    metrics = {
        "changedFileCount": len(changed_files),
        "diffBytes": len((diff_text or "").encode("utf-8")),
        "commitCount": _push_commit_count(task, changed_files),
        "riskLevel": risk_card.get("riskLevel") if isinstance(risk_card, dict) else None,
        "focusRiskItemCount": len(focus_risk_items),
        "matchedChangeTypes": matched_change_types,
        "branch": task.source_branch,
        "compareSource": _changed_files_source(changed_files),
        "newBranchPush": _changed_files_bool_metadata(changed_files, "newBranchPush"),
    }
    matched_rules = [
        {
            "code": "riskLevel",
            "label": f"风险等级 {metrics['riskLevel'] or '-'}",
            "matched": metrics["riskLevel"] in {"HIGH", "CRITICAL"},
        },
        {
            "code": "focusRiskItems",
            "label": f"重点提醒 {metrics['focusRiskItemCount']} 条",
            "matched": metrics["focusRiskItemCount"] > 0,
        },
    ]
    return metrics, matched_rules


def _push_commit_count(task: ReviewTask, changed_files: list[dict[str, Any]]) -> int:
    for file in changed_files:
        if isinstance(file, dict) and file.get("commitCount") is not None:
            try:
                return int(file["commitCount"])
            except (TypeError, ValueError):
                return 0
    return 0


def _changed_files_source(changed_files: list[dict[str, Any]]) -> str | None:
    return _changed_files_metadata(changed_files, "source")


def _changed_files_metadata(changed_files: list[dict[str, Any]], field: str) -> str | None:
    for file in changed_files:
        if isinstance(file, dict) and file.get(field):
            return str(file[field])
    return None


def _changed_files_bool_metadata(changed_files: list[dict[str, Any]], field: str) -> bool:
    return any(isinstance(file, dict) and bool(file.get(field)) for file in changed_files)


def _branch_matches(branch_name: str | None, patterns: list[str]) -> bool:
    if not patterns:
        return True
    if not branch_name:
        return False
    return any(fnmatchcase(branch_name, pattern) for pattern in patterns)


def _over_limit(value: int, limit: int | None) -> bool:
    return limit is not None and limit >= 0 and value > limit


def _reaches_threshold(value: int, threshold: int | None) -> bool:
    return threshold is None or threshold < 0 or value >= threshold


def _matches_push_size_policy(metrics: dict[str, Any], push_policy: dict[str, Any]) -> bool:
    return (
        _reaches_threshold(int(metrics.get("changedFileCount") or 0), push_policy.get("pushMinChangedFiles"))
        and _reaches_threshold(int(metrics.get("diffBytes") or 0), push_policy.get("pushMinDiffBytes"))
        and _reaches_threshold(int(metrics.get("commitCount") or 0), push_policy.get("pushMinCommitCount"))
        and not _over_limit(int(metrics.get("changedFileCount") or 0), push_policy.get("pushMaxChangedFiles"))
        and not _over_limit(int(metrics.get("diffBytes") or 0), push_policy.get("pushMaxDiffBytes"))
    )


def _push_large_change_detail(metrics: dict[str, Any], push_policy: dict[str, Any]) -> str:
    return (
        f"当前：文件数={metrics.get('changedFileCount', 0)}，"
        f"Diff字节={metrics.get('diffBytes', 0)}，"
        f"Commit数={metrics.get('commitCount', 0)}；"
        f"阈值：文件数>={_threshold_label(push_policy.get('pushMinChangedFiles'))}，"
        f"Diff字节>={_threshold_label(push_policy.get('pushMinDiffBytes'))}，"
        f"Commit数>={_threshold_label(push_policy.get('pushMinCommitCount'))}，"
        f"文件数<={_threshold_label(push_policy.get('pushMaxChangedFiles'))}，"
        f"Diff字节<={_threshold_label(push_policy.get('pushMaxDiffBytes'))}；"
        "最小文件数、最小Diff、最小Commit、最大文件数、最大Diff、Debounce全部满足才可放行"
    )


def _push_hard_limit_detail(push_policy: dict[str, Any]) -> str:
    return (
        f"文件数<={_threshold_label(push_policy.get('pushMaxChangedFiles'))}，"
        f"Diff字节<={_threshold_label(push_policy.get('pushMaxDiffBytes'))}"
    )


def _push_large_change_summary(metrics: dict[str, Any], push_policy: dict[str, Any]) -> str:
    checks = [
        ("文件数", metrics.get("changedFileCount", 0), push_policy.get("pushMinChangedFiles")),
        ("Diff字节", metrics.get("diffBytes", 0), push_policy.get("pushMinDiffBytes")),
        ("Commit数", metrics.get("commitCount", 0), push_policy.get("pushMinCommitCount")),
    ]
    matched = [
        f"{label} {value} >= {threshold}"
        for label, value, threshold in checks
        if threshold is not None and threshold >= 0 and _reaches_threshold(int(value or 0), threshold)
    ]
    if push_policy.get("pushMaxChangedFiles", -1) is not None and push_policy.get("pushMaxChangedFiles", -1) >= 0:
        matched.append(f"文件数 {metrics.get('changedFileCount', 0)} <= {push_policy.get('pushMaxChangedFiles')}")
    else:
        matched.append("最大文件数不限制")
    if push_policy.get("pushMaxDiffBytes", -1) is not None and push_policy.get("pushMaxDiffBytes", -1) >= 0:
        matched.append(f"Diff字节 {metrics.get('diffBytes', 0)} <= {push_policy.get('pushMaxDiffBytes')}")
    else:
        matched.append("最大Diff字节不限制")
    debounce_seconds = int(push_policy.get("pushDebounceSeconds") or 0)
    matched.append("Debounce不限制" if debounce_seconds <= 0 else "Debounce已满足")
    return "、".join(matched) if matched else _push_large_change_detail(metrics, push_policy)


def _threshold_label(value: int | None) -> str:
    if value is None or value < 0:
        return "不限制"
    return str(value)


def _risk_matched(metrics: dict[str, Any]) -> bool:
    return metrics.get("riskLevel") in {"HIGH", "CRITICAL"} or int(metrics.get("focusRiskItemCount") or 0) > 0


def get_settings_response(db: Session) -> dict[str, Any]:
    return settings_to_dict(get_settings_record(db))


def update_settings(db: Session, request: dict[str, Any]) -> dict[str, Any]:
    response = update_settings_record(db, request)
    db.commit()
    return response


def get_profile_response(db: Session, profile_code: str) -> dict[str, Any]:
    from app.code_quality.repository import profile_to_dict

    return profile_to_dict(get_profile(db, profile_code))


def create_profile_response(db: Session, request: dict[str, Any]) -> dict[str, Any]:
    response = create_profile(db, request)
    db.commit()
    return response


def update_profile_response(db: Session, profile_code: str, request: dict[str, Any]) -> dict[str, Any]:
    response = update_profile(db, profile_code, request)
    db.commit()
    return response


def reset_default_prompt_response(db: Session, profile_code: str) -> dict[str, Any]:
    response = reset_default_prompt(db, profile_code)
    db.commit()
    return response


def list_provider_response(db: Session) -> list[dict[str, Any]]:
    return list_provider_responses(db)


def delete_provider_response(db: Session, provider_code: str) -> dict[str, Any]:
    response = delete_provider(db, provider_code)
    db.commit()
    return response


def update_provider_response(db: Session, provider_code: str, request: dict[str, Any]) -> list[dict[str, Any]]:
    response = update_provider(db, provider_code, request)
    db.commit()
    return response


def test_provider_response(
    db: Session,
    provider_code: str,
    request: dict[str, Any] | None = None,
) -> dict[str, Any]:
    provider = get_provider(db, provider_code)
    return test_provider_connection(provider, request or {})


def set_default_provider_response(db: Session, provider_code: str) -> dict[str, Any]:
    response = set_default_provider(db, provider_code)
    db.commit()
    return response


def get_result_response(db: Session, task_id: int) -> dict[str, Any] | None:
    result = find_result_response(db, task_id)
    if result is None:
        if db.get(ReviewTask, task_id) is None:
            raise AppError("RESOURCE_NOT_FOUND", f"Review task not found: {task_id}", 404)
        return None
    return result


def list_results_response(db: Session, task_id: int) -> list[dict[str, Any]]:
    if db.get(ReviewTask, task_id) is None:
        raise AppError("RESOURCE_NOT_FOUND", f"Review task not found: {task_id}", 404)
    return list_result_responses(db, task_id)


def get_progress_response(
    db: Session, task_id: int, review_key: str | None = None, *, view: str | None = None,
    run_id: int | None = None, claim_attempt: int | None = None, group_id: int | None = None,
) -> list[dict[str, Any]]:
    if db.get(ReviewTask, task_id) is None:
        raise AppError("RESOURCE_NOT_FOUND", f"Review task not found: {task_id}", 404)
    if view == "latest":
        return list_latest_progress(db, task_id, review_key)
    if view == "groupPasses":
        if not review_key or run_id is None or claim_attempt is None or group_id is None:
            raise AppError("BAD_REQUEST", "Group progress requires reviewKey, runId, claimAttempt and groupId", 400)
        return list_group_pass_progress(db, task_id, review_key, run_id, claim_attempt, group_id)
    return list_progress(db, task_id, review_key)


def get_job_queue_response(db: Session) -> dict[str, Any]:
    return list_scheduler_queue_snapshot(db)


def cancel_job_response(db: Session, job_id: int) -> dict[str, Any]:
    response = cancel_scheduler_job(db, job_id, "用户手动中断调度任务")
    _sync_cancelled_agent_run(db, response)
    append_progress(
        db,
        response["taskId"],
        "JOB_INTERRUPTED",
        "WARNING",
        "调度任务已手动中断",
        f"jobId={job_id}, jobType={response.get('jobType')}, status={response.get('status')}",
        review_key=response.get("reviewKey"),
    )
    db.commit()
    return response


def cancel_task_jobs_response(db: Session, task_id: int, request: dict[str, Any] | None = None) -> dict[str, Any]:
    if db.get(ReviewTask, task_id) is None:
        raise AppError("RESOURCE_NOT_FOUND", f"Review task not found: {task_id}", 404)
    request = request or {}
    job_type = str(request.get("jobType") or "").strip().upper() or None
    if job_type and job_type not in {"AI_REVIEW", "AGENT_REVIEW", "FIX_PREVIEW"}:
        raise AppError("VALIDATION_ERROR", f"Unsupported jobType: {job_type}", 400)
    finding_index = request.get("findingIndex")
    if finding_index is not None:
        try:
            finding_index = int(finding_index)
        except (TypeError, ValueError) as exception:
            raise AppError("VALIDATION_ERROR", "findingIndex must be an integer", 400) from exception
    review_key = request.get("reviewKey")
    reason = "用户手动中断 AI Review" if job_type in {"AI_REVIEW", "AGENT_REVIEW"} else "用户手动中断修复预览"
    jobs = cancel_active_scheduler_jobs_for_task(
        db,
        task_id,
        job_type=job_type,
        review_key=review_key,
        finding_index=finding_index,
        reason=reason,
    )
    for job in jobs:
        _sync_cancelled_agent_run(db, job)
    append_progress(
        db,
        task_id,
        "JOB_INTERRUPTED",
        "WARNING",
        "调度任务已手动中断",
        f"jobType={job_type or '-'}, reviewKey={review_key or '-'}, findingIndex={finding_index if finding_index is not None else '-'}, affectedJobs={len(jobs)}",
        review_key=review_key,
    )
    db.commit()
    return {"taskId": task_id, "status": "SKIPPED", "affectedJobs": len(jobs), "jobs": jobs}


def _sync_cancelled_agent_run(db: Session, job: dict[str, Any]) -> None:
    if job.get("jobType") != "AGENT_REVIEW" or job.get("status") != "SKIPPED":
        return
    from app.agent_review.models import AgentReviewRun

    run = db.scalars(select(AgentReviewRun).where(AgentReviewRun.scheduler_job_id == job.get("id"))).first()
    if run is None or run.status == "CANCELLED":
        return
    now = datetime.now()
    run.status = "CANCELLED"
    run.effective_engine = "AGENT"
    run.failure_code = "AGENT_CANCELLED"
    run.failure_message = job.get("errorMessage") or "Agent Review 已取消"
    run.finished_at = now
    run.updated_at = now
    task = db.get(ReviewTask, run.task_id)
    if task is not None:
        finish_unsuccessful_agent_review(db, task, run)


def get_failure_notifications_response(db: Session) -> dict[str, Any]:
    return list_ai_review_failure_notifications(db)


def list_fix_previews_response(db: Session, task_id: int, review_key: str | None = None) -> list[dict[str, Any]]:
    if db.get(ReviewTask, task_id) is None:
        raise AppError("RESOURCE_NOT_FOUND", f"Review task not found: {task_id}", 404)
    return list_fix_preview_responses(db, task_id, review_key)


def list_finding_refinements_response(
    db: Session,
    task_id: int,
    review_key: str | None = None,
) -> list[dict[str, Any]]:
    if db.get(ReviewTask, task_id) is None:
        raise AppError("RESOURCE_NOT_FOUND", f"Review task not found: {task_id}", 404)
    return list_refinement_responses(db, task_id=task_id, review_key=review_key)


def run_finding_refinement_response(db: Session, task_id: int, request: dict[str, Any]) -> dict[str, Any]:
    target = _resolve_refinement_target(db, task_id, request)
    existing = find_refinement(
        db,
        task_id=task_id,
        review_key=target["result"].review_key,
        finding_index=target["findingIndex"],
    )
    if existing is not None and not request.get("forceRegenerate"):
        return refinement_to_response(existing)
    _validate_refinement_candidate(target["finding"])
    record = _run_finding_refinement(db, target)
    db.commit()
    return refinement_to_response(record)


def generate_fix_preview_response(db: Session, task_id: int, request: dict[str, Any]) -> dict[str, Any]:
    task = db.get(ReviewTask, task_id)
    if task is not None and task.trigger_type == AUTO_FIX_REVIEW_TRIGGER:
        raise AppError("BAD_REQUEST", "Auto-fix round reviews are read-only", 400)
    finding_index = request.get("findingIndex")
    if finding_index is None:
        raise AppError("VALIDATION_ERROR", "findingIndex is required", 400)
    try:
        finding_index = int(finding_index)
    except (TypeError, ValueError) as exception:
        raise AppError("VALIDATION_ERROR", "findingIndex must be an integer", 400) from exception
    if finding_index < 0:
        raise AppError("VALIDATION_ERROR", "findingIndex must be non-negative", 400)

    review_key = request.get("reviewKey")
    existing = find_fix_preview_response(db, task_id=task_id, finding_index=finding_index, review_key=review_key)
    if existing is not None and not request.get("forceRegenerate"):
        return existing
    if not _enabled(db):
        raise AppError("BAD_REQUEST", "Code quality review is disabled", 400)

    if _fix_preview_inline_enabled():
        response = _generate_fix_preview(db, task_id, finding_index, bool(request.get("forceRegenerate")), review_key)
        db.commit()
        return response
    return _queue_fix_preview(db, task_id, finding_index, bool(request.get("forceRegenerate")), review_key)


def _queue_fix_preview(
    db: Session,
    task_id: int,
    finding_index: int,
    force_regenerate: bool,
    review_key: str | None,
) -> dict[str, Any]:
    task = db.get(ReviewTask, task_id)
    if task is None:
        raise AppError("RESOURCE_NOT_FOUND", f"Review task not found: {task_id}", 404)
    project = find_project_by_id(db, task.project_id)
    if project is None:
        raise AppError("RESOURCE_NOT_FOUND", f"Project not found: {task.project_id}", 404)
    review_result = find_result_response_by_key(db, task_id, review_key) if review_key else find_result_response(db, task_id)
    if review_result is None:
        raise AppError("BAD_REQUEST", f"AI Review result not found: {task_id}", 400)
    findings = review_result.get("findings") or []
    if finding_index >= len(findings):
        raise AppError("BAD_REQUEST", f"Finding index out of range: {finding_index}", 400)
    finding = findings[finding_index]
    if not isinstance(finding, dict):
        raise AppError("BAD_REQUEST", f"Finding is invalid: {finding_index}", 400)
    file_node = _find_changed_file_for_finding(_changed_files_from_task_event(db, task), finding)
    if file_node is None:
        response = _save_fix_preview_status(
            db,
            task,
            project,
            finding_index,
            review_result.get("reviewKey"),
            finding.get("filePath") or "",
            review_result.get("provider") or "-",
            review_result.get("model"),
            "SKIPPED",
            "Changed file for finding was not found",
        )
        db.commit()
        return response
    file_path = file_node.get("path") or file_node.get("newPath") or finding.get("filePath") or ""
    if not _single_file_diff_text(file_node).strip():
        response = _save_fix_preview_status(
            db,
            task,
            project,
            finding_index,
            review_result.get("reviewKey"),
            file_path,
            review_result.get("provider") or "-",
            review_result.get("model"),
            "SKIPPED",
            "Current task did not save diff text for this file",
        )
        db.commit()
        return response
    response = _save_fix_preview_status(
        db,
        task,
        project,
        finding_index,
        review_result.get("reviewKey"),
        file_path,
        review_result.get("provider") or "-",
        review_result.get("model"),
        "QUEUED",
        "AI 修复预览已进入队列",
    )
    append_progress(
        db,
        task_id,
        "FIX_PREVIEW_QUEUED",
        "INFO",
        "AI 修复预览已进入队列",
        f"findingIndex={finding_index}, filePath={file_path}",
        review_key=review_result.get("reviewKey"),
    )
    _submit_provider_job(
        db,
        run_auto_fix_preview_job,
        task_id,
        finding_index,
        review_result.get("reviewKey"),
        job_type="FIX_PREVIEW",
        task_id=task_id,
        project_id=project.id,
        finding_index=finding_index,
        priority=FIX_PREVIEW_JOB_PRIORITY,
        label="AI 修复预览",
        file_path=file_path,
        review_key=review_result.get("reviewKey"),
    )
    return response


def _generate_fix_preview(
    db: Session,
    task_id: int,
    finding_index: int,
    force_regenerate: bool,
    review_key: str | None,
) -> dict[str, Any]:
    task = db.get(ReviewTask, task_id)
    if task is None:
        raise AppError("RESOURCE_NOT_FOUND", f"Review task not found: {task_id}", 404)
    project = find_project_by_id(db, task.project_id)
    if project is None:
        raise AppError("RESOURCE_NOT_FOUND", f"Project not found: {task.project_id}", 404)
    review_result = find_result_response_by_key(db, task_id, review_key) if review_key else find_result_response(db, task_id)
    if review_result is None:
        raise AppError("BAD_REQUEST", f"AI Review result not found: {task_id}", 400)
    findings = review_result.get("findings") or []
    if finding_index >= len(findings):
        raise AppError("BAD_REQUEST", f"Finding index out of range: {finding_index}", 400)
    finding = findings[finding_index]
    if not isinstance(finding, dict):
        raise AppError("BAD_REQUEST", f"Finding is invalid: {finding_index}", 400)
    file_node = _find_changed_file_for_finding(_changed_files_from_task_event(db, task), finding)
    if file_node is None:
        return _save_fix_preview_status(
            db,
            task,
            project,
            finding_index,
            review_result.get("reviewKey"),
            finding.get("filePath") or "",
            review_result.get("provider") or "-",
            review_result.get("model"),
            "SKIPPED",
            "Changed file for finding was not found",
        )
    diff_text = _single_file_diff_text(file_node)
    if not diff_text.strip():
        return _save_fix_preview_status(
            db,
            task,
            project,
            finding_index,
            review_result.get("reviewKey"),
            file_node.get("path") or file_node.get("newPath") or finding.get("filePath") or "",
            review_result.get("provider") or "-",
            review_result.get("model"),
            "SKIPPED",
            "Current task did not save diff text for this file",
        )

    provider_code = review_result.get("provider")
    if not provider_code and task.code_quality_profile_code:
        provider_code = _resolve_provider(
            db,
            project,
            _resolve_profile(db, task.code_quality_profile_code, project),
            task.target_type,
        ).provider_code
    if not provider_code:
        provider_code = get_settings_record(db).default_provider_code
    provider = get_provider(db, provider_code)
    model = review_result.get("model") or provider.model_name
    file_path = file_node.get("path") or file_node.get("newPath") or finding.get("filePath") or ""
    _save_fix_preview_status(
        db,
        task,
        project,
        finding_index,
        review_result.get("reviewKey"),
        file_path,
        provider.provider_code,
        model,
        "RUNNING",
        "AI 修复预览生成中",
    )
    append_progress(
        db,
        task_id,
        "FIX_PREVIEW_REQUEST_BUILT",
        "INFO",
        "AI 修复预览请求已构建",
        f"findingIndex={finding_index}, filePath={file_path}, provider={provider.provider_code}",
        review_key=review_result.get("reviewKey"),
    )
    db.commit()
    result = run_fix_provider(
        db,
        task_id,
        provider,
        {
            "mode": "FIX_PREVIEW",
            "filePath": file_path,
            "model": model,
            "finding": finding,
            "diffText": diff_text,
            "changedFiles": [file_path],
            "reviewKey": review_result.get("reviewKey"),
        },
    )
    interrupted = find_fix_preview_response(
        db,
        task_id=task_id,
        finding_index=finding_index,
        review_key=review_result.get("reviewKey"),
    )
    if interrupted and interrupted.get("status") == "SKIPPED":
        return interrupted
    saved = save_fix_preview(
        db,
        task_id=task_id,
        review_key=review_result.get("reviewKey"),
        project_id=project.id,
        finding_index=finding_index,
        file_path=file_path,
        provider=provider.provider_code,
        model=model,
        result=result,
    )
    append_progress(
        db,
        task_id,
        "FIX_PREVIEW_SAVED",
        "INFO" if result["status"] == "SUCCESS" else "ERROR",
        "AI 修复预览已保存" if result["status"] == "SUCCESS" else "AI 修复预览生成失败",
        f"status={result['status']}, findingIndex={finding_index}",
        review_key=review_result.get("reviewKey"),
    )
    from app.code_quality.repository import fix_preview_to_dict

    return fix_preview_to_dict(saved)


def _save_fix_preview_status(
    db: Session,
    task: ReviewTask,
    project: Project,
    finding_index: int,
    review_key: str | None,
    file_path: str,
    provider: str,
    model: str | None,
    status: str,
    message: str,
) -> dict[str, Any]:
    saved = save_fix_preview(
        db,
        task_id=task.id,
        review_key=review_key,
        project_id=project.id,
        finding_index=finding_index,
        file_path=file_path or "-",
        provider=provider,
        model=model,
        result={
            "status": status,
            "summary": message if status == "SKIPPED" else None,
            "patchText": None,
            "warnings": [message] if status == "SKIPPED" else [],
            "errorMessage": message if status in {"FAILED", "SKIPPED"} else None,
        },
    )
    from app.code_quality.repository import fix_preview_to_dict

    return fix_preview_to_dict(saved)


def run_auto_fix_preview_job(task_id: int, finding_index: int, review_key: str | None = None) -> dict[str, Any]:
    db = SessionLocal()
    try:
        result = _generate_fix_preview(db, task_id, finding_index, True, review_key)
        db.commit()
        return result
    except Exception as exception:
        append_progress(
            db,
            task_id,
            "FIX_PREVIEW_AUTO_FAILED",
            "ERROR",
            "AI 修复预览后台任务失败",
            f"findingIndex={finding_index}, error={exception}",
            review_key=review_key,
        )
        db.commit()
        return {"status": "FAILED", "errorMessage": str(exception)}
    finally:
        db.close()


def recover_stale_running_reviews_on_startup() -> None:
    from app.review_record.repository import ensure_review_task_status_schema

    with SessionLocal() as db:
        ensure_review_task_status_schema(db)
        settle_retired_standard_jobs(db)
        db.commit()


def _sync_task_status_after_review(db: Session, task_id: int, result: dict[str, Any]) -> None:
    task = db.get(ReviewTask, task_id)
    if task is None:
        return
    status = str(result.get("status") or "").upper()
    if status == "SKIPPED" and task.trigger_type in {"CODE_QUALITY_MANUAL", AUTO_FIX_REVIEW_TRIGGER}:
        if refresh_review_status(db, task_id) == "SKIPPED":
            task.status = "SUCCESS"
            task.finished_at = task.updated_at = datetime.now()
        return
    if status == "FAILED":
        results = list_result_responses(db, task_id)
        if not any(item.get("status") in {"SUCCESS", "PARTIAL", "RUNNING"} for item in results):
            mark_task_failed(task, result.get("errorMessage") or "AI Review failed")
            refresh_review_status(db, task_id)
        return
    if status in {"PARTIAL", "SUCCESS"} and task.status == "FAILED":
        rule_level = db.scalar(select(ReviewResult.risk_level).where(ReviewResult.task_id == task_id).limit(1))
        if rule_level == RETIRED_RULE_RISK_LEVEL:
            mark_task_success(task, None)
            refresh_review_status(db, task_id)
            return
        if status == "PARTIAL" and rule_level is not None:
            mark_task_success(task, task.risk_level or "LOW")
    if (
        status in {"SUCCESS", "PARTIAL"} and task.trigger_type in {"CODE_QUALITY_MANUAL", AUTO_FIX_REVIEW_TRIGGER}
    ) or (
        status == "SUCCESS" and task.status == "FAILED"
    ):
        mark_task_success(task, result.get("overallLevel") or task.risk_level or "LOW")
        refresh_review_status(db, task_id)


def _send_auto_review_notification(
    db: Session,
    task_id: int,
    result: dict[str, Any],
    rule_result_id: int | None,
    risk_card: dict | None,
    focus_change_types: list[str] | None,
    focus_rule_codes: list[str] | None,
    notification_context: dict | None,
    reminder_card_enabled: bool = True,
) -> None:
    notification = send_review_summary(
        db,
        task_id,
        risk_card,
        focus_change_types or [],
        result,
        notification_context or {},
        get_settings_record(db).dingtalk_notification_enabled,
        focus_rule_codes or [],
        reminder_card_enabled=reminder_card_enabled,
    )
    save_notification_records(
        db,
        task_id=task_id,
        result_id=rule_result_id or result.get("_resultId"),
        notifications=notification["records"],
    )
    append_progress(
        db,
        task_id,
        "NOTIFICATION_SENT",
        "INFO",
        "AI Review 钉钉通知已处理",
        f"status={notification['status']}",
    )


def _resolve_profile(db: Session, profile_code: str | None, project: Project):
    selected = profile_code
    if not selected:
        raise AppError("CODE_QUALITY_PROFILE_NOT_CONFIGURED", "项目未设置 AI Review 模板", 400)
    profile = get_profile(db, selected)
    return profile


def _resolve_auto_profile_or_save_failure(db: Session, task: ReviewTask, project: Project):
    try:
        return _resolve_profile(db, task.code_quality_profile_code, project)
    except AppError as exception:
        message = (
            "项目未设置 AI Review 模板"
            if not task.code_quality_profile_code
            else f"项目设置的 AI Review 模板不可用：{task.code_quality_profile_code}"
        )
        _save_missing_profile_failure(db, task, project, message or exception.message)
        return None


def _save_missing_profile_failure(db: Session, task: ReviewTask, project: Project, message: str) -> None:
    now = datetime.now()
    delete_progress(db, task.id)
    append_progress(
        db,
        task.id,
        "PROFILE_NOT_CONFIGURED",
        "WARN",
        "AI Review 模板未配置",
        message,
    )
    save_result(
        db,
        task_id=task.id,
        project_id=project.id,
        profile_code=task.code_quality_profile_code or "UNCONFIGURED",
        provider="-",
        model=None,
        result={
            "requestedEngine": "AGENT",
            "effectiveEngine": "NONE",
            "status": "SKIPPED",
            "overallLevel": None,
            "summary": None,
            "findings": [],
            "rawOutput": None,
            "exitCode": None,
            "errorMessage": message,
            "startedAt": now,
            "finishedAt": now,
        },
    )
    db.flush()


def _resolve_provider(db: Session, project: Project, profile, target_type: str | None = None):
    if target_type:
        from app.project_integration.repository import find_target_config

        target_config = find_target_config(db, project.id, target_type)
        provider_code = target_config.provider_code if target_config and target_config.enabled else None
    else:
        provider_code = project_review_binding(db, project.id).provider_code
    if not provider_code:
        project_models = list_project_ai_review_models(db, int(project.id), enabled_only=True)
        provider_code = project_models[0]["providerCode"] if project_models else None
    if not provider_code:
        provider_code = profile.provider_code
    if not provider_code:
        provider_code = get_settings_record(db).default_provider_code
    return get_provider(db, provider_code)


def _build_review_request(profile, request: dict[str, Any]) -> dict[str, Any]:
    instructions = _join_instructions(profile.review_instructions, request.get("instructions"))
    changed_files = request.get("changedFiles") or []
    changed_file_details = request.get("changedFileDetails") or changed_files
    return {
        "severityPolicy": request.get("severityPolicy"),
        "repositoryPath": request.get("repositoryPath"),
        "mode": request.get("mode") or "DIFF_TEXT",
        "baseRef": request.get("baseRef"),
        "commitSha": request.get("commitSha"),
        "title": request.get("title"),
        "model": request.get("model") or profile.model,
        "instructions": instructions,
        "diffText": request.get("diffText"),
        "changedFiles": _changed_file_paths(changed_files),
        "changedFileDetails": changed_file_details,
        "projectReviewPolicies": request.get("projectReviewPolicies") or [],
        "projectReviewPoliciesText": request.get("projectReviewPoliciesText"),
        "reviewContext": request.get("reviewContext"),
        "contextPack": request.get("contextPack"),
        "reviewContextText": request.get("reviewContextText"),
        "reviewContextMeta": request.get("reviewContextMeta"),
        "reviewContextSummary": request.get("reviewContextSummary"),
        "_deterministicPreflightSummary": request.get("_deterministicPreflightSummary"),
    }


def _resolve_refinement_target(db: Session, task_id: int, request: dict[str, Any]) -> dict[str, Any]:
    task = db.get(ReviewTask, task_id)
    if task is None:
        raise AppError("RESOURCE_NOT_FOUND", f"Review task not found: {task_id}", 404)
    if task.trigger_type == AUTO_FIX_REVIEW_TRIGGER:
        raise AppError("BAD_REQUEST", "Auto-fix round reviews are read-only", 400)
    review_key = _clean_optional_text(request.get("reviewKey"), 64)
    requested_fingerprint = _clean_optional_text(request.get("fingerprint"), 128)
    finding_index = request.get("findingIndex")
    if finding_index is not None:
        try:
            finding_index = int(finding_index)
        except (TypeError, ValueError) as exception:
            raise AppError("VALIDATION_ERROR", "findingIndex must be an integer", 400) from exception
        if finding_index < 0:
            raise AppError("VALIDATION_ERROR", "findingIndex must be non-negative", 400)
    if finding_index is None and not requested_fingerprint:
        raise AppError("VALIDATION_ERROR", "findingIndex or fingerprint is required", 400)

    stmt = select(CodeQualityReviewResult).where(CodeQualityReviewResult.task_id == task_id)
    if review_key:
        stmt = stmt.where(CodeQualityReviewResult.review_key == review_key)
    records = db.scalars(stmt.order_by(CodeQualityReviewResult.sort_order.asc(), CodeQualityReviewResult.id.asc())).all()
    for result in records:
        findings = read_json(result.findings_json, [])
        if not isinstance(findings, list):
            continue
        for index, finding in enumerate(findings):
            if finding_index is not None and index != finding_index:
                continue
            if not isinstance(finding, dict):
                continue
            fingerprint = ai_finding_fingerprint(result, finding, index)
            if requested_fingerprint and requested_fingerprint != fingerprint:
                continue
            return {
                "task": task,
                "result": result,
                "finding": finding,
                "findingIndex": index,
                "fingerprint": fingerprint,
            }
    raise AppError("RESOURCE_NOT_FOUND", "AI finding for refinement not found", 404)


def _validate_refinement_candidate(finding: dict[str, Any]) -> None:
    severity = _normalize_refinement_enum(finding.get("severity"))
    context_status = _normalize_refinement_enum(finding.get("contextStatus"))
    if severity not in REFINEMENT_ALLOWED_SEVERITIES:
        raise AppError(
            "VALIDATION_ERROR",
            "finding refinement only supports CRITICAL / MAJOR / HIGH severity",
            400,
        )
    if context_status not in REFINEMENT_ALLOWED_CONTEXT_STATUSES:
        raise AppError(
            "VALIDATION_ERROR",
            "finding refinement only supports PARTIAL / INSUFFICIENT contextStatus",
            400,
        )


def _run_finding_refinement(db: Session, target: dict[str, Any]):
    task: ReviewTask = target["task"]
    result: CodeQualityReviewResult = target["result"]
    finding: dict[str, Any] = target["finding"]
    finding_index = int(target["findingIndex"])
    fingerprint = target["fingerprint"]
    project = find_project_by_id(db, task.project_id)
    if project is None:
        raise AppError("RESOURCE_NOT_FOUND", f"Project not found: {task.project_id}", 404)

    started_at = datetime.now()
    trigger_conditions = _refinement_trigger_conditions(finding)
    changed_files = _changed_files_from_task_event(db, task)
    file_node = _find_changed_file_for_finding(changed_files, finding)
    finding_id = _clean_optional_text(finding.get("findingId") or finding.get("id"), 128)
    if file_node is None:
        return upsert_refinement(
            db,
            task_id=task.id,
            review_key=result.review_key,
            finding_index=finding_index,
            fingerprint=fingerprint,
            finding_id=finding_id,
            project_id=project.id,
            status="FAILED",
            trigger_reason="HIGH_IMPACT_CONTEXT_INSUFFICIENT",
            trigger_conditions=trigger_conditions,
            retrieval_plan={"status": "SKIPPED", "reason": "CHANGED_FILE_NOT_FOUND"},
            evidence_summary=None,
            missing_context=[{"type": "CHANGED_FILE", "reason": "Changed file for finding was not found."}],
            failure_reason="Changed file for finding was not found",
            started_at=started_at,
            finished_at=datetime.now(),
        )

    try:
        context = build_review_context_pack(
            db,
            task_id=task.id,
            project_id=project.id,
            changed_files=[file_node],
            diff_text=_single_file_diff_text(file_node),
            mode="FINDING_REFINEMENT",
            repository_url=project.repository_url,
            git_project_id=project.git_project_id,
            head_ref=task.commit_sha or task.after_sha or task.target_branch,
            target_type=task.target_type,
        )
        retrieval_plan = _refinement_retrieval_plan(context)
        evidence_summary = _refinement_evidence_summary(context)
        missing_context = _refinement_missing_context(context)
        local_repository = ((context.get("summary") or {}).get("localRepository") or {})
        if str(local_repository.get("status") or "").upper() != "PREPARED":
            reason = _local_repository_failure_reason(local_repository, missing_context)
            status = "FAILED"
            failure_reason = reason
        else:
            status = "COMPLETED"
            failure_reason = None
        return upsert_refinement(
            db,
            task_id=task.id,
            review_key=result.review_key,
            finding_index=finding_index,
            fingerprint=fingerprint,
            finding_id=finding_id,
            project_id=project.id,
            status=status,
            trigger_reason="HIGH_IMPACT_CONTEXT_INSUFFICIENT",
            trigger_conditions=trigger_conditions,
            retrieval_plan=retrieval_plan,
            evidence_summary=evidence_summary,
            missing_context=missing_context,
            failure_reason=failure_reason,
            started_at=started_at,
            finished_at=datetime.now(),
        )
    except Exception as exception:
        return upsert_refinement(
            db,
            task_id=task.id,
            review_key=result.review_key,
            finding_index=finding_index,
            fingerprint=fingerprint,
            finding_id=finding_id,
            project_id=project.id,
            status="FAILED",
            trigger_reason="HIGH_IMPACT_CONTEXT_INSUFFICIENT",
            trigger_conditions=trigger_conditions,
            retrieval_plan={"status": "FAILED"},
            evidence_summary=None,
            missing_context=[],
            failure_reason=str(exception),
            started_at=started_at,
            finished_at=datetime.now(),
        )


def _refinement_trigger_conditions(finding: dict[str, Any]) -> dict[str, Any]:
    return {
        "severity": _normalize_refinement_enum(finding.get("severity")),
        "contextStatus": _normalize_refinement_enum(finding.get("contextStatus")),
        "allowedSeverities": sorted(REFINEMENT_ALLOWED_SEVERITIES),
        "allowedContextStatuses": sorted(REFINEMENT_ALLOWED_CONTEXT_STATUSES),
    }


def _refinement_retrieval_plan(context: dict[str, Any]) -> dict[str, Any]:
    context_pack = context.get("contextPack") or {}
    plan = context_pack.get("contextPlan") or {}
    return {
        "contextPackVersion": context_pack.get("version") or context.get("version"),
        "mode": ((context.get("reviewContext") or {}).get("mode")) or "FINDING_REFINEMENT",
        "plannerSignalCount": int(plan.get("plannerSignalCount") or 0),
        "plannerSignalTotal": int(plan.get("plannerSignalTotal") or 0),
        "requestedContextCount": int(plan.get("requestedContextCount") or 0),
        "requestedContextTypeCounts": plan.get("requestedContextTypeCounts") or [],
        "plannerSignalTypeCounts": context_pack.get("plannerSignalTypeCounts") or [],
        "retrieverSupportedSignalTypes": context_pack.get("retrieverSupportedSignalTypes") or [],
        "retrieverUnsupportedSignalTypeCounts": context_pack.get("retrieverUnsupportedSignalTypeCounts") or [],
        "requestedContextAvailability": context_pack.get("requestedContextAvailability") or {},
    }


def _refinement_evidence_summary(context: dict[str, Any]) -> dict[str, Any]:
    context_pack = context.get("contextPack") or {}
    local_reference = context_pack.get("localReferenceContext") or {}
    searches = []
    for item in (local_reference.get("searches") or [])[:8]:
        if not isinstance(item, dict):
            continue
        searches.append(
            {
                "query": item.get("query"),
                "signalTypes": item.get("signalTypes") or [],
                "matchedFileCount": int(item.get("matchedFileCount") or 0),
                "candidateSnippetCount": int(item.get("candidateSnippetCount") or 0),
                "includedSnippetCount": int(item.get("includedSnippetCount") or 0),
                "truncated": bool(item.get("truncated", False)),
                "topRelativePaths": item.get("topMatchedPaths") or [],
            }
        )
    return {
        "changedFilesSummary": context_pack.get("changedFilesSummary") or {},
        "localRepository": (context.get("summary") or {}).get("localRepository") or {},
        "localReferenceSearch": context_pack.get("localReferenceSearch") or {},
        "searches": searches,
        "budgetCutSummary": context_pack.get("budgetCutSummary") or {},
        "notInjectedEvidence": context_pack.get("notInjectedEvidence") or {},
        "ruleGapSummary": context_pack.get("ruleGapSummary") or {},
        "ruleGapItems": (context_pack.get("ruleGapItems") or [])[:8],
    }


def _refinement_missing_context(context: dict[str, Any]) -> list[dict[str, Any]]:
    context_pack = context.get("contextPack") or {}
    items = []
    for item in context_pack.get("unavailableContexts") or []:
        if isinstance(item, dict):
            items.append(
                {
                    "type": str(item.get("type") or "")[:120],
                    "reason": str(item.get("reason") or "")[:500],
                }
            )
    for item in context_pack.get("requestedContexts") or []:
        if not isinstance(item, dict) or bool(item.get("available")):
            continue
        items.append(
            {
                "type": str(item.get("type") or "")[:120],
                "reason": str(item.get("reason") or "Requested context is unavailable.")[:500],
            }
        )
    return items[:20]


def _local_repository_failure_reason(
    local_repository: dict[str, Any],
    missing_context: list[dict[str, Any]],
) -> str:
    for item in missing_context:
        if str(item.get("type") or "").upper() == "LOCAL_REPOSITORY" and item.get("reason"):
            return str(item["reason"])[:1024]
    status = str(local_repository.get("status") or "UNAVAILABLE")
    phase = str(local_repository.get("failurePhase") or "")
    return f"Local repository context is not prepared: status={status}" + (f", failurePhase={phase}" if phase else "")


def _normalize_refinement_enum(value: Any) -> str:
    return str(value or "").strip().upper().replace("-", "_")


def _clean_optional_text(value: Any, max_length: int) -> str | None:
    if value is None:
        return None
    text = str(value).strip()
    return text[:max_length] if text else None


def _request_from_task_event(db: Session, task: ReviewTask, profile) -> dict[str, Any]:
    files = _changed_files_from_task_event(db, task)
    return _build_review_request(
        profile,
        {
            "mode": "DIFF_TEXT",
            "baseRef": task.target_branch,
            "commitSha": task.commit_sha,
            "title": f"{task.trigger_type} {task.external_source_id or ''}".strip(),
            "diffText": _diff_text(files),
            "changedFiles": [file.get("path") for file in files if isinstance(file, dict) and file.get("path")],
            "changedFileDetails": files,
        },
    )


def _changed_file_paths(changed_files: list[Any]) -> list[str]:
    paths: list[str] = []
    for item in changed_files:
        if isinstance(item, dict):
            path = item.get("path") or item.get("newPath") or item.get("oldPath")
        else:
            path = item
        normalized = _normalize_path(path)
        if normalized:
            paths.append(normalized)
    return paths


def _manual_preflight_changed_files(request: dict[str, Any]) -> list[dict[str, Any]]:
    changed_files = request.get("changedFileDetails") or request.get("changedFiles") or []
    normalized = [item if isinstance(item, dict) else {"path": item} for item in changed_files]
    if any(str(item.get("diffText") or "").strip() for item in normalized):
        return normalized
    diff_text = str(request.get("diffText") or "")
    if not diff_text.strip():
        return normalized
    first_path = next((item.get("path") for item in normalized if item.get("path")), "manual-review.diff")
    return [{"path": first_path, "diffText": diff_text}]


def _changed_files_from_task_event(db: Session, task: ReviewTask) -> list[dict[str, Any]]:
    event = db.scalars(
        select(GitLabMergeRequestEvent).where(GitLabMergeRequestEvent.task_id == task.id)
    ).first()
    if event is None:
        push_event = db.scalars(
            select(GitLabPushEvent).where(GitLabPushEvent.task_id == task.id)
        ).first()
        event_summary = read_json(push_event.changed_files_summary, {}) if push_event else {}
    else:
        event_summary = read_json(event.changed_files_summary, {})
    files = event_summary.get("files") if isinstance(event_summary, dict) else []
    return files if isinstance(files, list) else []


def _find_changed_file_for_finding(changed_files: list[dict[str, Any]], finding: dict[str, Any]) -> dict[str, Any] | None:
    target = _normalize_path(finding.get("filePath"))
    if not target:
        return None
    for file in changed_files:
        if not isinstance(file, dict):
            continue
        candidates = [
            _normalize_path(file.get("path")),
            _normalize_path(file.get("newPath")),
            _normalize_path(file.get("oldPath")),
        ]
        if any(candidate == target or candidate.endswith(f"/{target}") or target.endswith(f"/{candidate}") for candidate in candidates if candidate):
            return file
    return None


def _normalize_path(value: Any) -> str:
    text = str(value or "").replace("\\", "/").lstrip("/")
    if text.startswith("a/") or text.startswith("b/"):
        text = text[2:]
    return text


def _single_file_diff_text(file: dict[str, Any]) -> str:
    diff = file.get("diffText") or ""
    if not diff:
        return ""
    path = file.get("path") or file.get("newPath") or file.get("oldPath") or "file"
    old_path = file.get("oldPath") or path
    new_path = file.get("newPath") or path
    if str(diff).lstrip().startswith("diff --git "):
        return str(diff)
    header = f"diff --git a/{old_path} b/{new_path}\n--- a/{old_path}\n+++ b/{new_path}"
    return f"{header}\n{diff}"


def _diff_text(changed_files: list[dict[str, Any]]) -> str:
    parts = []
    for file in changed_files:
        if not isinstance(file, dict):
            continue
        diff = file.get("diffText")
        if diff:
            parts.append(f"diff -- {file.get('path') or file.get('newPath') or ''}\n{diff}")
    return "\n\n".join(parts)


def _join_instructions(profile_prompt: str | None, request_instructions: str | None) -> str | None:
    if profile_prompt and request_instructions:
        return f"{profile_prompt}\n\nAdditional manual instructions:\n{request_instructions}"
    return request_instructions or profile_prompt


def _enabled(db: Session | None = None) -> bool:
    if db is None:
        from app.core.config import get_settings

        return get_settings().code_quality_review_enabled
    return bool(get_settings_record(db).review_enabled)


def _fix_preview_inline_enabled() -> bool:
    return os.getenv("CODE_QUALITY_FIX_PREVIEW_INLINE", "false").lower() == "true"
