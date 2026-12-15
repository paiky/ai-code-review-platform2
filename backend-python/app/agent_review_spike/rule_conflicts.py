"""Optional primary-review decisions attached to a successful grouped submission."""

import hashlib
from typing import Annotated, Any, Literal

from pydantic import BaseModel, ConfigDict, Field, TypeAdapter, ValidationError

from app.agent_review_spike.schema import ReviewSchemaError, finding_identity, validate_review_card
from app.review_rules.catalog import built_in_catalog


class RuleConflict(BaseModel):
    model_config = ConfigDict(extra="forbid", strict=True, str_strip_whitespace=True)

    filePath: str = Field(min_length=1, max_length=512)
    subject: str = Field(min_length=1, max_length=80)
    profileRequirement: str = Field(min_length=1, max_length=160)
    checklistRequirement: str = Field(min_length=1, max_length=160)
    reason: str = Field(min_length=1, max_length=200)
    decision: Literal["REPORT", "SKIP"]
    findingIndex: int | None = Field(default=None, ge=0, lt=50)


class GroupRuleConflict(RuleConflict):
    groupId: int = Field(ge=1)
    passNo: int = Field(ge=1, le=3)
    ruleKey: str = Field(min_length=1, max_length=64)


MAX_RUN_CONFLICTS = 24
_PASS_RECORDS = TypeAdapter(Annotated[list[RuleConflict], Field(max_length=4)])
_RUN_RECORDS = TypeAdapter(Annotated[list[GroupRuleConflict], Field(max_length=MAX_RUN_CONFLICTS)])


def conflict_schema() -> dict[str, Any]:
    return {
        "type": "array", "maxItems": 4, "items": RuleConflict.model_json_schema(),
        "description": "逐项核对已报告和略过的事项。项目 Profile 收紧清单的宽免而报告，或放宽门槛而略过，均应记录。"
                       "profileRequirement、checklistRequirement 分别逐字摘录对应原文中的具体约定，保留原语言。"
                       "subject 用稳定的事项名称，reason 用中文说明实际影响。REPORT 关联本遍 Finding 的零基索引。"
                       "要求互补、仅涉及平台约束或缺少适用的项目约定时省略。",
    }


def frozen_profile_text(case: dict) -> str:
    """The dispatched base instructions start with the profiled bytes, followed by project policy."""
    meta = case.get("profileInput") or {}
    length = meta.get("bytes")
    if type(length) is not int or length <= 0:
        return ""
    prefix = case.get("groupBaseInstructions", "").encode("utf-8")[:length]
    if len(prefix) != length or hashlib.sha256(prefix).hexdigest() != meta.get("sha256"):
        return ""
    return prefix.decode("utf-8")


def _verified_checklist_item(record: RuleConflict, profile: str, rule_key: str) -> str:
    if record.profileRequirement not in profile:
        return ""
    document = built_in_catalog().documents.get(f"{rule_key}.md", "")
    # A full checklist item stays stable when a later pass quotes a shorter part of it.
    matches = [line for line in document.splitlines() if record.checklistRequirement in line]
    if len(matches) == 1:
        return matches[0]
    return record.checklistRequirement if record.checklistRequirement in document else ""


def _check_link(record: RuleConflict, findings: list[dict]) -> None:
    idx = record.findingIndex
    if idx is not None and (record.decision != "REPORT" or idx >= len(findings)
                            or findings[idx]["filePath"] != record.filePath):
        raise ReviewSchemaError("ruleConflicts.findingIndex must reference a REPORT finding in the same file")


def submission_conflicts(value: Any, rule_keys: dict, originals: list, findings: list[dict], three_tier: bool,
                         *, profile: str) -> list:
    try:
        records = _PASS_RECORDS.validate_python(value)
    except ValidationError as exc:
        raise ReviewSchemaError("Invalid ruleConflicts fields or length") from exc
    output = []
    for record in records:
        if record.filePath not in rule_keys:
            raise ReviewSchemaError("ruleConflicts.filePath requires an injected checklist for this group")
        if not _verified_checklist_item(record, profile, rule_keys[record.filePath]):
            continue
        if record.findingIndex is not None and len(originals) != len(findings):
            if record.findingIndex >= len(originals):
                raise ReviewSchemaError("Invalid ruleConflicts.findingIndex")
            raw = {k: v for k, v in originals[record.findingIndex].items() if k not in {"anchorQuote", "candidateId"}}
            single = validate_review_card({"summary": "link", "overallLevel": "LOW", "findings": [raw]},
                                          [record.filePath], three_tier=three_tier)["findings"][0]
            record.findingIndex = next(i for i, f in enumerate(findings) if finding_identity(f) == finding_identity(single))
        _check_link(record, findings)
        output.append({**record.model_dump(exclude_none=True), "ruleKey": rule_keys[record.filePath]})
    return output


def _same_rule_matter(existing: dict, record: GroupRuleConflict) -> bool:
    first = existing["profileRequirement"]
    second = record.profileRequirement
    subject = " ".join(record.subject.casefold().split())
    prior = " ".join(existing["subject"].casefold().split())
    if subject == prior or record.findingIndex is not None:
        return first in second or second in first
    # A pass may qualify the same topic with the name of its context. Require
    # identical Profile evidence as well as the already matched checklist item.
    shorter, longer = sorted((prior, subject), key=len)
    return (record.passNo not in existing["passNos"] and first == second
            and longer.endswith(("的" + shorter, "：" + shorter, ": " + shorter)))


def validated_conflicts(value: Any, case: dict, coverage: list, findings: list, run_id: int) -> list[dict]:
    try:
        records = _RUN_RECORDS.validate_python(value)
    except ValidationError as exc:
        raise ValueError("Invalid grouped ruleConflicts fields or length") from exc
    groups = {g["groupId"]: set(g["paths"]) for g in coverage if g["status"] == "SUCCESS"}
    rules = case.get("ruleConflictRules") or {}
    profile = frozen_profile_text(case) if case.get("groupRuleCatalogVersion") == built_in_catalog().version else ""
    by_item: dict[tuple, list[dict]] = {}
    merged = []
    counts = {}
    for record in records:
        pass_key = (record.groupId, record.passNo)
        counts[pass_key] = counts.get(pass_key, 0) + 1
        if counts[pass_key] > 4:
            raise ValueError("ruleConflicts exceeds the limit for one pass")
        if (record.filePath not in groups.get(record.groupId, ()) or rules.get(record.filePath) != record.ruleKey
                or record.passNo > case["groupedReview"]["maxPasses"]):
            raise ValueError("ruleConflicts source does not match the dispatched group, checklist or pass")
        _check_link(record, findings)
        checklist_line = _verified_checklist_item(record, profile, record.ruleKey)
        if not checklist_line:
            continue
        key = (record.groupId, record.filePath, record.ruleKey, checklist_line, record.decision, record.findingIndex)
        bucket = by_item.setdefault(key, [])
        matches = [item for item in bucket if _same_rule_matter(item, record)]
        if len(matches) == 1:
            if record.passNo not in matches[0]["passNos"]:
                matches[0]["passNos"].append(record.passNo)
            continue
        note = {**record.model_dump(exclude={"passNo"}, exclude_none=True),
                "source": "PRIMARY_REVIEW_MODEL", "runId": run_id,
                "profileCode": case["profileInput"]["code"], "passNos": [record.passNo]}
        bucket.append(note)
        merged.append(note)
    return merged
