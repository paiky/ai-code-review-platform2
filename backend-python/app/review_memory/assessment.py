"""One leased assessment per feedback revision. All dates in the queue are UTC."""
import json
from datetime import datetime, timedelta
from typing import Literal
from uuid import uuid4

from pydantic import BaseModel, Field
from sqlalchemy import exists, inspect, select

from app.agent_review import repository as agents
from app.agent_review.schemas import AssessmentResult
from app.core.errors import AppError
from app.core.database import SessionLocal
from app.core.json_utils import format_datetime, read_json, utc_now
from app.review_feedback.models import FeedbackLearning as Learning, ReviewItemFeedback as Feedback
from app.review_memory.branch_feedback import record_revision
from app.review_memory.feedback import IN_FLIGHT, feedback_digest, finding_available, invalidate_feedback_memory
from app.review_memory.models import ReviewMemorySource as Source, ReviewMemoryWriteback as Writeback
from app.review_record.models import ReviewTask


QUEUE_WAIT_LIMIT = timedelta(minutes=10)


class ClaimRequest(BaseModel):
    workerId: str = Field(min_length=1, max_length=128)


class LeaseRequest(ClaimRequest):
    revision: str = Field(min_length=32, max_length=32)
    lease: str = Field(min_length=32, max_length=32)


class Progress(LeaseRequest):
    stage: Literal["MODEL_REQUEST", "VALIDATING"]


class Completion(LeaseRequest):
    result: AssessmentResult | None = None


def record_event(row, meta, stage, *, error=None, now=None):
    event = dict(stage=stage, at=format_datetime(now or utc_now()), attempt=meta.get("attempt", 0))
    if stage == "CLAIMED":
        event["workerId"] = meta["workerId"]
    if error:
        event["error"] = error
        meta["error"] = error
    else:
        meta.pop("error", None)
    events = meta.setdefault("events", [])
    events.append(event)
    # Keep repeated manual restarts within the existing TEXT column.
    meta["events"] = events[-48:]
    row.assessment_json = json.dumps(meta, ensure_ascii=False)


def ready(db):
    return inspect(db.connection()).has_table(Learning.__tablename__)


def public_state(row):
    if row is None:
        return None
    meta = read_json(row.assessment_json, {})
    return dict(state=row.state, availableAt=format_datetime(row.available_at),
                **{k: meta[k] for k in ("workerId", "claimedAt", "attempt", "result", "error", "events") if k in meta})


def release_daily(session_factory=SessionLocal):
    with session_factory() as db:
        if ready(db):
            now = utc_now()
            rows = db.scalars(select(Learning).where(Learning.state == "SCHEDULED", Learning.available_at <= now)
                              .order_by(Learning.feedback_id).with_for_update())
            for row in rows:
                row.state = "QUEUED"
                row.available_at = now
                record_event(row, read_json(row.assessment_json, {}), "QUEUED", now=now)
            db.commit()


def mark_queue_timeout(row, now):
    row.state = "FAILED"
    record_event(row, read_json(row.assessment_json, {}), "QUEUE_TIMEOUT",
                 error=f"等待 worker 领取超过 {QUEUE_WAIT_LIMIT // timedelta(minutes=1)} 分钟", now=now)


def expire_queued(session_factory=SessionLocal):
    with session_factory() as db:
        if not ready(db):
            return
        now = utc_now()
        rows = db.scalars(select(Learning).where(
            Learning.state == "QUEUED", Learning.available_at <= now - QUEUE_WAIT_LIMIT
        ).order_by(Learning.feedback_id).with_for_update())
        for row in rows:
            mark_queue_timeout(row, now)
        db.commit()


def eligible():
    return (Feedback.source_type == "AI_FINDING", Feedback.feedback_type == "FALSE_POSITIVE",
            Feedback.status.in_(("VALID", "PENDING")),
            ~exists().where(Source.source_feedback_id == Feedback.id, Source.state.in_(("PUBLISHED", "DELETED"))),
            ~exists().where(Writeback.feedback_id == Feedback.id, Writeback.state.in_(IN_FLIGHT)))


