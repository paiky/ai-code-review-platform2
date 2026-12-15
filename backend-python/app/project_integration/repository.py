from datetime import datetime
import hashlib
import json
import re
from threading import Lock
from typing import Any

from sqlalchemy import Select, func, inspect, or_, select, text
from sqlalchemy.orm import Session

from app.core.json_utils import page_response
from app.core.errors import AppError
from app.core.json_utils import read_json, read_json_array
from app.project_integration.models import (
    Project,
    ProjectAiReviewModel,
    ProjectReviewBinding,
    ProjectReviewSettings,
    ProjectTargetConfig,
    TargetTypePathMapping,
)
from app.review_rules import FILE_REVIEW_PROFILE_CODE


TARGET_TYPE_DEFAULTS = {
    "BACKEND": {
        "templateCode": "backend-default",
        "profileCode": "backend-default-ai-review",
        "pathPatterns": ["backend-python/**", "backend/**", "src/main/**", "src/test/**", "src/*.java", "src/**/*.java", "pom.xml", "requirements*.txt"],
        "reminderCardEnabled": False,
    },
    "WEB_PC": {
        "templateCode": "frontend-default",
        "profileCode": "web-pc-default-ai-review",
        "pathPatterns": ["frontend/**", "web/**", "src/**/*.tsx", "src/**/*.jsx", "src/**/*.vue"],
        "reminderCardEnabled": False,
    },
    "APP_IOS": {
        "templateCode": "frontend-default",
        "profileCode": "app-ios-default-ai-review",
        "pathPatterns": ["ios/**", "**/*.swift", "**/*.m", "**/*.mm"],
        "reminderCardEnabled": False,
    },
    "APP_ANDROID": {
        "templateCode": "frontend-default",
        "profileCode": "app-android-default-ai-review",
        "pathPatterns": ["android/**", "**/*.kt", "**/*.kts", "**/*.gradle"],
        "reminderCardEnabled": False,
    },
    "APP_CROSS_PLATFORM": {
        "templateCode": "frontend-default",
        "profileCode": "app-cross-platform-default-ai-review",
        "pathPatterns": ["flutter/**", "rn/**", "miniapp/**", "**/*.dart"],
        "reminderCardEnabled": False,
    },
    "GENERAL": {
        "templateCode": "general-default",
        "profileCode": None,
        "pathPatterns": ["**/*"],
        "reminderCardEnabled": False,
    },
}

DEFAULT_PUSH_REVIEW_POLICY = {
    "pushBranchPatterns": ["master"],
    "pushMinChangedFiles": 10,
    "pushMinDiffBytes": 30000,
    "pushMinCommitCount": 3,
    "pushMaxChangedFiles": -1,
    "pushMaxDiffBytes": -1,
    "pushDebounceSeconds": 300,
}
_SCHEMA_LOCK = Lock()
_SCHEMA_ENSURED_ENGINE_IDS: set[int] = set()


def ensure_project_config_schema(db: Session) -> None:
    engine_id = id(db.get_bind())
    if engine_id in _SCHEMA_ENSURED_ENGINE_IDS:
        _ensure_project_ai_review_model_schema(db)
        _ensure_project_review_settings_schema(db)
        return
    with _SCHEMA_LOCK:
        if engine_id in _SCHEMA_ENSURED_ENGINE_IDS:
            _ensure_project_ai_review_model_schema(db)
            _ensure_project_review_settings_schema(db)
            return
        connection = db.connection()
        inspector = inspect(connection)
        _ensure_project_ai_review_model_schema(db, inspector)
        _ensure_project_review_settings_schema(db, inspector)
        project_columns = {column["name"] for column in inspector.get_columns("projects")} if inspector.has_table("projects") else set()
        _add_column_if_missing(db, project_columns, "projects", "target_type", "VARCHAR(32) NULL")
        _add_column_if_missing(db, project_columns, "projects", "default_code_quality_profile_code", "VARCHAR(64) NULL")
        _ensure_nullable_column(db, inspector, "projects", "default_code_quality_profile_code", "VARCHAR(64)")
        _add_column_if_missing(db, project_columns, "projects", "detected_target_types", "TEXT NULL")
        _add_column_if_missing(db, project_columns, "projects", "target_detection_json", "TEXT NULL")
        task_columns = {column["name"] for column in inspector.get_columns("review_tasks")} if inspector.has_table("review_tasks") else set()
        _add_column_if_missing(db, task_columns, "review_tasks", "target_type", "VARCHAR(32) NULL")
        _add_column_if_missing(db, task_columns, "review_tasks", "target_types_json", "TEXT NULL")
        _add_column_if_missing(db, task_columns, "review_tasks", "code_quality_profile_code", "VARCHAR(64) NULL")
        result_columns = {column["name"] for column in inspector.get_columns("review_results")} if inspector.has_table("review_results") else set()
        _add_column_if_missing(db, result_columns, "review_results", "target_type", "VARCHAR(32) NULL")
        _add_column_if_missing(db, result_columns, "review_results", "reminder_card_enabled", "BOOLEAN NULL")
        db.flush()
        _SCHEMA_ENSURED_ENGINE_IDS.add(engine_id)


def _ensure_project_ai_review_model_schema(db: Session, inspector=None) -> None:
    inspector = inspector or inspect(db.connection())
    if not inspector.has_table("project_ai_review_models"):
        ProjectAiReviewModel.__table__.create(db.connection(), checkfirst=True)
        db.flush()


