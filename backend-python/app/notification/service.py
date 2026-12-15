from __future__ import annotations

from urllib.parse import quote
from datetime import datetime

import httpx
from sqlalchemy.orm import Session

from app.core.config import get_settings
from app.notification.repository import (
    enabled_webhooks_for_task,
    get_notification_webhook,
    has_any_enabled_webhook_for_task,
    notification_webhook_to_dict,
)


def send_review_summary(
    db: Session,
    task_id: int,
    risk_card: dict | None,
    focus_change_types: list[str] | None,
    code_quality_result: dict | None,
    context: dict,
    dingtalk_notification_enabled: bool | None = None,
    focus_rule_codes: list[str] | None = None,
    reminder_card_enabled: bool = True,
) -> dict:
    notification_card = (
        filter_risk_card(risk_card, focus_change_types, focus_rule_codes) if risk_card else None
    )
    if not reminder_card_enabled:
        notification_card = None
    if _should_skip_review_summary(notification_card, code_quality_result, context):
        skipped = {
            "target": "DINGTALK_REVIEW_SUMMARY",
            "status": "SKIPPED",
            "requestDigest": "No focused reminders or code quality findings matched.",
            "responseBody": None,
            "errorMessage": "No focused reminders or code quality findings matched",
        }
        return _aggregate_results([skipped], skipped["requestDigest"])
    markdown = format_review_summary_markdown(task_id, notification_card, code_quality_result, context)
    digest = markdown[:500]
    return _send_markdown(db, task_id, "变更审查结果", markdown, digest, dingtalk_notification_enabled)


def send_test_notification(target_url: str, webhook_name: str | None = None) -> dict:
    settings = get_settings()
    if not settings.dingtalk_enabled:
        return {
            "target": target_url,
            "status": "SKIPPED",
            "requestDigest": "DINGTALK_ENABLED=false",
            "responseBody": None,
            "errorMessage": "DingTalk notification is disabled",
        }
    label = webhook_name or "钉钉机器人"
    markdown = (
        f"大家好，我是{label}，很高兴认识大家。"
    )
    return _send_to_url(target_url, f"大家好，我是{label}", markdown, markdown[:500])


def test_saved_notification_webhook(db: Session, webhook_id: int) -> dict:
    record = get_notification_webhook(db, webhook_id)
    result = send_test_notification(record.webhook_url, record.name)
    record.last_test_status = result["status"]
    record.last_test_at = datetime.now()
    record.last_test_message = result.get("errorMessage") or result.get("requestDigest")
    record.updated_at = datetime.now()
    db.flush()
    return {
        "webhook": notification_webhook_to_dict(record),
        "test": result,
    }

def _send_markdown(
    db: Session,
    task_id: int,
    title: str,
    markdown: str,
    digest: str,
    dingtalk_notification_enabled: bool | None,
) -> dict:
    skipped = _resolve_skipped_result(db, digest, dingtalk_notification_enabled, task_id)
    if skipped is not None:
        return _aggregate_results([skipped], digest)

    webhooks = enabled_webhooks_for_task(db, task_id)
    if not webhooks:
        skipped = {
            "target": "DINGTALK_WEBHOOKS_EMPTY",
            "status": "SKIPPED",
            "requestDigest": digest,
            "responseBody": None,
            "errorMessage": "No enabled DingTalk webhook is configured for the project",
        }
        return _aggregate_results([skipped], digest)
    results = []
    for webhook in webhooks:
        results.append(_send_to_url(webhook.webhook_url, title, markdown, digest))
    return _aggregate_results(results, digest)


def _resolve_skipped_result(
    db: Session,
    digest: str | None,
    dingtalk_notification_enabled: bool | None,
    task_id: int | None = None,
) -> dict | None:
    settings = get_settings()
    if dingtalk_notification_enabled is False:
        return {
            "target": "DINGTALK_NOTIFICATION_ENABLED",
            "status": "SKIPPED",
            "requestDigest": digest or "DingTalk notification is disabled by global setting",
            "responseBody": None,
            "errorMessage": "DingTalk notification is disabled",
        }
    if not settings.dingtalk_enabled:
        return {
            "target": "DINGTALK_DISABLED",
            "status": "SKIPPED",
            "requestDigest": digest or "DINGTALK_ENABLED=false",
            "responseBody": None,
            "errorMessage": None,
        }

    if has_any_enabled_webhook_for_task(db, task_id):
        return None

    if task_id is not None:
        return {
            "target": "DINGTALK_WEBHOOKS_EMPTY",
            "status": "SKIPPED",
            "requestDigest": digest or "No enabled DingTalk webhook is configured for the project",
            "responseBody": None,
            "errorMessage": "DingTalk webhook is not configured for the project",
        }

    if settings.dingtalk_webhook_url.strip():
        return None

    return {
        "target": "DINGTALK_WEBHOOKS_EMPTY",
        "status": "SKIPPED",
        "requestDigest": digest or "No enabled DingTalk webhook is configured",
        "responseBody": None,
        "errorMessage": "DingTalk webhook is not configured",
    }


