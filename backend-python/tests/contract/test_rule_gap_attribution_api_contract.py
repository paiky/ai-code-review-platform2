from __future__ import annotations

from datetime import datetime
import json

from fastapi.testclient import TestClient
from sqlalchemy.orm import Session

from app.code_quality.models import CodeQualityReviewProgressEvent, CodeQualityReviewResult
from app.project_integration.models import Project
from app.review_feedback.service import ai_finding_fingerprint
from app.review_record.models import ReviewTask


def test_ai_finding_case_auto_captures_latest_context_pack_rule_gap_summary_safely(
    client: TestClient,
    db_session: Session,
) -> None:
    fingerprint = _seed_project_task_and_result(db_session)
    db_session.add(
        CodeQualityReviewProgressEvent(
            id=88301,
            task_id=88201,
            review_key="deepseek-main",
            phase="CONTEXT_PACK_BUILT",
            level="INFO",
            message="Context Pack 已构建",
            detail=json.dumps(
                {
                    "summary": {
                        "ruleGapItems": [
                            {
                                "gapType": "UNSUPPORTED_PLANNER_SIGNAL",
                                "signal": "CACHE_WRITE_DELETE_CHANGED",
                                "requestedContext": "CACHE_USAGE_CONTEXT",
                                "suggestedCapability": (
                                    r"Add cache retriever D:\projects\private\repo; "
                                    "Authorization: Bearer super-secret-token"
                                ),
                                "sourceSnippet": "line with source code",
                                "providerRawOutput": "provider raw output",
                            }
                        ]
                    }
                },
                ensure_ascii=False,
            ),
            created_at=datetime.now(),
        )
    )
    db_session.commit()

    response = client.post(
        "/api/evaluation-cases",
        json={
            "source": "AI_FINDING",
            "taskId": 88201,
            "reviewKey": "deepseek-main",
            "fingerprint": fingerprint,
            "verdict": "CONTEXT_MISSING",
        },
    )

    assert response.status_code == 200
    data = response.json()["data"]
    summary = data["ruleGapAttribution"]["ruleGapSummary"]
    assert summary[0]["gapType"] == "UNSUPPORTED_PLANNER_SIGNAL"
    assert summary[0]["signal"] == "CACHE_WRITE_DELETE_CHANGED"
    assert summary[0]["progressEventId"] == 88301
    payload = json.dumps(data, ensure_ascii=False)
    assert "super-secret-token" not in payload
    assert r"D:\projects" not in payload
    assert "line with source code" not in payload
    assert "provider raw output" not in payload


def _seed_project_task_and_result(db_session: Session) -> str:
    now = datetime.now()
    db_session.add(
        Project(
            id=88101,
            name="rule-gap-attribution-service",
            git_provider="GITLAB",
            git_project_id="rule-gap-88101",
            repository_url="https://gitlab.example.com/demo/rule-gap-attribution",
            default_template_code="backend-default",
            default_code_quality_profile_code="backend-default-ai-review",
            default_code_quality_provider_code="DEEPSEEK",
            status="ENABLED",
            created_at=now,
            updated_at=now,
        )
    )
    for task_id in (88201, 88202):
        db_session.add(
            ReviewTask(
                id=task_id,
                project_id=88101,
                trigger_type="GITLAB_MR_WEBHOOK",
                external_source_id=str(task_id),
                external_url=f"https://gitlab.example.com/demo/rule-gap-attribution/-/merge_requests/{task_id}",
                source_branch="feature/rule-gap-attribution",
                target_branch="main",
                template_code="backend-default",
                code_quality_profile_code="backend-default-ai-review",
                status="SUCCESS",
                review_status="MAJOR",
                risk_level="HIGH",
                created_at=now,
                updated_at=now,
            )
        )
    findings = [
        {
            "findingId": "finding-rule-gap-1",
            "severity": "MAJOR",
            "category": "CACHE_CONSISTENCY",
            "filePath": "src/main/java/demo/OrderService.java",
            "title": "缓存删除缺少调用方上下文",
            "contextStatus": "PARTIAL",
        }
    ]
    result = CodeQualityReviewResult(
        id=88401,
        task_id=88201,
        review_key="deepseek-main",
        project_id=88101,
        profile_code="backend-default-ai-review",
        provider="DEEPSEEK",
        model="deepseek-v4-pro",
        display_name="DeepSeek 主审",
        sort_order=10,
        status="SUCCESS",
        overall_level="MAJOR",
        summary="发现 1 个缓存问题。",
        finding_count=1,
        findings_json=json.dumps(findings, ensure_ascii=False),
        raw_output=None,
        created_at=now,
        updated_at=now,
    )
    db_session.add(result)
    db_session.commit()
    return ai_finding_fingerprint(result, findings[0], 0)