def _ensure_project_review_settings_schema(db: Session, inspector=None) -> None:
    inspector = inspector or inspect(db.connection())
    if not inspector.has_table("project_review_settings"):
        ProjectReviewSettings.__table__.create(db.connection(), checkfirst=True)
        db.flush()

def _add_column_if_missing(db: Session, columns: set[str], table_name: str, column_name: str, definition: str) -> None:
    if column_name in columns:
        return
    db.execute(text(f"ALTER TABLE {table_name} ADD COLUMN {column_name} {definition}"))
    columns.add(column_name)
    db.flush()


def _ensure_nullable_column(
    db: Session,
    inspector,
    table_name: str,
    column_name: str,
    column_type: str,
) -> None:
    column = next(
        (
            item
            for item in inspector.get_columns(table_name)
            if item.get("name") == column_name
        ),
        None,
    )
    if column is None or column.get("nullable", True):
        return
    if db.get_bind().dialect.name != "mysql":
        return
    db.execute(text(f"ALTER TABLE {table_name} MODIFY COLUMN {column_name} {column_type} NULL"))
    db.flush()


def project_to_dict(project: Project) -> dict:
    return {
        "id": project.id,
        "name": project.name,
        "gitProvider": project.git_provider,
        "gitProjectId": project.git_project_id,
        "repositoryUrl": project.repository_url,
        "targetType": effective_project_target_type(project),
        "detectedTargetTypes": read_json_array(project.detected_target_types),
        "targetDetection": read_json(project.target_detection_json, None),
        "defaultTemplateCode": project.default_template_code,
        "defaultCodeQualityProfileCode": project.default_code_quality_profile_code,
        "defaultCodeQualityProviderCode": project.default_code_quality_provider_code,
        "status": project.status,
    }


def list_enabled_projects(
    db: Session,
    target_type: str | None = None,
    keyword: str | None = None,
    notification_status: str | None = None,
    review_status: str | None = None,
    page_no: int | None = None,
    page_size: int | None = None,
    include_disabled: bool = False,
) -> dict:
    from app.code_quality.repository import ensure_defaults
    from app.notification.repository import ensure_webhook_schema

    ensure_project_config_schema(db)
    ensure_webhook_schema(db)
    ensure_defaults(db)
    db.commit()

    stmt: Select[tuple[Project]] = select(Project)
    if not include_disabled:
        stmt = stmt.where(Project.status == "ENABLED")
    if target_type:
        stmt = stmt.where(Project.target_type == normalize_target_type(target_type))
    normalized_keyword = str(keyword or "").strip().lower()
    if normalized_keyword:
        search_value = f"%{normalized_keyword}%"
        stmt = stmt.where(
            or_(
                func.lower(Project.name).like(search_value),
                func.lower(Project.git_project_id).like(search_value),
                func.lower(Project.repository_url).like(search_value),
            )
        )

    projects = db.scalars(stmt.order_by(Project.id.desc())).all()
    items = _project_list_items(db, projects)
    normalized_notification_status = str(notification_status or "").strip().upper()
    if normalized_notification_status:
        if normalized_notification_status == "HEALTH_WARNING":
            items = [item for item in items if item["healthWarning"]]
        else:
            items = [
                item
                for item in items
                if item["notificationStatus"] == normalized_notification_status
            ]
    normalized_review_status = str(review_status or "").strip().upper()
    if normalized_review_status:
        items = [
            item
            for item in items
            if item["reviewStatus"] == normalized_review_status
        ]

    total = len(items)
    paging_requested = page_no is not None or page_size is not None
    safe_page_no = max(int(page_no or 1), 1)
    if not paging_requested:
        return page_response(items, safe_page_no, len(items), total)
    safe_page_size = min(max(int(page_size or 20), 1), 100)
    start = (safe_page_no - 1) * safe_page_size
    return page_response(
        items[start : start + safe_page_size],
        safe_page_no,
        safe_page_size,
        total,
    )


