from sqlalchemy import BigInteger, Boolean, DateTime, Integer, String, Text, UniqueConstraint
from sqlalchemy.orm import Mapped, mapped_column

from app.core.database import Base


ID_TYPE = BigInteger().with_variant(Integer, "sqlite")


class Project(Base):
    __tablename__ = "projects"

    id: Mapped[int] = mapped_column(ID_TYPE, primary_key=True)
    name: Mapped[str] = mapped_column(String(128), nullable=False)
    git_provider: Mapped[str] = mapped_column(String(32), nullable=False)
    git_project_id: Mapped[str] = mapped_column(String(128), nullable=False)
    repository_url: Mapped[str | None] = mapped_column(String(512))
    target_type: Mapped[str] = mapped_column(String(32), nullable=False, default="GENERAL")
    detected_target_types: Mapped[str | None] = mapped_column(Text)
    target_detection_json: Mapped[str | None] = mapped_column(Text)
    default_template_code: Mapped[str] = mapped_column(String(64), nullable=False)
    default_code_quality_profile_code: Mapped[str | None] = mapped_column(String(64))
    default_code_quality_provider_code: Mapped[str | None] = mapped_column(String(64))
    dingtalk_webhook_id: Mapped[int | None] = mapped_column(BigInteger)
    status: Mapped[str] = mapped_column(String(32), nullable=False)
    description: Mapped[str | None] = mapped_column(String(512))
    created_at: Mapped[object | None] = mapped_column(DateTime)
    updated_at: Mapped[object | None] = mapped_column(DateTime)

class ProjectReviewBinding(Base):
    __tablename__ = "project_review_bindings"

    project_id: Mapped[int] = mapped_column(ID_TYPE, primary_key=True, autoincrement=False)
    profile_code: Mapped[str | None] = mapped_column(String(64))
    provider_code: Mapped[str | None] = mapped_column(String(64))


class TargetTypePathMapping(Base):
    __tablename__ = "target_type_path_mappings"
    __table_args__ = (
        UniqueConstraint("target_type", name="uk_target_type_path_mapping"),
    )

    id: Mapped[int] = mapped_column(ID_TYPE, primary_key=True)
    target_type: Mapped[str] = mapped_column(String(32), nullable=False)
    path_patterns: Mapped[str] = mapped_column(Text, nullable=False)
    enabled: Mapped[bool] = mapped_column(Boolean, nullable=False, default=True)
    sort_order: Mapped[int] = mapped_column(Integer, nullable=False, default=0)
    description: Mapped[str | None] = mapped_column(String(512))
    created_at: Mapped[object | None] = mapped_column(DateTime)
    updated_at: Mapped[object | None] = mapped_column(DateTime)


class ProjectTargetConfig(Base):
    __tablename__ = "project_target_configs"
    __table_args__ = (
        UniqueConstraint("project_id", "target_type", name="uk_project_target_config"),
    )

    id: Mapped[int] = mapped_column(ID_TYPE, primary_key=True)
    project_id: Mapped[int] = mapped_column(BigInteger, nullable=False)
    target_type: Mapped[str] = mapped_column(String(32), nullable=False)
    template_code: Mapped[str] = mapped_column(String(64), nullable=False)
    code_quality_profile_code: Mapped[str | None] = mapped_column(String(64))
    provider_code: Mapped[str | None] = mapped_column(String(64))
    path_patterns: Mapped[str] = mapped_column(Text, nullable=False)
    reminder_card_enabled: Mapped[bool] = mapped_column(Boolean, nullable=False, default=False)
    enabled: Mapped[bool] = mapped_column(Boolean, nullable=False, default=True)
    description: Mapped[str | None] = mapped_column(String(512))
    created_at: Mapped[object | None] = mapped_column(DateTime)
    updated_at: Mapped[object | None] = mapped_column(DateTime)


class GitLabMergeRequestEvent(Base):
    __tablename__ = "gitlab_mr_webhook_events"

    id: Mapped[int] = mapped_column(ID_TYPE, primary_key=True)
    task_id: Mapped[int] = mapped_column(BigInteger, nullable=False)
    git_project_id: Mapped[str] = mapped_column(String(128), nullable=False)
    project_name: Mapped[str] = mapped_column(String(128), nullable=False)
    mr_id: Mapped[str] = mapped_column(String(128), nullable=False)
    event_action: Mapped[str | None] = mapped_column(String(64))
    event_time: Mapped[object | None] = mapped_column(DateTime)
    source_branch: Mapped[str | None] = mapped_column(String(255))
    target_branch: Mapped[str | None] = mapped_column(String(255))
    author_name: Mapped[str | None] = mapped_column(String(128))
    author_username: Mapped[str | None] = mapped_column(String(128))
    changed_files_summary: Mapped[str] = mapped_column(Text, nullable=False)
    raw_payload: Mapped[str] = mapped_column(Text, nullable=False)
    created_at: Mapped[object | None] = mapped_column(DateTime)
    updated_at: Mapped[object | None] = mapped_column(DateTime)


