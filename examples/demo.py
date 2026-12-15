"""Serve a prerecorded review in the root Compose project's disposable SQLite database."""

import json
from datetime import timedelta, timezone
from pathlib import Path

import uvicorn
from sqlalchemy import select

from app.agent_review.models import AgentReviewRun
from app.agent_review.repository import finish_agent_records, run_to_summary
from app.agent_review.schemas import CONTEXT_REVIEW_RUNNER_VERSION
from app.agent_review_spike.diff import owned_diff_sections, with_diff_section_header
from app.agent_review_spike.finding_anchor import AnchorQuote, FindingAnchorIndex
from app.code_quality.models import CodeQualityReviewProgressEvent, CodeQualitySchedulerJob
from app.code_quality.repository import DEFAULT_REVIEW_KEY, save_result
from app.core.database import Base, SessionLocal, engine
from app.core.json_utils import utc_now
from app.deterministic_checks.models import DeterministicCheckRun
from app.deterministic_checks.service import ensure_deterministic_preflight
from app.main import app
from app.project_integration.service import handle_merge_request_webhook
from app.review_record.models import ReviewTask


# Each quoted line must match the new side of the sample MR exactly.
ISSUES = [
    {
        "file": "OrderMapper.xml",
        "quote": "    WHERE id = #{id}",
        "plan": "检查订单确认操作能否覆盖已取消的订单。",
        "severity": "MAJOR",
        "category": "CORRECTNESS",
        "title": "已取消的订单仍可被确认",
        "body": "确认操作只根据订单 ID 更新状态。若取消操作先提交，迟到的确认请求会把已取消的订单改回已确认。",
        "evidence": ["更新条件移除了 status = 'PENDING' 和 cancelled_at IS NULL。"],
        "suggestion": "恢复待确认状态和取消时间的条件。检查受影响行数，只有更新成功时才发送订单确认事件。",
    },
    {
        "file": "OrderCacheService.java",
        "quote": '        redisTemplate.opsForValue().set("order:detail:" + id, value);',
        "plan": "核对订单详情缓存的有效期与失效范围。",
        "severity": "MINOR",
        "category": "CACHE_CONSISTENCY",
        "title": "订单详情缓存失去过期时间",
        "body": "写入详情缓存时移除了原有的五分钟有效期。后续状态变更若只删除列表缓存，详情页可能持续显示旧状态。",
        "evidence": ["set 调用去掉了 Duration.ofMinutes(5)，下一行仅删除 order:list。"],
        "suggestion": "写入时保留五分钟有效期，并在订单状态变更后同步清理该订单的详情缓存。",
    },
]


def locate_issue(index, paths, issue):
    path = next(path for path in paths if Path(path).name == issue["file"])
    anchor = index.locate(path, AnchorQuote(side="NEW", text=issue["quote"]))
    if not anchor.location:
        raise ValueError(f"Sample review no longer matches {path}")
    return {
        **{
            key: issue[key]
            for key in ("severity", "category", "title", "body", "evidence", "suggestion")
        },
        "filePath": path,
        "startLine": anchor.location.startLine,
        "endLine": anchor.location.endLine,
        "anchor": anchor.model_dump(exclude_none=True),
        "confidence": "HIGH",
        "contextStatus": "SUFFICIENT",
        "missingContext": [],
        "contextSummary": issue["plan"],
        "factCheck": {"verdict": "KEEP", "reason": issue["evidence"][0]},
    }