def _project_list_items(db: Session, projects: list[Project]) -> list[dict[str, Any]]:
    if not projects:
        return []

    from app.code_quality.models import (
        CodeQualityModelProvider,
        CodeQualityReviewProfile,
        CodeQualityReviewSettings,
    )
    from app.notification.models import (
        NotificationWebhook,
        ProjectNotificationWebhook,
    )
    from app.notification.repository import mask_webhook

    project_ids = [int(project.id) for project in projects]
    settings_by_project = {
        int(settings.project_id): settings
        for settings in db.scalars(
            select(ProjectReviewSettings).where(
                ProjectReviewSettings.project_id.in_(project_ids)
            )
        ).all()
    }
    models_by_project: dict[int, list[ProjectAiReviewModel]] = {}
    project_models = db.scalars(
        select(ProjectAiReviewModel)
        .where(
            ProjectAiReviewModel.project_id.in_(project_ids),
            ProjectAiReviewModel.enabled.is_(True),
        )
        .order_by(
            ProjectAiReviewModel.project_id.asc(),
            ProjectAiReviewModel.sort_order.asc(),
            ProjectAiReviewModel.id.asc(),
        )
    ).all()
    for model in project_models:
        models_by_project.setdefault(int(model.project_id), []).append(model)

    webhook_rows = db.execute(
        select(ProjectNotificationWebhook, NotificationWebhook)
        .join(
            NotificationWebhook,
            NotificationWebhook.id == ProjectNotificationWebhook.webhook_id,
        )
        .where(
            ProjectNotificationWebhook.project_id.in_(project_ids),
            ProjectNotificationWebhook.enabled.is_(True),
        )
        .order_by(
            ProjectNotificationWebhook.project_id.asc(),
            NotificationWebhook.id.asc(),
        )
    ).all()
    webhooks_by_project: dict[
        int,
        list[tuple[ProjectNotificationWebhook, NotificationWebhook]],
    ] = {}
    for relation, webhook in webhook_rows:
        webhooks_by_project.setdefault(int(relation.project_id), []).append(
            (relation, webhook)
        )

    bindings = {binding.project_id: binding for binding in db.scalars(
        select(ProjectReviewBinding).where(ProjectReviewBinding.project_id.in_(project_ids))
    )}
    profile_code_by_project = {pid: binding.profile_code for pid, binding in bindings.items()}
    profile_codes = {
        profile_code
        for profile_code in profile_code_by_project.values()
        if profile_code
    }
    profiles_by_code = (
        {
            profile.profile_code: profile
            for profile in db.scalars(
                select(CodeQualityReviewProfile).where(
                    CodeQualityReviewProfile.profile_code.in_(profile_codes)
                )
            ).all()
        }
        if profile_codes
        else {}
    )

    settings_record = db.get(CodeQualityReviewSettings, 1)
    default_provider_code = (
        _blank_to_none(settings_record.default_provider_code)
        if settings_record is not None
        else None
    )
    provider_codes = {
        str(config.provider_code).upper()
        for config in bindings.values()
        if _blank_to_none(config.provider_code)
    }
    provider_codes.update(
        str(model.provider_code).upper()
        for model in project_models
        if _blank_to_none(model.provider_code)
    )
    provider_codes.update(
        str(profile.provider_code).upper()
        for profile in profiles_by_code.values()
        if _blank_to_none(profile.provider_code)
    )
    if default_provider_code:
        provider_codes.add(default_provider_code.upper())
    providers_by_code = (
        {
            provider.provider_code.upper(): provider
            for provider in db.scalars(
                select(CodeQualityModelProvider).where(
                    CodeQualityModelProvider.provider_code.in_(provider_codes)
                )
            ).all()
        }
        if provider_codes
        else {}
    )

    items = []
    for project in projects:
        project_id = int(project.id)
        profile_code = profile_code_by_project.get(project_id)
        profile = profiles_by_code.get(profile_code)
        profile_available = bool(
            profile is not None
            and profile.enabled
            and profile.status == "ENABLED"
        )
        review_model_names = _project_review_model_names(
            bindings.get(project_id),
            models_by_project.get(project_id, []),
            profile,
            default_provider_code,
            providers_by_code,
        )
        webhook_summary = _project_webhook_summary(
            webhooks_by_project.get(project_id, []),
            mask_webhook,
        )
        settings = settings_by_project.get(project_id)
        item = project_to_dict(project)
        item.update(
            {
                "reviewProfileCode": profile_code,
                "reviewModelNames": review_model_names,
                "triggerOnMr": (
                    bool(settings.trigger_on_mr)
                    if settings is not None
                    else True
                ),
                "triggerOnPush": (
                    bool(settings.trigger_on_push)
                    if settings is not None
                    else False
                ),
                "reviewStatus": (
                    "CONFIGURED"
                    if profile_available and review_model_names
                    else "UNCONFIGURED"
                ),
                **webhook_summary,
            }
        )
        items.append(item)
    return items


def _project_review_model_names(
    config: ProjectReviewBinding | None,
    project_models: list[ProjectAiReviewModel],
    profile,
    default_provider_code: str | None,
    providers_by_code: dict[str, Any],
) -> list[str]:
    provider_codes: list[tuple[str, str | None, str | None]] = []
    if config is not None and _blank_to_none(config.provider_code):
        provider_codes.append((str(config.provider_code), None, None))
    elif project_models:
        provider_codes.extend(
            (
                str(model.provider_code),
                _blank_to_none(model.model_name),
                _blank_to_none(model.display_name),
            )
            for model in project_models
        )
    else:
        profile_provider_code = (
            _blank_to_none(profile.provider_code)
            if profile is not None
            else None
        )
        resolved_provider_code = profile_provider_code or default_provider_code
        if resolved_provider_code:
            provider_codes.append(
                (
                    resolved_provider_code,
                    _blank_to_none(profile.model) if profile is not None else None,
                    None,
                )
            )

    names: list[str] = []
    for provider_code, model_name, display_name in provider_codes:
        provider = providers_by_code.get(provider_code.upper())
        if provider is None or not provider.enabled:
            continue
        name = (
            display_name
            or model_name
            or _blank_to_none(provider.model_name)
            or provider.provider_name
        )
        if name and name not in names:
            names.append(name)
    return names


def _project_webhook_summary(
    rows: list[tuple[Any, Any]],
    mask_webhook,
) -> dict[str, Any]:
    webhooks = []
    enabled_webhooks = []
    for _relation, webhook in rows:
        enabled = bool(webhook.enabled) and webhook.status == "ENABLED"
        item = {
            "id": int(webhook.id),
            "name": webhook.name,
            "enabled": enabled,
            "status": webhook.status,
            "webhookMasked": mask_webhook(webhook.webhook_url),
            "lastTestStatus": webhook.last_test_status,
        }
        webhooks.append(item)
        if enabled:
            enabled_webhooks.append(item)
    if not webhooks:
        notification_status = "UNCONFIGURED"
    elif enabled_webhooks:
        notification_status = "CONFIGURED"
    else:
        notification_status = "ABNORMAL"
    return {
        "notificationStatus": notification_status,
        "healthWarning": any(
            item["lastTestStatus"] == "FAILED"
            for item in enabled_webhooks
        ),
        "webhooks": webhooks,
    }


