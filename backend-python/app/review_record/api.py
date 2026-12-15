from typing import Literal

from fastapi import APIRouter, Depends, Query
from pydantic import BaseModel, ConfigDict, Field
from sqlalchemy.orm import Session

from app.deterministic_checks.service import get_deterministic_checks_response, run_deterministic_check_response
from app.code_quality.service import (
    generate_fix_preview_response,
    get_progress_response,
    get_push_gate_response,
    get_result_response,
    list_finding_refinements_response,
    list_fix_previews_response,
    list_results_response,
    run_finding_refinement_response,
)
from app.core.database import get_db
from app.core.response import ok
from app.review_record.repository import (
    get_review_task_detail,
    get_review_task_result,
    list_notifications,
    list_review_tasks,
)
from app.review_record.service import create_manual_review, get_diff_context, historical_rerun_source, rerun_review_task, rerun_review_task_in_place


router = APIRouter(prefix="/api/review-tasks", tags=["review-tasks"])


@router.post("/manual")
async def manual_review(request: dict, db: Session = Depends(get_db)) -> dict:
    return ok(create_manual_review(db, request))


class RerunRevision(BaseModel):
    model_config = ConfigDict(extra="forbid")

    version: Literal["original", "current"]
    base_sha: str = Field(alias="baseSha", pattern=r"^[0-9a-f]{40}$")
    head_sha: str = Field(alias="headSha", pattern=r"^[0-9a-f]{40}$")


@router.get("/{task_id}/rerun-source")
async def rerun_source(task_id: int, version: Literal["original", "current"] = "original", db: Session = Depends(get_db)) -> dict:
    return ok(historical_rerun_source(db, task_id, version))


@router.post("/{task_id}/rerun")
async def rerun(task_id: int, revision: RerunRevision | None = None, db: Session = Depends(get_db)) -> dict:
    return ok(rerun_review_task(db, task_id, revision.model_dump(by_alias=True) if revision else None))


@router.post("/{task_id}/rerun-in-place")
async def rerun_in_place(task_id: int, db: Session = Depends(get_db)) -> dict:
    return ok(rerun_review_task_in_place(db, task_id))


@router.get("")
async def find_review_tasks(
    project_id: int | None = Query(default=None, alias="projectId"),
    target_type: str | None = Query(default=None, alias="targetType"),
    trigger_type: str | None = Query(default=None, alias="triggerType"),
    status: str | None = None,
    review_status: list[str] | None = Query(default=None, alias="reviewStatus"),
    risk_level: str | None = Query(default=None, alias="riskLevel"),
    keyword: str | None = None,
    page_no: int = Query(default=1, alias="pageNo"),
    page_size: int = Query(default=20, alias="pageSize"),
    db: Session = Depends(get_db),
) -> dict:
    return ok(list_review_tasks(db, project_id, status, review_status, risk_level, keyword, target_type, trigger_type, page_no, page_size))


@router.get("/{task_id}/result")
async def get_result(task_id: int, db: Session = Depends(get_db)) -> dict:
    return ok(get_review_task_result(db, task_id))


@router.get("/{task_id}/notifications")
async def get_notifications(task_id: int, db: Session = Depends(get_db)) -> dict:
    return ok(list_notifications(db, task_id))


@router.get("/{task_id}/code-quality-result")
async def get_code_quality_result(task_id: int, db: Session = Depends(get_db)) -> dict:
    return ok(get_result_response(db, task_id))


@router.get("/{task_id}/code-quality-results")
async def list_code_quality_results(task_id: int, db: Session = Depends(get_db)) -> dict:
    return ok(list_results_response(db, task_id))


@router.get("/{task_id}/code-quality-progress")
def get_code_quality_progress(
    task_id: int,
    review_key: str | None = Query(default=None, alias="reviewKey"),
    view: Literal["latest", "groupPasses"] | None = Query(default=None),
    run_id: int | None = Query(default=None, alias="runId", ge=1),
    claim_attempt: int | None = Query(default=None, alias="claimAttempt", ge=1),
    group_id: int | None = Query(default=None, alias="groupId", ge=1, le=250),
    db: Session = Depends(get_db),
) -> dict:
    return ok(get_progress_response(
        db, task_id, review_key, view=view, run_id=run_id, claim_attempt=claim_attempt, group_id=group_id,
    ))


@router.get("/{task_id}/code-quality-gate")
async def get_code_quality_gate(task_id: int, db: Session = Depends(get_db)) -> dict:
    return ok(get_push_gate_response(db, task_id))


@router.get("/{task_id}/diff-context")
async def get_task_diff_context(
    task_id: int,
    file_path: str = Query(alias="filePath"),
    view_type: str = Query(default="DIFF", alias="viewType"),
    db: Session = Depends(get_db),
) -> dict:
    return ok(get_diff_context(db, task_id, file_path, view_type))


@router.post("/{task_id}/code-quality-fix-preview")
async def generate_code_quality_fix_preview(task_id: int, request: dict, db: Session = Depends(get_db)) -> dict:
    return ok(generate_fix_preview_response(db, task_id, request))


@router.get("/{task_id}/code-quality-fix-previews")
async def list_code_quality_fix_previews(
    task_id: int,
    review_key: str | None = Query(default=None, alias="reviewKey"),
    db: Session = Depends(get_db),
) -> dict:
    return ok(list_fix_previews_response(db, task_id, review_key))


@router.post("/{task_id}/code-quality-refinements")
async def run_code_quality_finding_refinement(task_id: int, request: dict, db: Session = Depends(get_db)) -> dict:
    return ok(run_finding_refinement_response(db, task_id, request))


@router.get("/{task_id}/code-quality-refinements")
async def list_code_quality_finding_refinements(
    task_id: int,
    review_key: str | None = Query(default=None, alias="reviewKey"),
    db: Session = Depends(get_db),
) -> dict:
    return ok(list_finding_refinements_response(db, task_id, review_key))


@router.get("/{task_id}/deterministic-checks")
async def get_deterministic_checks(task_id: int, db: Session = Depends(get_db)) -> dict:
    return ok(get_deterministic_checks_response(db, task_id))


@router.post("/{task_id}/deterministic-checks/run")
async def run_deterministic_check(task_id: int, request: dict | None = None, db: Session = Depends(get_db)) -> dict:
    return ok(run_deterministic_check_response(db, task_id, request))


@router.get("/{task_id}")
async def get_detail(task_id: int, db: Session = Depends(get_db)) -> dict:
    return ok(get_review_task_detail(db, task_id))