def _aggregate_results(results: list[dict], digest: str) -> dict:
    if not results:
        results = [
            {
                "target": "DINGTALK_WEBHOOKS_EMPTY",
                "status": "SKIPPED",
                "requestDigest": digest,
                "responseBody": None,
                "errorMessage": "DingTalk webhook is not configured",
            }
        ]
    statuses = {item["status"] for item in results}
    if statuses == {"SUCCESS"}:
        status = "SUCCESS"
        error_message = None
    elif statuses == {"SKIPPED"}:
        status = "SKIPPED"
        error_message = results[0].get("errorMessage")
    elif "SUCCESS" in statuses and "FAILED" in statuses:
        status = "FAILED"
        error_message = "Partial DingTalk webhook delivery failure"
    elif "FAILED" in statuses:
        status = "FAILED"
        error_message = results[0].get("errorMessage")
    else:
        status = "SKIPPED"
        error_message = results[0].get("errorMessage")
    return {
        "target": results[0].get("target"),
        "status": status,
        "requestDigest": digest,
        "responseBody": None,
        "errorMessage": error_message,
        "records": results,
    }


def _send_to_url(target_url: str, title: str, markdown: str, digest: str) -> dict:
    try:
        with httpx.Client(timeout=8) as client:
            response = client.post(
                target_url,
                json={"msgtype": "markdown", "markdown": {"title": title, "text": markdown}},
                headers={"Content-Type": "application/json; charset=utf-8"},
            )
        status = "SUCCESS" if 200 <= response.status_code < 300 else "FAILED"
        return {
            "target": target_url,
            "status": status,
            "requestDigest": digest,
            "responseBody": response.text,
            "errorMessage": None if status == "SUCCESS" else f"HTTP {response.status_code}",
        }
    except Exception as exception:
        return {
            "target": target_url,
            "status": "FAILED",
            "requestDigest": digest,
            "responseBody": None,
            "errorMessage": str(exception),
        }


def filter_risk_card(
    risk_card: dict,
    focus_change_types: list[str] | None,
    focus_rule_codes: list[str] | None = None,
) -> dict:
    rule_focus = {value.strip().upper() for value in focus_rule_codes or [] if value and value.strip()}
    if rule_focus:
        clone = dict(risk_card)
        clone["riskItems"] = [
            item for item in risk_card.get("riskItems", []) if str(item.get("ruleCode", "")).upper() in rule_focus
        ]
        return clone

    if not focus_change_types:
        return risk_card
    focus = {value.strip().upper() for value in focus_change_types if value and value.strip()}
    if not focus:
        return risk_card
    clone = dict(risk_card)
    clone["riskItems"] = [
        item for item in risk_card.get("riskItems", []) if str(item.get("category", "")).upper() in focus
    ]
    return clone


def format_review_summary_markdown(
    task_id: int,
    risk_card: dict | None,
    code_quality_result: dict | None,
    context: dict,
) -> str:
    review_key = (code_quality_result or {}).get("reviewKey")
    detail_url = _task_detail_url(task_id, review_key=review_key)
    result = (
        "### 变更审查结果\n\n"
        f"项目：{_project_text(context)}\n\n"
        f"分支：{_branch_text(context)}\n\n"
        f"AI 模型：{_ai_model_label(code_quality_result)}\n\n"
        f"{_event_label(context)} 作者：{_author_text(context)}\n\n"
    )
    result += (
        "#### 代码质量 Review（AI）\n\n"
        f"{_format_code_quality_summary(task_id, code_quality_result)}\n\n"
    )
    if detail_url:
        result += f"详情：{detail_url}"
    return result