def create_project(db: Session, request: dict) -> dict:
    ensure_project_config_schema(db)
    name = str(request.get("name") or "").strip()
    git_provider = str(request.get("gitProvider") or "GITLAB").strip().upper()
    git_project_id = str(request.get("gitProjectId") or "").strip()
    if not name:
        raise AppError("VALIDATION_ERROR", "name is required", 400)
    if not git_project_id:
        raise AppError("VALIDATION_ERROR", "gitProjectId is required", 400)
    existing = db.scalars(
        select(Project).where(Project.git_provider == git_provider, Project.git_project_id == git_project_id)
    ).first()
    if existing is not None:
        raise AppError("VALIDATION_ERROR", f"Project already exists: {git_provider}/{git_project_id}", 400)
    now = datetime.now()
    project = Project(
        name=name,
        git_provider=git_provider,
        git_project_id=git_project_id,
        repository_url=_blank_to_none(request.get("repositoryUrl")),
        target_type="GENERAL",
        detected_target_types=None,
        target_detection_json=None,
        default_template_code=request.get("defaultTemplateCode") or "general-default",
        default_code_quality_profile_code=(
            request.get("defaultCodeQualityProfileCode")
            or FILE_REVIEW_PROFILE_CODE
        ),
        default_code_quality_provider_code=_blank_to_none(request.get("defaultCodeQualityProviderCode")),
        dingtalk_webhook_id=None,
        status=request.get("status") or "ENABLED",
        description=_blank_to_none(request.get("description")) or "Manually created before GitLab webhook",
        created_at=now,
        updated_at=now,
    )
    db.add(project)
    db.flush()
    db.add(ProjectReviewBinding(
        project_id=project.id, profile_code=project.default_code_quality_profile_code,
        provider_code=project.default_code_quality_provider_code,
    ))
    _create_default_project_review_settings(db, project)
    db.commit()
    return project_to_dict(project)


def find_project_by_id(db: Session, project_id: int) -> Project | None:
    ensure_project_config_schema(db)
    return db.get(Project, project_id)


def find_project_by_git_project_id(db: Session, git_project_id: str) -> Project | None:
    ensure_project_config_schema(db)
    return db.scalars(
        select(Project).where(Project.git_provider == "GITLAB", Project.git_project_id == git_project_id)
    ).first()


def upsert_gitlab_project(
    db: Session,
    git_project_id: str,
    project_name: str,
    repository_url: str | None,
) -> Project:
    ensure_project_config_schema(db)
    now = datetime.now()
    project = find_project_by_git_project_id(db, git_project_id)
    if project:
        project.name = project_name
        project.repository_url = repository_url
        project.status = "ENABLED"
        _get_or_create_project_review_settings(db, project)
        project.updated_at = now
        db.flush()
        return project

    project = Project(
        name=project_name,
        git_provider="GITLAB",
        git_project_id=git_project_id,
        repository_url=repository_url,
        target_type="GENERAL",
        detected_target_types=None,
        target_detection_json=None,
        default_template_code="general-default",
        default_code_quality_profile_code=FILE_REVIEW_PROFILE_CODE,
        default_code_quality_provider_code=None,
        dingtalk_webhook_id=None,
        status="ENABLED",
        description="Auto-created from GitLab webhook",
        created_at=now,
        updated_at=now,
    )
    db.add(project)
    db.flush()
    db.add(ProjectReviewBinding(
        project_id=project.id, profile_code=project.default_code_quality_profile_code,
        provider_code=project.default_code_quality_provider_code,
    ))
    _create_default_project_review_settings(db, project)
    db.flush()
    return project


def list_target_type_path_mappings(db: Session) -> list[dict[str, Any]]:
    ensure_project_config_schema(db)
    mappings = db.scalars(
        select(TargetTypePathMapping)
        .where(TargetTypePathMapping.target_type.in_(("APP_IOS", "APP_ANDROID", "WEB_PC", "BACKEND")))
        .order_by(TargetTypePathMapping.sort_order.asc(), TargetTypePathMapping.id.asc())
    ).all()
    return [target_type_path_mapping_to_dict(mapping) for mapping in mappings]


def target_type_path_mapping_to_dict(mapping: TargetTypePathMapping) -> dict[str, Any]:
    return {
        "id": mapping.id,
        "targetType": mapping.target_type,
        "pathPatterns": read_json_array(mapping.path_patterns),
        "enabled": bool(mapping.enabled),
        "sortOrder": int(mapping.sort_order or 0),
        "description": mapping.description,
    }


def _create_default_project_review_settings(db: Session, project: Project) -> ProjectReviewSettings:
    now = datetime.now()
    settings = ProjectReviewSettings(
        project_id=int(project.id),
        trigger_on_mr=True,
        trigger_on_push=False,
        trigger_only_when_risk_matched=False,
        auto_fix_preview_enabled=False,
        auto_fix_preview_severities=json.dumps(["MAJOR"], ensure_ascii=False),
        push_branch_patterns=json.dumps(DEFAULT_PUSH_REVIEW_POLICY["pushBranchPatterns"], ensure_ascii=False),
        push_min_changed_files=int(DEFAULT_PUSH_REVIEW_POLICY["pushMinChangedFiles"]),
        push_min_diff_bytes=int(DEFAULT_PUSH_REVIEW_POLICY["pushMinDiffBytes"]),
        push_min_commit_count=int(DEFAULT_PUSH_REVIEW_POLICY["pushMinCommitCount"]),
        push_max_changed_files=int(DEFAULT_PUSH_REVIEW_POLICY["pushMaxChangedFiles"]),
        push_max_diff_bytes=int(DEFAULT_PUSH_REVIEW_POLICY["pushMaxDiffBytes"]),
        push_debounce_seconds=int(DEFAULT_PUSH_REVIEW_POLICY["pushDebounceSeconds"]),
        created_at=now,
        updated_at=now,
    )
    db.add(settings)
    return settings