def expedite(db, project_id, feedback_id, request=None):
    if not ready(db):
        raise AppError("MEMORY_SCHEMA_PENDING", "请先应用 V77 迁移", 503)
    fb = db.scalar(select(Feedback).where(Feedback.id == feedback_id, Feedback.project_id == project_id,
                                          *eligible()).with_for_update())
    if fb is None:
        raise AppError("MEMORY_FEEDBACK_NOT_CONFIRMABLE", "当前反馈不能评估", 409)
    row = db.get(Learning, feedback_id, with_for_update=True)
    if request is not None:
        if (not row or row.state != "NO_CANDIDATE" or feedback_digest(fb) != request.expected_feedback_digest
                or not finding_available(db, fb, learning=row)):
            raise AppError("MEMORY_FEEDBACK_CHANGED", "反馈、评估或审查版本已变化，请刷新后重试", 409)
        text = request.supplement.strip()
        original = fb.reason_text or ""
        if not text or text == original.strip() or original.endswith("\n" + text):
            raise AppError("VALIDATION_ERROR", "请补充新的误报依据", 400)
        combined = f"{original}\n{text}" if original else text
        if len(combined) > 4000:
            raise AppError("VALIDATION_ERROR", "补充后的误报说明不能超过 4000 字", 400)
        fb.reason_text = combined
        fb.marking_source = "MANUAL"
        fb.updated_at = datetime.now()
        invalidate_feedback_memory(db, feedback_id)
        row.revision = uuid4().hex
    if row is None:
        task = db.get(ReviewTask, fb.task_id)
        if not task or not finding_available(db, fb):
            raise AppError("MEMORY_FINDING_UNAVAILABLE", "原 Finding 已变化", 409)
        record_revision(db, task, fb, {})
        db.flush()
        row = db.get(Learning, feedback_id)
    if request is not None or row.state in ("SCHEDULED", "FAILED"):
        meta = {"events": read_json(row.assessment_json, {}).get("events", [])}
        row.state = "QUEUED"
        row.available_at = utc_now()
        record_event(row, meta, "QUEUED", now=row.available_at)
    db.commit()
    return public_state(row)


def model_input(db, fb):
    snapshot = read_json(fb.item_snapshot_json, {})
    finding = {key: snapshot[key] for key in ("title", "body", "suggestion", "category", "severity", "filePath", "startLine")
               if isinstance(snapshot.get(key), (str, int))}
    for key in ("evidence", "contextSummary", "contextStatus", "missingContext", "factCheck"):
        if snapshot.get(key):
            finding[key] = snapshot[key]
    quote = snapshot.get("anchorQuote")
    if isinstance(quote, dict) and isinstance(quote.get("text"), str):
        finding["excerpt"] = quote["text"][:600]
    cases = db.execute(select(Source.id, Source.title).join(Feedback, Feedback.id == Source.source_feedback_id)
                       .where(Source.project_id == fb.project_id, Source.visibility == "PROJECT",
                              Source.state == "PUBLISHED", Source.deleted_at.is_(None), Feedback.risk_type == fb.risk_type,
                              Feedback.project_id == fb.project_id, Feedback.status == "VALID")
                       .order_by(Source.id.desc()).limit(40))
    return dict(finding=finding, feedbackType=fb.feedback_type, reasonType=fb.reason_type, reasonText=fb.reason_text,
                missingContextTypes=read_json(fb.missing_context_types_json, []),
                cases=[dict(ref=r.id, title=r.title) for r in cases])


