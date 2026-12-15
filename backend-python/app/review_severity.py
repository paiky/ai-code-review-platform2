from typing import Annotated

from pydantic import BaseModel, ConfigDict, Field, StringConstraints


RuleText = Annotated[str, StringConstraints(strict=True, strip_whitespace=True, min_length=1, max_length=2000)]


class SeverityRules(BaseModel):
    model_config = ConfigDict(extra="forbid")
    MAJOR: RuleText
    MINOR: RuleText
    LOW: RuleText


class SeverityPolicy(BaseModel):
    model_config = ConfigDict(extra="forbid")
    version: int = Field(strict=True, ge=1)
    rules: SeverityRules


FINDING_SEVERITY_INSTRUCTIONS = """按本次变更造成的实际影响评定 Finding 严重度，并说明触发条件和受影响范围。
- CRITICAL（紧急）：有直接证据显示关键路径会出现严重后果，例如系统性不可用、敏感数据泄露、不可恢复的数据丢失或核心业务大范围中断。
- MAJOR（高风险）：有证据表明实际可达的路径会出现明确的业务、正确性、数据一致性或稳定性问题，例如关键流程在可重现条件下失败。
- MINOR（中风险）：影响局部或触发条件受限，但有可执行的修复，例如非关键分支的错误处理、局部退化或有实际影响的边界缺陷。
风险等级描述影响，confidence 描述证据强度。上下文不足时说明仍需确认的证据，不能仅凭假设给出高风险或紧急。"""

HIGH_RISK_EVIDENCE_INSTRUCTIONS = """Profile 和文件规则提供业务检查重点；本次审查的工具范围和结果格式遵循平台协议。
准备报告 MAJOR / CRITICAL 时，先明确哪项前提一旦不成立就会推翻判断。在 evidence 中引用可见代码，串起本次变更、实际可达的触发条件和具体后果。
例如怀疑类型、配置键或字段用错时，核对生产或写入端与查询或消费端使用的定义和实际值，给出会失败的输入或状态。名称或编号有差异只是检索线索。
遇到与假设相反的证据时，先核对它是否推翻结论。已推翻的候选不提交。决定性前提仍未知时，在确需人工确认的项中填写 missingContext、PARTIAL/INSUFFICIENT 和 LOW/MEDIUM confidence，不能据此提交高风险或紧急。"""


DEFAULT_SEVERITY_RULES = {
    "MAJOR": "实际可达的路径可能造成安全边界失守、有效数据或已提交状态丢失、系统不可用、关键业务动作失败。指出受影响的资产、数据或动作，说明触发条件和后果。单个客户、单次请求或低频并发也可以达到高档。",
    "MINOR": "已确认功能、兼容性、性能或维护问题，已知后果限于部分输入、局部状态、性能退化或验证能力下降。有更严重后果的疑点时，写明尚缺的证据。",
    "LOW": "变更违反明确的工程约束，或存在有具体修复价值的轻微缺陷，目前只能确认有限的工程影响。",
}


def severity_instructions(policy: dict) -> str:
    rules = policy["rules"]
    return "\n".join((
        "按本次变更的实际后果评级。severity 表示影响，confidence 表示证据强度。",
        *(f"- {key}（{label}）：{rules[key]}" for key, label in (
            ("MAJOR", "高风险"), ("MINOR", "中风险"), ("LOW", "低风险"),
        )),
    ))


def apply_severity_policy(instructions: str, policy: dict | None) -> str:
    if not policy:
        return instructions
    before_rules, _, after_rules = instructions.partition(FINDING_SEVERITY_INSTRUCTIONS)
    before_rules = before_rules.replace("LOW|MEDIUM|HIGH|CRITICAL", "LOW|MEDIUM|HIGH").replace(
        "MINOR|MAJOR|CRITICAL", "LOW|MINOR|MAJOR"
    ).replace(
        "上下文不足时不要武断输出高风险或紧急；除非属于明确的安全、数据一致性或线上正确性硬风险，否则应把 severity 控制为 MINOR，并在 body 中说明“需要确认”。",
        "决定性前提未知时不得报告高风险，在 body 中说明需要核实的事实。",
    )
    evidence = after_rules.replace("MAJOR / CRITICAL", "MAJOR").replace("高风险或紧急", "高风险")
    return before_rules + severity_instructions(policy) + evidence


def overall_level_from_findings(findings: list[dict]) -> str:
    severities = {finding.get("severity") for finding in findings}
    if "CRITICAL" in severities:
        return "CRITICAL"
    if "MAJOR" in severities:
        return "HIGH"
    if "MINOR" in severities:
        return "MEDIUM"
    return "LOW"