def _get_or_create_project_review_settings(db: Session, project: Project) -> ProjectReviewSettings:
    ensure_project_config_schema(db)
    settings = db.get(ProjectReviewSettings, int(project.id))
    if settings is None:
        settings = _create_default_project_review_settings(db, project)
        db.flush()
    return settings


def project_review_settings_response(db: Session, project_id: int) -> dict[str, Any]:
    project = find_project_by_id(db, project_id)
    if project is None:
        raise AppError("RESOURCE_NOT_FOUND", f"Project not found: {project_id}", 404)
    settings = _get_or_create_project_review_settings(db, project)
    db.commit()
    return {**project_review_settings_to_dict(settings), "autoFixEnabled": project_auto_fix_enabled(db, project_id)}


def update_project_review_settings(db: Session, project_id: int, request: dict[str, Any]) -> dict[str, Any]:
    project = find_project_by_id(db, project_id)
    if project is None:
        raise AppError("RESOURCE_NOT_FOUND", f"Project not found: {project_id}", 404)
    settings = _get_or_create_project_review_settings(db, project)
    _apply_project_review_settings(db, settings, request)
    db.commit()
    return {**project_review_settings_to_dict(settings), "autoFixEnabled": project_auto_fix_enabled(db, project_id)}


def project_auto_fix_schema_ready(db: Session) -> bool:
    inspector = inspect(db.connection())
    return inspector.has_table(ProjectReviewSettings.__tablename__) and any(
        column["name"] == "auto_fix_enabled"
        for column in inspector.get_columns(ProjectReviewSettings.__tablename__)
    )


def project_auto_fix_enabled(db: Session, project_id: int, *, for_update: bool = False) -> bool:
    if not project_auto_fix_schema_ready(db):
        return False
    query = select(ProjectReviewSettings.auto_fix_enabled).where(ProjectReviewSettings.project_id == project_id)
    return db.scalar(query.with_for_update() if for_update else query) is True


def _apply_project_review_settings(
    db: Session,
    settings: ProjectReviewSettings,
    request: dict[str, Any],
) -> None:
    if request.get("autoFixEnabled") is not None and not project_auto_fix_schema_ready(db):
        raise AppError("AUTO_FIX_UNAVAILABLE", "项目自动修复设置尚未迁移", 409)
    bool_fields = {
        "triggerOnMr": "trigger_on_mr",
        "triggerOnPush": "trigger_on_push",
        "triggerOnlyWhenRiskMatched": "trigger_only_when_risk_matched",
        "autoFixEnabled": "auto_fix_enabled",
        "autoFixPreviewEnabled": "auto_fix_preview_enabled",
    }
    for json_field, column_name in bool_fields.items():
        if json_field in request and request[json_field] is not None:
            setattr(settings, column_name, bool(request[json_field]))
    if request.get("autoFixPreviewSeverities") is not None:
        settings.auto_fix_preview_severities = json.dumps(
            _normalize_auto_fix_preview_severities(request["autoFixPreviewSeverities"]),
            ensure_ascii=False,
        )
    if request.get("pushBranchPatterns") is not None:
        settings.push_branch_patterns = json.dumps(
            _normalize_branch_patterns(request["pushBranchPatterns"]),
            ensure_ascii=False,
        )
    int_fields = {
        "pushMinChangedFiles": "push_min_changed_files",
        "pushMinDiffBytes": "push_min_diff_bytes",
        "pushMinCommitCount": "push_min_commit_count",
        "pushMaxChangedFiles": "push_max_changed_files",
        "pushMaxDiffBytes": "push_max_diff_bytes",
        "pushDebounceSeconds": "push_debounce_seconds",
    }
    for json_field, column_name in int_fields.items():
        if json_field in request and request[json_field] is not None:
            setattr(settings, column_name, int(request[json_field]))
    settings.updated_at = datetime.now()


def get_project_push_policy(db: Session, project: Project) -> dict[str, Any]:
    return project_review_settings_to_dict(_get_or_create_project_review_settings(db, project))


def get_project_review_policy(db: Session, project: Project) -> dict[str, Any]:
    return {
        "reviewEngine": "AGENT",
        "agentSourceExportAllowed": True,
        "aiReviewEnabled": True,
        "triggerOnManual": True,
        **project_review_settings_to_dict(_get_or_create_project_review_settings(db, project)),
    }