def _format_reminders(risk_items: list[dict]) -> str:
    if not risk_items:
        return "- 本次没有命中需推送的重点提醒。"
    groups: dict[str, int] = {}
    for item in risk_items:
        groups[_group_label(str(item.get("category") or ""))] = groups.get(
            _group_label(str(item.get("category") or "")), 0
        ) + 1
    return "\n".join(f"- {label}：共 {count} 条提醒。" for label, count in groups.items())


def _format_code_quality_summary(task_id: int, result: dict | None) -> str:
    if not result:
        return "- 未执行代码质量 Review。"
    if result.get("status") != "SUCCESS":
        status = str(result.get("status") or "").upper()
        status_label = _review_status_label(status)
        if status == "PARTIAL":
            return _format_partial_review_summary(result, status_label)
        reason = _review_failure_reason(result)
        message = f"- 代码质量 Review {status_label}。"
        if reason:
            message += f"\n- 原因：{reason}"
        message += "\n- 请查看详情。"
        return message
    findings = result.get("findings") or []
    if not findings:
        return "- 未发现需要修复的问题。"
    indexed_findings = list(enumerate(findings))
    sections = []
    review_key = result.get("reviewKey")
    if (result.get("reviewSnapshot") or {}).get("severityPolicy"):
        groups = (("高风险", ("HIGH", "MAJOR")), ("中风险", ("MEDIUM", "MINOR")), ("低风险", ("LOW",)))
    else:
        groups = (("紧急需要修复", ("CRITICAL", "HIGH")), ("可能需要修复", ("MAJOR", "MEDIUM")))
    grouped_levels = {level for _, levels in groups for level in levels}
    for title, levels in groups:
        matching = [item for item in indexed_findings if _severity_in(item[1], *levels)]
        _append_finding_section(sections, task_id, review_key, title, matching)
    other = [item for item in indexed_findings if not _severity_in(item[1], *grouped_levels)]
    _append_finding_section(sections, task_id, review_key, "建议关注", other)
    return "\n\n".join(sections) if sections else "- 未发现需要修复的问题。"


def _format_partial_review_summary(result: dict, status_label: str) -> str:
    agent_summary = result.get("agentRunSummary") or {}
    coverage = agent_summary.get("coverage") if isinstance(agent_summary, dict) else None
    if not isinstance(coverage, dict):
        return f"- 代码质量 Review {status_label}，请查看详情。"

    reviewed_count = coverage.get("reviewedFileCount", 0)
    required_count = coverage.get("requiredFileCount", 0)
    missing_count = coverage.get("missingFileCount", 0)
    message = (
        f"- 代码质量 Review {status_label}，已审查 {reviewed_count}/{required_count} 个文件。"
    )

    missing_files = coverage.get("missingFiles")
    if isinstance(missing_files, list) and missing_files:
        paths = [
            str(item.get("filePath"))
            for item in missing_files[:3]
            if isinstance(item, dict) and item.get("filePath")
        ]
        if paths:
            remaining_count = max(missing_count - len(paths), 0)
            omitted_count = coverage.get("missingFilesOmittedCount", 0)
            remaining_count = max(remaining_count, omitted_count)
            path_summary = "、".join(paths)
            if remaining_count:
                path_summary += f" 等（另有 {remaining_count} 个）"
            message += f"\n- 未完成文件：{path_summary}。"
    elif missing_count:
        message += f"\n- 另有 {missing_count} 个文件未完成审查。"

    reasons = {
        str(item.get("reason") or "").upper()
        for item in missing_files or []
        if isinstance(item, dict) and item.get("reason")
    }
    if "AGENT_CUSTOM_RATE_LIMITED" in reasons:
        message += "\n- 原因：AI Provider 请求触发速率限制。"
    elif reasons:
        message += "\n- 原因：部分审查组未能完成。"
    message += "\n- 请查看详情。"
    return message


def _append_finding_section(
    sections: list[str],
    task_id: int,
    review_key: str | None,
    title: str,
    findings: list[tuple[int, dict]],
) -> None:
    if not findings:
        return
    items = "\n".join(
        f"- {_finding_link(task_id, review_key, index, _concise_finding_title(finding.get('title')))}"
        for index, finding in findings[:5]
    )
    sections.append(f"**{title}：{len(findings)} 个**\n{items}")


def _task_detail_url(
    task_id: int | None,
    anchor: str | None = None,
    review_key: str | None = None,
) -> str:
    if not task_id:
        return ""
    base_url = get_settings().platform_base_url.rstrip("/")
    url = f"{base_url}/tasks/{task_id}"
    if review_key:
        url += f"?reviewKey={quote(str(review_key), safe='')}"
    return f"{url}#{anchor}" if anchor else url