class GitLabPushEvent(Base):
    __tablename__ = "gitlab_push_webhook_events"

    id: Mapped[int] = mapped_column(ID_TYPE, primary_key=True)
    task_id: Mapped[int] = mapped_column(BigInteger, nullable=False)
    git_project_id: Mapped[str] = mapped_column(String(128), nullable=False)
    project_name: Mapped[str] = mapped_column(String(128), nullable=False)
    ref: Mapped[str | None] = mapped_column(String(255))
    branch_name: Mapped[str | None] = mapped_column(String(255))
    before_sha: Mapped[str | None] = mapped_column(String(128))
    after_sha: Mapped[str] = mapped_column(String(128), nullable=False)
    event_time: Mapped[object | None] = mapped_column(DateTime)
    author_name: Mapped[str | None] = mapped_column(String(128))
    author_username: Mapped[str | None] = mapped_column(String(128))
    changed_files_summary: Mapped[str] = mapped_column(Text, nullable=False)
    raw_payload: Mapped[str] = mapped_column(Text, nullable=False)
    created_at: Mapped[object | None] = mapped_column(DateTime)
    updated_at: Mapped[object | None] = mapped_column(DateTime)


class ProjectReviewSettings(Base):
    __tablename__ = "project_review_settings"
    # New optional features must not make legacy reads/inserts require an unapplied migration.
    __mapper_args__ = {"eager_defaults": False}

    project_id: Mapped[int] = mapped_column(BigInteger, primary_key=True)
    memory_enabled: Mapped[bool] = mapped_column(
        Boolean, nullable=False, server_default="1", deferred=True
    )
    memory_settings_version: Mapped[int] = mapped_column(
        Integer, nullable=False, server_default="1", deferred=True
    )
    trigger_on_mr: Mapped[bool] = mapped_column(Boolean, nullable=False, default=True)
    trigger_on_push: Mapped[bool] = mapped_column(Boolean, nullable=False, default=False)
    trigger_only_when_risk_matched: Mapped[bool] = mapped_column(Boolean, nullable=False, default=False)
    auto_fix_enabled: Mapped[bool] = mapped_column(
        Boolean, nullable=False, server_default="0", deferred=True
    )
    auto_fix_preview_enabled: Mapped[bool] = mapped_column(Boolean, nullable=False, default=False)
    auto_fix_preview_severities: Mapped[str | None] = mapped_column(Text)
    push_branch_patterns: Mapped[str | None] = mapped_column(Text)
    push_min_changed_files: Mapped[int | None] = mapped_column(Integer, default=10)
    push_min_diff_bytes: Mapped[int | None] = mapped_column(Integer, default=30000)
    push_min_commit_count: Mapped[int | None] = mapped_column(Integer, default=3)
    push_max_changed_files: Mapped[int | None] = mapped_column(Integer, default=-1)
    push_max_diff_bytes: Mapped[int | None] = mapped_column(Integer, default=-1)
    push_debounce_seconds: Mapped[int | None] = mapped_column(Integer, default=300)
    created_at: Mapped[object | None] = mapped_column(DateTime)
    updated_at: Mapped[object | None] = mapped_column(DateTime)

class ProjectAiReviewModel(Base):
    __tablename__ = "project_ai_review_models"
    __table_args__ = (
        UniqueConstraint("project_id", "review_key", name="uk_project_ai_review_model_key"),
    )

    id: Mapped[int] = mapped_column(ID_TYPE, primary_key=True)
    project_id: Mapped[int] = mapped_column(BigInteger, nullable=False)
    review_key: Mapped[str] = mapped_column(String(64), nullable=False)
    provider_code: Mapped[str] = mapped_column(String(64), nullable=False)
    model_name: Mapped[str | None] = mapped_column(String(128))
    display_name: Mapped[str | None] = mapped_column(String(128))
    enabled: Mapped[bool] = mapped_column(Boolean, nullable=False, default=True)
    sort_order: Mapped[int] = mapped_column(Integer, nullable=False, default=0)
    created_at: Mapped[object | None] = mapped_column(DateTime)
    updated_at: Mapped[object | None] = mapped_column(DateTime)