def project_review_settings_to_dict(settings: ProjectReviewSettings) -> dict[str, Any]:
    return {
        "projectId": int(settings.project_id),
        "source": "PROJECT",
        "triggerOnMr": bool(settings.trigger_on_mr),
        "triggerOnPush": bool(settings.trigger_on_push),
        "triggerOnlyWhenRiskMatched": bool(settings.trigger_only_when_risk_matched),
        "autoFixPreviewEnabled": bool(settings.auto_fix_preview_enabled),
        "autoFixPreviewSeverities": read_json_array(settings.auto_fix_preview_severities) or ["MAJOR"],
        "pushBranchPatterns": (
            read_json_array(settings.push_branch_patterns)
            or list(DEFAULT_PUSH_REVIEW_POLICY["pushBranchPatterns"])
        ),
        "pushMinChangedFiles": _policy_int(settings.push_min_changed_files, "pushMinChangedFiles"),
        "pushMinDiffBytes": _policy_int(settings.push_min_diff_bytes, "pushMinDiffBytes"),
        "pushMinCommitCount": _policy_int(settings.push_min_commit_count, "pushMinCommitCount"),
        "pushMaxChangedFiles": _policy_int(settings.push_max_changed_files, "pushMaxChangedFiles"),
        "pushMaxDiffBytes": _policy_int(settings.push_max_diff_bytes, "pushMaxDiffBytes"),
        "pushDebounceSeconds": _policy_int(settings.push_debounce_seconds, "pushDebounceSeconds"),
    }


def project_review_binding(db: Session, project_id: int) -> ProjectReviewBinding:
    binding = db.get(ProjectReviewBinding, project_id)
    if binding is None:
        raise AppError("PROJECT_REVIEW_BINDING_MISSING", "项目审查配置缺失，请核对 V74 转换", 409)
    return binding


def list_project_target_configs(db: Session, project_id: int) -> list[dict]:
    project = find_project_by_id(db, project_id)
    if project is None:
        raise AppError("RESOURCE_NOT_FOUND", f"Project not found: {project_id}", 404)
    configs = db.scalars(
        select(ProjectTargetConfig)
        .where(ProjectTargetConfig.project_id == project_id)
        .order_by(ProjectTargetConfig.target_type.asc())
    ).all()
    return [target_config_to_dict(config) for config in configs]


def find_target_config(db: Session, project_id: int, target_type: str) -> ProjectTargetConfig | None:
    ensure_project_config_schema(db)
    return db.scalars(
        select(ProjectTargetConfig)
        .where(ProjectTargetConfig.project_id == project_id, ProjectTargetConfig.target_type == normalize_target_type(target_type))
    ).first()


def target_config_to_dict(config: ProjectTargetConfig) -> dict:
    return {
        "id": config.id,
        "projectId": config.project_id,
        "targetType": config.target_type,
        "templateCode": config.template_code,
        "codeQualityProfileCode": config.code_quality_profile_code,
        "providerCode": config.provider_code,
        "pathPatterns": read_json_array(config.path_patterns),
        "reminderCardEnabled": False,
        "enabled": bool(config.enabled),
        "description": config.description,
    }


def list_project_ai_review_models(
    db: Session,
    project_id: int,
    *,
    enabled_only: bool = False,
) -> list[dict[str, Any]]:
    ensure_project_config_schema(db)
    stmt = select(ProjectAiReviewModel).where(ProjectAiReviewModel.project_id == project_id)
    if enabled_only:
        stmt = stmt.where(ProjectAiReviewModel.enabled.is_(True))
    records = db.scalars(
        stmt.order_by(ProjectAiReviewModel.sort_order.asc(), ProjectAiReviewModel.id.asc())
    ).all()
    return [project_ai_review_model_to_dict(record) for record in records]


def project_ai_review_model_to_dict(record: ProjectAiReviewModel) -> dict[str, Any]:
    return {
        "id": record.id,
        "projectId": record.project_id,
        "reviewKey": record.review_key,
        "providerCode": record.provider_code,
        "modelName": record.model_name,
        "displayName": record.display_name,
        "enabled": bool(record.enabled),
        "sortOrder": int(record.sort_order),
    }


def project_configuration_response(db: Session, project_id: int) -> dict[str, Any]:
    project = find_project_by_id(db, project_id)
    if project is None:
        raise AppError("RESOURCE_NOT_FOUND", f"Project not found: {project_id}", 404)
    settings = _get_or_create_project_review_settings(db, project)
    db.commit()
    return _project_configuration_to_dict(db, project, settings)


def update_project_configuration(
    db: Session,
    project_id: int,
    request: dict[str, Any],
) -> dict[str, Any]:
    project = find_project_by_id(db, project_id)
    if project is None:
        raise AppError("RESOURCE_NOT_FOUND", f"Project not found: {project_id}", 404)
    try:
        if request.get("memorySettings") is not None:
            from app.review_memory.schemas import MemorySettingsUpdate
            from app.review_memory.settings import update_settings

            update_settings(db, project_id, MemorySettingsUpdate.model_validate(request["memorySettings"]))
        if request.get("targetType") and request["targetType"] != effective_project_target_type(project):
            raise AppError("PROJECT_TARGET_RETIRED", "项目选端已退役，请直接设置 Profile", 410)
        binding = project_review_binding(db, project_id)
        target_request = dict(request.get("targetConfig") or {})
        if "providerCode" in request:
            target_request["providerCode"] = request["providerCode"]
        if "profileCode" in request:
            target_request["codeQualityProfileCode"] = request["profileCode"]
        profile_code = _blank_to_none(target_request.get("codeQualityProfileCode"))
        provider_code = _blank_to_none(target_request.get("providerCode"))
        provider_code = provider_code.upper() if provider_code else None
        model_requests = request.get("aiReviewModels") or []
        webhook_ids = list(dict.fromkeys(int(value) for value in request.get("webhookIds") or []))
        _validate_project_configuration(
            db,
            target_request,
            model_requests,
            webhook_ids,
        )
        now = datetime.now()
        if "codeQualityProfileCode" in target_request:
            binding.profile_code = project.default_code_quality_profile_code = profile_code
        if "providerCode" in target_request:
            binding.provider_code = project.default_code_quality_provider_code = provider_code
        settings = _get_or_create_project_review_settings(db, project)
        _apply_project_review_settings(db, settings, request["reviewSettings"])
        if "aiReviewModels" in request:
            _replace_project_ai_review_models(db, project, model_requests)
        _replace_project_notification_webhooks(db, project, webhook_ids)
        project.updated_at = now
        db.commit()
        return _project_configuration_to_dict(db, project, settings)
    except Exception:
        db.rollback()
        raise