def review_summary(findings, planned_at_ms):
    groups = []
    passes = []
    for number, finding in enumerate(findings, 1):
        groups.append(
            {
                "groupId": number,
                "status": "SUCCESS",
                "fileCount": 2 if number == 1 else 3,
                "passNo": 2,
                "findingCount": 1,
                "lastPassFindingCount": 0,
                "reason": "NO_NEW_FINDINGS",
                "durationMs": 20000,
                "tokens": 6200,
            }
        )
        passes.append(
            {
                "groupId": number,
                "passNo": 1,
                "revision": 1,
                "groupPlan": {
                    "status": "APPLIED",
                    "items": [finding["contextSummary"]],
                    "startedAtMs": planned_at_ms,
                    "durationMs": 2000,
                },
                "reviewStatus": "COMPLETED",
                "reviewStartedAtMs": planned_at_ms + 2000,
                "reviewDurationMs": 8000,
                "anchorProgress": {"status": "COMPLETED", "durationMs": 10},
                "factCheck": {
                    "status": "COMPLETED",
                    "startedAtMs": planned_at_ms + 10010,
                    "durationMs": 3990,
                },
                "findings": [{**finding, "findingNo": 1, "status": "COMPLETED", "verdict": "KEEP"}],
            }
        )
        passes.append(
            {
                "groupId": number,
                "passNo": 2,
                "revision": 1,
                "reviewStatus": "COMPLETED",
                "reviewStartedAtMs": planned_at_ms + 14000,
                "reviewDurationMs": 6000,
                "reviewReason": "NO_NEW_FINDINGS",
                "findings": [],
            }
        )
    return {
        "turnCount": len(passes),
        "durationMs": 23000,
        "groupPassProgress": passes,
        "groupProgress": {
            "mode": "SEMANTIC",
            "concurrency": 2,
            "maxPasses": 2,
            "plannedAtMs": planned_at_ms,
            "missingFileCount": 0,
            "restoredFileCount": 0,
            "groups": groups,
        },
    }


