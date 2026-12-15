from __future__ import annotations

import json

from sqlalchemy import update
from sqlalchemy.orm import Session

from app.code_quality.models import CodeQualityReviewSettings
from app.code_quality.repository import ensure_settings_schema, get_settings_record
from app.core.errors import AppError
from app.review_severity import DEFAULT_SEVERITY_RULES, SeverityPolicy


def _policy_record(db: Session) -> CodeQualityReviewSettings:
    ensure_settings_schema(db)
    return db.get(CodeQualityReviewSettings, 1) or get_settings_record(db)


def read_policy(db: Session) -> dict:
    record = _policy_record(db)
    return {
        "version": record.severity_policy_version,
        "rules": json.loads(record.severity_policy_json) if record.severity_policy_json else DEFAULT_SEVERITY_RULES.copy(),
    }


def save_policy(db: Session, policy: SeverityPolicy) -> dict:
    record = _policy_record(db)
    rules = policy.rules.model_dump()
    result = db.execute(update(CodeQualityReviewSettings).where(
        CodeQualityReviewSettings.id == record.id,
        CodeQualityReviewSettings.severity_policy_version == policy.version,
    ).values(severity_policy_version=policy.version + 1, severity_policy_json=json.dumps(rules, ensure_ascii=False)))
    if result.rowcount != 1:
        db.rollback()
        raise AppError("SEVERITY_POLICY_CONFLICT", "评级规则已更新，请重新加载后合并修改", 409)
    db.commit()
    return {"version": policy.version + 1, "rules": rules}