def _project_configuration_to_dict(
    db: Session,
    project: Project,
    settings: ProjectReviewSettings,
) -> dict[str, Any]:
    from app.notification.models import ProjectNotificationWebhook
    from app.review_memory.settings import read_settings

    target_type = effective_project_target_type(project)
    config = db.scalars(
        select(ProjectTargetConfig).where(
            ProjectTargetConfig.project_id == project.id,
            ProjectTargetConfig.target_type == target_type,
            ProjectTargetConfig.enabled.is_(True),
        )
    ).first()
    binding = db.get(ProjectReviewBinding, project.id)
    target_config = target_config_to_dict(config) if config else _default_target_config_response(project)
    profile_code = binding.profile_code if binding else None
    target_config["codeQualityProfileCode"] = profile_code
    if binding is not None:
        target_config["providerCode"] = binding.provider_code
    webhook_ids = [
        int(value)
        for value in db.scalars(
            select(ProjectNotificationWebhook.webhook_id)
            .where(
                ProjectNotificationWebhook.project_id == project.id,
                ProjectNotificationWebhook.enabled.is_(True),
            )
            .order_by(ProjectNotificationWebhook.webhook_id.asc())
        ).all()
    ]
    return {
        "projectId": int(project.id),
        "profileCode": profile_code,
        "providerCode": binding.provider_code if binding else None,
        "targetType": target_type,
        "targetTypes": [target_type],
        "targetConfig": target_config,
        "aiReviewModels": list_project_ai_review_models(db, int(project.id)),
        "autoFixEditable": project_auto_fix_schema_ready(db),
        "reviewSettings": {
            **project_review_settings_to_dict(settings),
            "autoFixEnabled": project_auto_fix_enabled(db, project.id),
        },
        "memorySettings": read_settings(db, int(project.id)).model_dump(by_alias=True),
        "webhookIds": webhook_ids,
    }


def project_configuration_defaults_response(
    target_type: str,
) -> dict[str, Any]:
    normalized_target_type = normalize_target_type(target_type)
    return {
        "targetType": normalized_target_type,
        "targetConfig": _target_configuration_defaults(normalized_target_type),
    }


def _target_configuration_defaults(target_type: str) -> dict[str, Any]:
    normalized_target_type = normalize_target_type(target_type)
    defaults = TARGET_TYPE_DEFAULTS.get(
        normalized_target_type,
        TARGET_TYPE_DEFAULTS["GENERAL"],
    )
    return {
        "targetType": normalized_target_type,
        "templateCode": defaults["templateCode"],
        "codeQualityProfileCode": defaults["profileCode"],
        "providerCode": None,
        "pathPatterns": list(defaults["pathPatterns"]),
        "reminderCardEnabled": bool(defaults["reminderCardEnabled"]),
    }


def _validate_project_configuration(
    db: Session,
    target_request: dict[str, Any],
    model_requests: list[dict[str, Any]],
    webhook_ids: list[int],
) -> None:
    from app.code_quality.models import CodeQualityModelProvider
    from app.code_quality.repository import DEFAULT_PROFILE_DEFINITIONS, find_profile_by_code
    from app.notification.models import NotificationWebhook

    profile_code = _blank_to_none(target_request.get("codeQualityProfileCode"))
    if profile_code:
        profile = find_profile_by_code(db, profile_code, ensure=False)
        if profile is None and profile_code in DEFAULT_PROFILE_DEFINITIONS:
            profile = find_profile_by_code(db, profile_code)
        if profile is None or not profile.enabled or profile.status != "ENABLED":
            raise AppError(
                "VALIDATION_ERROR",
                f"Code quality review profile is unavailable: {profile_code}",
                400,
            )
    provider_codes = {
        value.upper()
        for value in [_blank_to_none(target_request.get("providerCode"))]
        if value
    }
    provider_codes.update(
        str(item.get("providerCode") or "").strip().upper()
        for item in model_requests
        if item.get("providerCode")
    )
    if provider_codes:
        providers = db.scalars(
            select(CodeQualityModelProvider).where(
                CodeQualityModelProvider.provider_code.in_(provider_codes),
                CodeQualityModelProvider.enabled.is_(True),
            )
        ).all()
        found_codes = {str(provider.provider_code).upper() for provider in providers}
        missing = sorted(provider_codes - found_codes)
        if missing:
            raise AppError("VALIDATION_ERROR", f"Model provider is unavailable: {missing[0]}", 400)
    if webhook_ids:
        webhooks = db.scalars(
            select(NotificationWebhook).where(
                NotificationWebhook.id.in_(webhook_ids),
                NotificationWebhook.channel == "DINGTALK",
            )
        ).all()
        found_webhook_ids = {int(webhook.id) for webhook in webhooks}
        missing_webhooks = sorted(set(webhook_ids) - found_webhook_ids)
        if missing_webhooks:
            raise AppError(
                "RESOURCE_NOT_FOUND",
                f"Notification webhook not found: {missing_webhooks[0]}",
                404,
            )


