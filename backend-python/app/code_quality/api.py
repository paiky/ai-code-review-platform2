from fastapi import APIRouter, Depends, Query, Response
from sqlalchemy.orm import Session

from app.code_quality import service
from app.code_quality.model_presets import list_agent_model_presets
from app.code_quality.schemas import (
    CreateReviewProfileRequest,
    CreateReviewModelConnectionRequest,
    ReviewType,
    UpdateReviewProfileRequest,
    UpdateReviewSettingsRequest,
)
from app.code_quality.severity_policy import read_policy, save_policy
from app.core.database import get_db
from app.core.errors import AppError
from app.core.response import ok
from app.review_severity import DEFAULT_SEVERITY_RULES, SeverityPolicy


review_router = APIRouter(prefix="/api/code-quality-reviews", tags=["code-quality-reviews"])
profile_router = APIRouter(
    prefix="/api/code-quality-review-profiles", tags=["code-quality-review-profiles"]
)
provider_router = APIRouter(
    prefix="/api/code-quality-review-providers", tags=["code-quality-review-providers"]
)
model_preset_router = APIRouter(
    prefix="/api/review-model-presets", tags=["review-model-presets"]
)
model_connection_router = APIRouter(
    prefix="/api/review-model-connections", tags=["review-model-connections"]
)


@model_preset_router.get("")
async def list_model_presets(
    review_type: ReviewType = Query(alias="reviewType"),
) -> dict:
    return ok(list_agent_model_presets())


@model_connection_router.post("")
async def create_model_connection(
    request: CreateReviewModelConnectionRequest,
    db: Session = Depends(get_db),
) -> dict:
    payload = request.model_dump(by_alias=True)
    from app.agent_review.service import create_model_connection as create_agent_connection

    return ok(create_agent_connection(db, payload))


@review_router.post("/manual")
async def manual_review(request: dict, db: Session = Depends(get_db)) -> dict:
    return ok(service.create_manual_review(db, request))


@review_router.get("/severity-policy")
async def get_severity_policy(response: Response, db: Session = Depends(get_db)) -> dict:
    response.headers["Cache-Control"] = "private, no-store"
    return ok({**read_policy(db), "defaultRules": DEFAULT_SEVERITY_RULES})


@review_router.put("/severity-policy")
async def update_severity_policy(request: SeverityPolicy, db: Session = Depends(get_db)) -> dict:
    return ok({**save_policy(db, request), "defaultRules": DEFAULT_SEVERITY_RULES})


@review_router.get("/settings")
async def get_settings(response: Response, db: Session = Depends(get_db)) -> dict:
    from app.auto_fix.api import settings_fields

    response.headers["Cache-Control"] = "private, no-store"
    return ok({**service.get_settings_response(db), **settings_fields(db)})


@review_router.get("/agent-settings")
async def get_agent_settings(db: Session = Depends(get_db)) -> dict:
    from app.agent_review.service import get_settings_response

    return ok(get_settings_response(db))


@review_router.put("/agent-settings")
async def update_agent_settings(request: dict, db: Session = Depends(get_db)) -> dict:
    from app.agent_review.service import update_settings

    return ok(update_settings(db, request))


@review_router.post("/agent-settings/test")
async def test_agent_settings(db: Session = Depends(get_db)) -> dict:
    from app.agent_review.service import test_settings

    return ok(test_settings(db))


@review_router.get("/job-queue")
async def get_job_queue(db: Session = Depends(get_db)) -> dict:
    return ok(service.get_job_queue_response(db))


@review_router.post("/job-queue/{job_id}/cancel")
async def cancel_job(job_id: int, db: Session = Depends(get_db)) -> dict:
    return ok(service.cancel_job_response(db, job_id))


@review_router.get("/failure-notifications")
async def get_failure_notifications(db: Session = Depends(get_db)) -> dict:
    return ok(service.get_failure_notifications_response(db))


@review_router.put("/settings")
async def update_settings(request: UpdateReviewSettingsRequest, db: Session = Depends(get_db)) -> dict:
    payload = request.model_dump(by_alias=True, exclude_unset=True)
    if "autoFixEnabled" in payload or "auto_fix_enabled" in payload:
        raise AppError("BAD_REQUEST", "请通过专用接口修改自动修复设置", 400)
    return ok(service.update_settings(db, payload))


@review_router.post("/tasks/{task_id}/retry")
async def retry(task_id: int, request: dict | None = None, db: Session = Depends(get_db)) -> dict:
    return ok(service.retry_review_task(db, task_id, request))


@review_router.post("/tasks/{task_id}/cancel")
async def cancel_task_jobs(task_id: int, request: dict | None = None, db: Session = Depends(get_db)) -> dict:
    return ok(service.cancel_task_jobs_response(db, task_id, request))


@profile_router.get("")
async def list_profiles(db: Session = Depends(get_db)) -> dict:
    from app.code_quality.repository import list_enabled_profiles

    return ok(list_enabled_profiles(db))


@profile_router.post("")
async def create_profile(request: CreateReviewProfileRequest, db: Session = Depends(get_db)) -> dict:
    return ok(service.create_profile_response(db, request.model_dump(by_alias=True)))


@profile_router.get("/{profile_code}")
async def get_profile(profile_code: str, db: Session = Depends(get_db)) -> dict:
    return ok(service.get_profile_response(db, profile_code))


@profile_router.put("/{profile_code}")
async def update_profile(
    profile_code: str, request: UpdateReviewProfileRequest, db: Session = Depends(get_db)
) -> dict:
    return ok(
        service.update_profile_response(
            db, profile_code, request.model_dump(by_alias=True, exclude_unset=True)
        )
    )


@profile_router.post("/{profile_code}/reset-default-prompt")
async def reset_default_prompt(profile_code: str, db: Session = Depends(get_db)) -> dict:
    return ok(service.reset_default_prompt_response(db, profile_code))


@provider_router.get("")
async def list_providers(db: Session = Depends(get_db)) -> dict:
    return ok(service.list_provider_response(db))


@provider_router.delete("/{provider_code}")
async def delete_provider(provider_code: str, db: Session = Depends(get_db)) -> dict:
    return ok(service.delete_provider_response(db, provider_code))


@provider_router.put("/{provider_code}")
async def update_provider(provider_code: str, request: dict, db: Session = Depends(get_db)) -> dict:
    return ok(service.update_provider_response(db, provider_code, request))


@provider_router.post("/{provider_code}/test")
async def test_provider(provider_code: str, request: dict, db: Session = Depends(get_db)) -> dict:
    return ok(service.test_provider_response(db, provider_code, request))


@provider_router.post("/{provider_code}/set-default")
async def set_default_provider(provider_code: str, db: Session = Depends(get_db)) -> dict:
    return ok(service.set_default_provider_response(db, provider_code))