def _finding_link(task_id: int, review_key: str | None, index: int, text: str) -> str:
    return _markdown_link(text, _task_detail_url(task_id, f"fix-preview-{index}", review_key))


def _markdown_link(text: str, url: str) -> str:
    if not url:
        return text
    return f"[{_escape_markdown_link_text(text)}]({url})"


def _escape_markdown_link_text(text: str) -> str:
    return str(text).replace("[", "\\[").replace("]", "\\]")


def _group_label(category: str) -> str:
    if category.startswith("DB") or category in {"ORM_MAPPING", "ENTITY_MODEL", "DATA_MIGRATION"}:
        return "DB 变更提醒"
    if category.startswith("MQ"):
        return "MQ 变更提醒"
    if category.startswith("CACHE"):
        return "Redis/缓存提醒"
    if category == "CONFIG":
        return "配置提醒"
    return "其他提醒"


def _has_risk_items(risk_card: dict | None) -> bool:
    return bool(risk_card and risk_card.get("riskItems"))


def _has_code_quality_notification(result: dict | None) -> bool:
    if not result:
        return False
    if result.get("status") != "SUCCESS":
        return True
    return bool(result.get("findings"))


def _should_skip_review_summary(
    risk_card: dict | None,
    code_quality_result: dict | None,
    context: dict,
) -> bool:
    has_reminders = _has_risk_items(risk_card)
    event_label = _event_label(context)
    if event_label == "MR":
        return False
    if event_label == "Push":
        return code_quality_result is None
    return not has_reminders and not _has_code_quality_notification(code_quality_result)


def _severity_in(finding: dict, *severities: str) -> bool:
    return str(finding.get("severity") or "").upper() in set(severities)


def _review_status_label(status: str) -> str:
    return {
        "PARTIAL": "部分完成",
        "FAILED": "执行失败",
        "SKIPPED": "已跳过或已中断",
        "RUNNING": "仍在执行中",
        "QUEUED": "仍在排队中",
    }.get(status, f"状态为 {status or '-'}")


def _review_failure_reason(result: dict) -> str:
    reason = result.get("errorMessage") or result.get("summary")
    if not reason:
        return ""
    value = " ".join(str(reason).split())
    if len(value) > 300:
        value = value[:297] + "..."
    return value


def _concise_finding_title(title: str | None) -> str:
    value = " ".join(str(title or "-").split())
    if len(value) > 48:
        value = value[:45] + "..."
    return value if value.endswith("。") else value + "。"


def _author_text(context: dict) -> str:
    name = context.get("authorName")
    username = context.get("authorUsername")
    if name and username:
        return f"{name}(@{username})"
    if name:
        return name
    if username:
        return f"@{username}"
    return "-"


def _project_text(context: dict) -> str:
    return str(context.get("projectName") or "-")


def _provider_label(provider: str | None) -> str:
    value = str(provider or "").strip().upper()
    labels = {
        "DEEPSEEK": "DeepSeek",
        "OPENAI": "OpenAI",
        "ANTHROPIC": "Anthropic",
        "CUSTOM": "Custom",
        "CODEX_CLI": "Codex CLI",
        "OPENAI_API": "OpenAI API",
        "ANTHROPIC_API": "Anthropic",
    }
    return labels.get(value, value or "-")


def _ai_model_label(result: dict | None) -> str:
    value = result or {}
    provider = _provider_label(value.get("provider"))
    model = str(value.get("model") or "").strip()
    if model and provider != "-":
        return f"{provider} / {model}"
    return model or provider


def _event_label(context: dict) -> str:
    trigger_type = str(context.get("triggerType") or "").upper()
    if trigger_type == "GITLAB_MR_WEBHOOK":
        return "MR"
    if trigger_type == "GITLAB_PUSH_WEBHOOK":
        return "Push"
    if trigger_type == "MANUAL":
        return "Manual"
    title = str(context.get("title") or "").upper()
    if "GITLAB_MR_WEBHOOK" in title:
        return "MR"
    if "GITLAB_PUSH_WEBHOOK" in title:
        return "Push"
    if "MANUAL" in title:
        return "Manual"
    return "Manual"


def _branch_text(context: dict) -> str:
    source = context.get("sourceBranch")
    target = context.get("targetBranch")
    if _event_label(context) == "Push":
        return str(source or "-")
    if source or target:
        return f"{source or '-'} -> {target or '-'}"
    return "-"