def _replace_project_ai_review_models(
    db: Session,
    project: Project,
    raw_items: list[dict[str, Any]],
) -> None:
    for record in db.scalars(
        select(ProjectAiReviewModel).where(ProjectAiReviewModel.project_id == project.id)
    ).all():
        db.delete(record)
    db.flush()
    now = datetime.now()
    seen_keys: set[str] = set()
    seen_provider_models: set[tuple[str, str | None]] = set()
    for index, raw_item in enumerate(raw_items):
        provider_code = str(raw_item.get("providerCode") or "").strip().upper()
        model_name = _blank_to_none(raw_item.get("modelName"))
        provider_model = (provider_code, model_name)
        if provider_model in seen_provider_models:
            raise AppError(
                "VALIDATION_ERROR",
                f"Duplicate project AI Review provider/model: {provider_code}/{model_name or 'default'}",
                400,
            )
        seen_provider_models.add(provider_model)
        review_key = _blank_to_none(raw_item.get("reviewKey")) or make_ai_review_model_key(
            provider_code,
            model_name,
            index,
        )
        if review_key in seen_keys:
            raise AppError(
                "VALIDATION_ERROR",
                f"Duplicate project AI Review reviewKey: {review_key}",
                400,
            )
        seen_keys.add(review_key)
        db.add(
            ProjectAiReviewModel(
                project_id=project.id,
                review_key=review_key,
                provider_code=provider_code,
                model_name=model_name,
                display_name=_blank_to_none(raw_item.get("displayName")),
                enabled=bool(raw_item.get("enabled", True)),
                sort_order=int(raw_item.get("sortOrder") or 0),
                created_at=now,
                updated_at=now,
            )
        )
    db.flush()


def _replace_project_notification_webhooks(
    db: Session,
    project: Project,
    webhook_ids: list[int],
) -> None:
    from app.notification.models import ProjectNotificationWebhook

    for record in db.scalars(
        select(ProjectNotificationWebhook).where(
            ProjectNotificationWebhook.project_id == project.id
        )
    ).all():
        db.delete(record)
    db.flush()
    now = datetime.now()
    for webhook_id in webhook_ids:
        db.add(
            ProjectNotificationWebhook(
                project_id=project.id,
                webhook_id=webhook_id,
                enabled=True,
                created_at=now,
                updated_at=now,
            )
        )
    db.flush()


def _default_target_config_response(project: Project) -> dict:
    target_type = effective_project_target_type(project)
    defaults = TARGET_TYPE_DEFAULTS.get(target_type, TARGET_TYPE_DEFAULTS["GENERAL"])
    return {
        "id": None,
        "projectId": project.id,
        "targetType": target_type,
        "templateCode": project.default_template_code or defaults["templateCode"],
        "codeQualityProfileCode": project.default_code_quality_profile_code or defaults["profileCode"],
        "providerCode": project.default_code_quality_provider_code,
        "pathPatterns": defaults["pathPatterns"],
        "reminderCardEnabled": bool(defaults["reminderCardEnabled"]),
        "enabled": True,
        "description": "单端类型默认配置（未保存）",
    }


def effective_project_target_type(project: Project) -> str:
    return normalize_target_type(_blank_to_none(project.target_type) or "GENERAL")


def normalize_target_type(value: str | None) -> str:
    normalized = str(value or "BACKEND").strip().upper().replace("-", "_")
    return normalized if normalized in TARGET_TYPE_DEFAULTS else "GENERAL"


def make_ai_review_model_key(provider_code: str, model_name: str | None, index: int = 0) -> str:
    provider_part = _slug(provider_code or "provider")
    model_part = _slug(model_name or "default")
    base = f"{provider_part}-{model_part}".strip("-") or "default"
    if len(base) <= 48:
        return base
    digest = hashlib.sha1(f"{provider_code}:{model_name}:{index}".encode("utf-8")).hexdigest()[:10]
    return f"{base[:37].rstrip('-')}-{digest}"


def _slug(value: str | None) -> str:
    text_value = str(value or "").strip().lower()
    text_value = re.sub(r"[^a-z0-9]+", "-", text_value).strip("-")
    return text_value or "default"


def _blank_to_none(value) -> str | None:
    if value is None:
        return None
    text_value = str(value).strip()
    return text_value or None


def _policy_int(value: Any, field: str) -> int:
    return _int_or_default(value, field)


def _normalize_auto_fix_preview_severities(value: Any) -> list[str]:
    allowed = {"CRITICAL", "MAJOR", "MINOR", "LOW"}
    raw_values = value if isinstance(value, list) else []
    result: list[str] = []
    for item in raw_values:
        normalized = str(item or "").strip().upper()
        if normalized in allowed and normalized not in result:
            result.append(normalized)
    return result or ["MAJOR"]


def _normalize_branch_patterns(value: Any) -> list[str]:
    raw_values = value if isinstance(value, list) else []
    result: list[str] = []
    for item in raw_values:
        normalized = str(item or "").strip()
        if normalized and normalized not in result:
            result.append(normalized)
    if not result:
        raise AppError("VALIDATION_ERROR", "pushBranchPatterns must contain at least one pattern", 400)
    return result


def _int_or_default(value: Any, field: str) -> int:
    if value is None:
        return int(DEFAULT_PUSH_REVIEW_POLICY[field])
    try:
        return int(value)
    except (TypeError, ValueError):
        return int(DEFAULT_PUSH_REVIEW_POLICY[field])