def seed_review(db):
    payload = json.loads(
        Path(__file__).with_name("gitlab-mr-webhook.mock.json").read_text(encoding="utf-8")
    )
    started = utc_now().replace(microsecond=0) - timedelta(seconds=25)
    payload["event_time"] = started.replace(tzinfo=timezone.utc).isoformat()
    payload["object_attributes"]["updated_at"] = payload["event_time"]
    payload["project"].pop("web_url", None)
    payload["object_attributes"].pop("url", None)
    payload["user"]["name"] = "本地演示"
    files = payload["changedFiles"]
    paths = [file["new_path"] for file in files]
    diff = "\n".join(with_diff_section_header(file["new_path"], file["diffText"]) for file in files)
    index = FindingAnchorIndex(owned_diff_sections(diff, paths, unified=True))
    findings = [locate_issue(index, paths, issue) for issue in ISSUES]

    task_id = handle_merge_request_webhook(db, payload)["taskId"]
    task = db.get(ReviewTask, task_id)
    task.created_at = task.started_at = started
    task.finished_at = started + timedelta(seconds=1)
    # Align the live preflight with the prerecorded timeline, before the simulated dispatch.
    preflight = ensure_deterministic_preflight(db, task_id)
    if preflight["status"] != "COMPLETED":
        raise RuntimeError("Sample MR preflight failed")
    check = db.get(DeterministicCheckRun, preflight["runId"])
    check.created_at = check.started_at = started
    check.updated_at = check.finished_at = started + timedelta(milliseconds=check.duration_ms)
    progress = select(CodeQualityReviewProgressEvent).where(
        CodeQualityReviewProgressEvent.task_id == task_id
    )
    for event in db.scalars(progress):
        event.created_at = (
            started if event.phase == "DETERMINISTIC_PRECHECK_STARTED" else check.finished_at
        )

    queued = started + timedelta(seconds=1)
    claimed = started + timedelta(seconds=2)
    planned = started + timedelta(seconds=3)
    job = CodeQualitySchedulerJob(
        task_id=task_id,
        project_id=task.project_id,
        review_key=DEFAULT_REVIEW_KEY,
        job_type="AGENT_REVIEW",
        status="RUNNING",
        priority=0,
        attempt=1,
        queued_at=queued,
        started_at=claimed,
        created_at=queued,
    )
    db.add(job)
    db.flush()
    run = AgentReviewRun(
        task_id=task_id,
        review_key=job.review_key,
        scheduler_job_id=job.id,
        idempotency_key="demo-mr-21",
        runner_type="OPENAI_CHAT_AGENT",
        runner_version=CONTEXT_REVIEW_RUNNER_VERSION,
        provider="CUSTOM",
        model="demo",
        status="RUNNING",
        created_at=queued,
        started_at=claimed,
        input_json=json.dumps({"case": {"changedFiles": paths, "diff": diff}}),
    )
    db.add(run)
    db.flush()
    summary = review_summary(findings, int(planned.replace(tzinfo=timezone.utc).timestamp() * 1000))
    finish_agent_records(
        db, job=job, run=run, status="SUCCEEDED", effective_engine="AGENT", summary=summary
    )
    run.finished_at = job.finished_at = claimed + timedelta(milliseconds=summary["durationMs"])
    result = {
        "status": "SUCCESS",
        "overallLevel": "HIGH",
        "findings": findings,
        "summary": "演示审查 · 两组并发检查了 5 个文件。合并前请恢复订单确认条件，并保留详情缓存的过期时间。",
        "requestedEngine": "AGENT",
        "effectiveEngine": "AGENT",
        "agentRunId": run.id,
        "agentRunSummary": run_to_summary(run),
        "startedAt": claimed,
        "finishedAt": run.finished_at,
    }
    save_result(
        db,
        task_id=task_id,
        project_id=task.project_id,
        profile_code=task.code_quality_profile_code,
        provider=run.provider,
        model=run.model,
        display_name="示例审查",
        result=result,
    )

    # Use the same dispatch, run and claim across all five stages and their lazy-loaded group details.
    dispatch = {"dispatchAttemptId": "demo-mr-21", "reviewKey": job.review_key}
    scope = {"runId": run.id, "claimAttempt": job.attempt}
    group_start = {
        **summary["groupProgress"],
        "groups": [
            {"groupId": group["groupId"], "fileCount": group["fileCount"], "status": "RUNNING"}
            for group in summary["groupProgress"]["groups"]
        ],
    }
    events = [
        (check.finished_at, "AGENT_INPUT_BUILD_STARTED", dispatch),
        (queued, "AGENT_INPUT_BUILD_COMPLETED", dispatch),
        (
            queued,
            "AGENT_QUEUED",
            {
                **dispatch,
                "runId": run.id,
                "changedFileCount": len(files),
                "includedFileCount": len(files),
                "diffMode": "INLINE",
                "diffBytes": len(diff.encode()),
            },
        ),
        (claimed, "AGENT_JOB_CLAIMED", scope),
        (claimed, "AGENT_ANALYZING", scope),
        (
            planned,
            "AGENT_HEARTBEAT",
            {**scope, "heartbeatSequence": 1, "groupProgress": group_start},
        ),
        (planned + timedelta(seconds=20), "AGENT_REVIEW_SUBMITTED", scope),
        (planned + timedelta(seconds=20), "SAVE_RESULT", scope),
        (run.finished_at, "AGENT_FINISHED", {**scope, **result["agentRunSummary"]}),
    ]
    for when, phase, detail in events:
        db.add(
            CodeQualityReviewProgressEvent(
                task_id=task_id,
                review_key=job.review_key,
                phase=phase,
                message=phase,
                detail=json.dumps(detail, ensure_ascii=False),
                created_at=when,
            )
        )
    db.commit()


if __name__ == "__main__":
    if str(engine.url) != "sqlite:////tmp/demo.sqlite3":
        raise RuntimeError(
            "Run the demo with the root compose.yaml and its dedicated temporary database"
        )
    Base.metadata.create_all(engine)
    with SessionLocal() as db:
        seed_review(db)
    uvicorn.run(app, host="0.0.0.0", port=8090)