def claim(db, worker_id):
    if not ready(db):
        return None
    now = utc_now()
    due = select(Learning.feedback_id).join(Feedback, Feedback.id == Learning.feedback_id).where(
        Learning.state.in_(("QUEUED", "RUNNING")), Learning.available_at <= now, *eligible()
    ).order_by(Learning.available_at, Learning.feedback_id).limit(1)
    feedback_id = db.scalar(due)
    if feedback_id is None or not agents.worker_accepts_claim(db, worker_id=worker_id):
        return None
    fb = db.scalar(select(Feedback).where(Feedback.id == feedback_id, *eligible()).with_for_update())
    row = db.get(Learning, feedback_id, with_for_update=True)
    now = utc_now()
    if fb is None or row.state not in ("QUEUED", "RUNNING") or row.available_at > now:
        return None
    if row.state == "QUEUED" and row.available_at <= now - QUEUE_WAIT_LIMIT:
        mark_queue_timeout(row, now)
        db.commit()
        return None
    meta = read_json(row.assessment_json, {})
    attempt = meta.get("attempt", 0) + 1
    if attempt > 3 or not finding_available(db, fb):
        row.state = "FAILED" if attempt > 3 else "SKIPPED"
        record_event(row, meta, row.state, error="领取超时" if attempt > 3 else "原 Finding 已变化")
        db.commit()
        return None
    settings = agents.get_agent_settings_record(db)
    if not settings.enabled:
        return None
    try:
        runtime = agents.selected_agent_runtime_snapshot(db)
        key = agents._decrypt_runtime_code_api_key(db, settings, runtime["runtimeCode"])
    except AppError:
        row.state = "FAILED"
        record_event(row, meta, "FAILED", error="当前模型配置不可用")
        db.commit()
        return None
    lease = uuid4().hex
    payload = model_input(db, fb)
    if row.state == "RUNNING":
        record_event(row, meta, "LEASE_EXPIRED", error="上次领取超时", now=now)
    row.state = "RUNNING"
    row.available_at = now + timedelta(minutes=5)
    meta.update(workerId=worker_id, attempt=attempt, lease=lease, claimedAt=format_datetime(now), digest=feedback_digest(fb))
    record_event(row, meta, "CLAIMED", now=now)
    revision = row.revision
    db.commit()
    return dict(feedbackId=feedback_id, revision=revision, lease=lease, runtime=runtime, apiKey=key, input=payload)


def progress(db, feedback_id, body):
    row = db.get(Learning, feedback_id, with_for_update=True)
    if not row or row.state != "RUNNING" or row.revision != body.revision or row.available_at <= utc_now():
        return
    meta = read_json(row.assessment_json, {})
    if meta.get("lease") != body.lease or meta.get("workerId") != body.workerId:
        return
    last = (meta.get("events") or [{}])[-1].get("stage")
    if last == "VALIDATING" or last == body.stage:
        return
    record_event(row, meta, body.stage)
    db.commit()


def complete(db, feedback_id, body):
    fb = db.scalar(select(Feedback).where(Feedback.id == feedback_id, *eligible()).with_for_update())
    row = db.get(Learning, feedback_id, with_for_update=True)
    if not row or row.state != "RUNNING" or row.revision != body.revision or row.available_at <= utc_now():
        return
    meta = read_json(row.assessment_json, {})
    if meta.get("lease") != body.lease or meta.get("workerId") != body.workerId:
        return
    if not fb or meta["digest"] != feedback_digest(fb) or not finding_available(db, fb):
        row.state = "SKIPPED"
        record_event(row, meta, row.state, error="反馈或 Finding 已变化")
    elif body.result and (body.result.decision == "NO_CANDIDATE" or body.result.misjudgmentCause.strip()):
        row.state = body.result.decision
        meta["result"] = body.result.model_dump(exclude_none=True)
        record_event(row, meta, row.state)
    else:
        row.state = "FAILED" if meta["attempt"] >= 3 else "QUEUED"
        row.available_at = utc_now() + timedelta(minutes=5)
        last = (meta.get("events") or [{}])[-1].get("stage")
        reason = "模型返回格式不符" if last == "VALIDATING" else "模型请求失败或返回格式不符"
        record_event(row, meta, "RETRY_WAIT" if row.state == "QUEUED" else "FAILED", error=reason)
    db.commit()
