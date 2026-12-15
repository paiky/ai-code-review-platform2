"""A version-bound handoff for assessing a single formal AI finding."""

import json
from typing import Annotated, Any, Generic, Literal, TypeVar

from fastapi import APIRouter, Depends, Query
from fastapi.responses import JSONResponse
from pydantic import BaseModel, ConfigDict, Field
from sqlalchemy import select, text
from sqlalchemy.orm import Session

from app.code_quality.models import CodeQualityReviewResult
from app.core.database import get_db
from app.core.errors import AppError
from app.core.json_utils import read_json
from app.core.response import fail, ok
from app.project_integration.models import Project
from app.review_feedback.models import ReviewItemFeedback
from app.review_feedback.repository import upsert_feedback
from app.review_feedback.service import REASON_TYPES, ai_finding_fingerprint
from app.review_record.models import ReviewTask
from app.review_record.repository import assessment_origin


router = APIRouter(prefix="/api/review-tasks", tags=["local-assessment"])
ROUTE = "/{task_id}/local-assessment"


class AssessmentRef(BaseModel):
    model_config = ConfigDict(extra="forbid", str_strip_whitespace=True)

    reviewKey: str = Field(min_length=1, max_length=64)
    executionId: str = Field(min_length=1, max_length=128)
    headSha: str = Field(pattern=r"^[0-9a-f]{40}$")
    itemFingerprint: str = Field(pattern=r"^[0-9a-f]{64}$")


class AssessmentFeedback(AssessmentRef):
    feedbackType: Literal["FALSE_POSITIVE", "LEVEL_TOO_HIGH"]
    reasonText: str = Field(min_length=1, max_length=4000)
    reasonType: str | None = None


class Receipt(BaseModel):
    id: int
    feedbackType: str
    reasonText: str | None
    status: str
    created: bool
    executionId: str


class AssessmentDetail(AssessmentRef):
    taskId: int
    projectName: str
    originUrl: str | None
    mrId: str | None
    sourceBranch: str | None
    targetBranch: str | None
    baseSha: str
    finding: dict[str, Any]
    guidance: str
    feedbackUrl: str
    writebackUrl: str
    postExample: AssessmentFeedback


T = TypeVar("T")


class AssessmentResponse(BaseModel, Generic[T]):
    success: bool
    code: str
    message: str
    data: T
    traceId: str | None


def _resolve(db: Session, task_id: int, ref: AssessmentRef, *, write: bool):
    task = db.get(ReviewTask, task_id, with_for_update=write)
    if task is None:
        raise AppError("RESOURCE_NOT_FOUND", "任务不存在", 404)
    query = select(CodeQualityReviewResult).where(
        CodeQualityReviewResult.task_id == task_id, CodeQualityReviewResult.review_key == ref.reviewKey,
    )
    result = db.scalar(query.with_for_update() if write else query)
    snapshot = read_json(result.review_snapshot_json, {}) if result else {}
    if (
        not isinstance(snapshot, dict) or snapshot.get("executionId") != ref.executionId
        or snapshot.get("headSha") != ref.headSha or not snapshot.get("baseSha")
        or result.status not in {"SUCCESS", "PARTIAL"} or task.trigger_type == "AUTO_FIX_REVIEW"
        or task.after_sha != ref.headSha or task.before_sha != snapshot["baseSha"]
    ):
        raise AppError("ASSESSMENT_VERSION_CHANGED", "审查版本已变化或缺少快照，请从任务详情重新打开", 409)
    findings = read_json(result.findings_json, [])
    matches = [
        (i, finding) for i, finding in enumerate(findings or [])
        if isinstance(finding, dict) and ai_finding_fingerprint(result, finding, i) == ref.itemFingerprint
    ]
    if len(matches) != 1:
        raise AppError("ASSESSMENT_FINDING_UNAVAILABLE", "无法唯一定位所选风险", 409)
    index, finding = matches[0]
    return task, snapshot, index, finding


@router.get(ROUTE, response_model=AssessmentResponse[AssessmentDetail])
def assessment_detail(task_id: int, ref: Annotated[AssessmentRef, Query()], db: Session = Depends(get_db)):
    task, snapshot, _, finding = _resolve(db, task_id, ref, write=False)
    project = db.get(Project, task.project_id)
    return ok(AssessmentDetail(
        **ref.model_dump(), taskId=task.id, projectName=project.name, originUrl=assessment_origin(project.repository_url),
        mrId=task.external_source_id if task.trigger_type == "GITLAB_MR_WEBHOOK" else None,
        sourceBranch=task.source_branch, targetBranch=task.target_branch, baseSha=snapshot["baseSha"], finding=finding,
        guidance=(
            "先核对原提交的代码、调用方和适用业务契约，再检查当前工作区。原结论被反证才标 FALSE_POSITIVE；"
            "故障成立但后果被夸大标 LEVEL_TOO_HIGH，同时写明剩余风险。没有契约证据时说明缺口。"
            "已在本地修复、证据不足或风险成立时不打误报标签。独立判断后 GET feedbackUrl，按指纹检查已有反馈；"
            "已有结论时保留原记录并报告差异，否则按示例 POST JSON 到 writebackUrl。仅凭成功回执报告已保存。"
        ),
        feedbackUrl=f"/api/review-tasks/{task_id}/feedback",
        writebackUrl=f"/api/review-tasks/{task_id}/local-assessment",
        postExample=AssessmentFeedback(**ref.model_dump(), feedbackType="FALSE_POSITIVE", reasonText="填写原判断、反证位置和适用条件"),
    ))


@router.post(ROUTE, response_model=AssessmentResponse[Receipt])
def assessment_feedback(task_id: int, body: AssessmentFeedback, db: Session = Depends(get_db)):
    if body.reasonType is not None and body.reasonType not in REASON_TYPES:
        raise AppError("VALIDATION_ERROR", "无效的 reasonType", 400)
    # SQLite ignores FOR UPDATE. Reserve its write transaction before reading the version.
    if db.get_bind().dialect.name == "sqlite":
        db.execute(text("BEGIN IMMEDIATE"))
    task, version, index, finding = _resolve(db, task_id, body, write=True)
    record = db.scalar(select(ReviewItemFeedback).where(
        ReviewItemFeedback.task_id == task_id, ReviewItemFeedback.source_type == "AI_FINDING",
        ReviewItemFeedback.item_fingerprint == body.itemFingerprint,
    ).with_for_update())
    created = record is None
    if created:
        record = upsert_feedback(
            db, task=task, source_type="AI_FINDING", item_fingerprint=body.itemFingerprint,
            target={"reviewKey": body.reviewKey, "findingIndex": index, "riskType": finding.get("category"),
                    "riskTitle": str(finding.get("title") or "")[:255], "originalRiskLevel": finding.get("severity")},
            feedback_type=body.feedbackType, reason_type=body.reasonType, reason_text=body.reasonText,
            missing_context_types=[], suggest_as_project_rule=False, operator_name="本地 Agent",
            operator_username=None, marking_source="CODEX", item_snapshot_json=json.dumps(finding, ensure_ascii=False),
        )
        from app.review_memory.branch_feedback import record_revision
        record_revision(db, task, record, version)
    receipt = Receipt(id=record.id, status=record.status, feedbackType=record.feedback_type, created=created,
                      reasonText=record.reason_text, executionId=body.executionId)
    if record.feedback_type != body.feedbackType:
        response = fail("ASSESSMENT_FEEDBACK_CONFLICT", "已有不同反馈，保留原记录")
        response["data"] = receipt.model_dump()
        return JSONResponse(status_code=409, content=response)
    db.commit()
    return ok(receipt)
