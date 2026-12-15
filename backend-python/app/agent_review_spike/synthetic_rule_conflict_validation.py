"""Replay scripted rule decisions through both HTTP runners without a provider."""

import ast
import json
from pathlib import Path
from tempfile import TemporaryDirectory
from threading import Event
from time import perf_counter

from app.agent_review.schemas import ContextReviewSettings
from app.agent_review_spike.chat_completions_runner import OpenAIChatCompletionsAgentRunner
from app.agent_review_spike.diff import with_diff_section_header
from app.agent_review_spike.fact_check import FACT_CHECK_PROMPT
from app.agent_review_spike.grouped import run_grouped_review
from app.agent_review_spike.responses_runner import OpenAIResponsesAgentRunner, ResponsesRunnerConfig
from app.agent_review_spike.review_context import estimate_context_tokens
from app.agent_review_spike.rule_conflicts import validated_conflicts
from app.agent_review_spike.synthetic_chat_completions_validation import _call, _response as chat_response
from app.agent_review_spike.synthetic_responses_validation import _response as responses_response
from app.review_prompt_metadata import review_profile_input
from app.review_rules.catalog import built_in_catalog
from app.review_rules.input import file_rule_keys

PROFILE = "嵌套条件按金额行为审查。VIP 免运费，普通用户应收 8 元。仅有写法差异时略过。运费标签必须取国际化资源，单语言硬编码也要报告。"
SOURCES = {
    "skip.ts": "export const fee = (vip, sale) => vip ? 0 : sale ? 8 : 8;",
    "report.ts": "export const shippingLabel = '运费';",
    "other.ts": "export const valid = (value?: {id: number}) => value.id > 0;",
    "clean.ts": "export const add = (a, b) => a + b;",
}


def fixture_case(paths: list[str], tree: Path) -> dict:
    patches = []
    for path in paths:
        (tree / path).write_text(SOURCES[path] + "\n", encoding="utf-8")
        patches.append(with_diff_section_header(path, "@@ -0,0 +1 @@\n+" + SOURCES[path], added=True))
    diff = "\n".join(patches)
    return {"id": "rule-decisions", "changedFiles": paths, "diff": diff, "groupBaseInstructions": PROFILE,
            "groupRuleCatalogVersion": built_in_catalog().version, "groupedReview": {"maxPasses": 2},
            "profileInput": review_profile_input("web-fees", PROFILE).model_dump(),
            "ruleConflictRules": file_rule_keys(paths, diff)}


class DecisionTransport:
    def __init__(self, *, contradicted: bool = False):
        self.contradicted = contradicted
        self.calls = []
        self.note_tokens = []

    def create(self, payload: dict, timeout: float) -> dict:
        responses = "instructions" in payload
        system = payload["instructions"] if responses else payload["messages"][0]["content"]
        history = payload["input"] if responses else payload["messages"][1:]
        if system.startswith("Partition the supplied changed files") or system == FACT_CHECK_PROMPT:
            data = json.loads(history if responses else history[0]["content"])
            if system == FACT_CHECK_PROMPT:
                self.calls.append("fact")
                verdict = "CONTRADICTED" if self.contradicted else "KEEP"
                output = [{"findingId": f["findingId"], "verdict": verdict, "reason": "Scripted verdict.",
                           "evidence": {"filePath": f["filePath"], "side": "NEW", "startLine": 1, "endLine": 1}}
                          for f in data["findings"]]
            else:
                self.calls.append("group")
                output = [{"files": [item["index"]]} for item in data]
            content = json.dumps(output)
            if responses:
                return responses_response(1, [{"type": "message", "content": [{"type": "output_text", "text": content}]}])
            return {"choices": [{"message": {"content": content}}], "usage": {}}
        schema = next(tool.get("function", tool)["parameters"] for tool in payload["tools"]
                      if tool.get("function", tool)["name"] == "submit_review")
        assert "ruleConflicts" in schema["properties"] and f"【项目 Profile 原文】\n{PROFILE}\n【项目 Profile 原文结束】" in system
        assert "Nested ternary" in system
        prompt = history[0]["content"]
        if isinstance(prompt, list):
            prompt = prompt[0]["text"]
        path, = ast.literal_eval(prompt.split("Changed files: ", 1)[1].splitlines()[0])
        if len(history) == 1:
            tool, args = "read_file_range", {"path": path, "startLine": 1, "endLine": 1}
        else:
            tool = "submit_review"
            report = path == "report.ts"
            findings = []
            if report or path == "other.ts":
                findings.append({"filePath": path, "severity": "MAJOR", "category": "CORRECTNESS",
                                 "startLine": 1, "endLine": 1, "title": "运费标签无法切换语言" if report else "缺省参数导致空引用",
                                 "body": "核对变更行和项目约定", "suggestion": "修正条件", "confidence": "HIGH",
                                 "contextStatus": "SUFFICIENT", "contextSummary": "固定样本",
                                 "evidence": [f"{path}:1"], "missingContext": []})
            args = {"summary": "隔离样本", "overallLevel": "HIGH" if findings else "LOW", "findings": findings}
            if path in {"skip.ts", "report.ts"}:
                args["ruleConflicts"] = [{"filePath": path, "subject": "运费标签国际化" if report else "嵌套运费条件",
                                         "profileRequirement": "运费标签必须取国际化资源" if report else "仅有写法差异时略过",
                                         "checklistRequirement": "simple UI text may be relaxed" if report else "Nested ternary expressions are not allowed",
                                         "reason": "当前标签固定为中文，切换语言仍显示中文" if report else "所有分支金额符合约定",
                                         "decision": "REPORT" if report else "SKIP",
                                         **({"findingIndex": 0} if report else {})}]
                if "Findings already reported" in prompt:
                    args["ruleConflicts"][0]["reason"] = "后续遍次再次核对，同一裁决"
                if not report:
                    # The other two notes quote a platform instruction or the wrong checklist.
                    note = args["ruleConflicts"][0]
                    args["ruleConflicts"].extend([{**note, "profileRequirement": "不要报告风格"},
                                                  {**note, "checklistRequirement": "不存在的文件清单条款"}])
                self.note_tokens.append(estimate_context_tokens(args) - estimate_context_tokens(
                    {k: v for k, v in args.items() if k != "ruleConflicts"}))
        self.calls.append(tool)
        turn = len(self.calls)
        call_id = f"call-{turn}"
        if responses:
            return responses_response(turn, [{"type": "function_call", "name": tool, "call_id": call_id,
                                             "id": call_id, "arguments": json.dumps(args)}])
        return chat_response(turn, [_call(call_id, tool, args)])


def replay(protocol: str, paths: list[str], tree: Path) -> None:
    case = fixture_case(paths, tree)
    transport = DecisionTransport()
    runner = (OpenAIResponsesAgentRunner(transport, ResponsesRunnerConfig(model="offline")) if protocol == "responses"
              else OpenAIChatCompletionsAgentRunner(transport))
    start = perf_counter()
    result = run_grouped_review(runner, case, tree, ContextReviewSettings(concurrency=1, maxPasses=2),
                                unified=True, cancel_event=Event(), progress=lambda _: None)
    assert result["status"] == "SUCCESS", (result, transport.calls)
    findings = result["card"]["findings"]
    submitted = result.get("ruleConflicts", [])
    assert len(submitted) == int("skip.ts" in paths) + 2 * int("report.ts" in paths)
    # An older Worker can still send a paraphrase to the current completion endpoint.
    legacy = [{**submitted[0], "profileRequirement": "不要报告风格"}] if submitted else []
    notes = validated_conflicts(submitted + legacy, case, result["groupCoverage"], findings, 1)
    assert len(findings) == len(set(paths) & {"report.ts", "other.ts"})
    assert {note["filePath"] for note in notes} == set(paths) & {"skip.ts", "report.ts"}
    assert len(notes) == len(set(paths) & {"skip.ts", "report.ts"})
    for note in notes:
        if note["decision"] == "REPORT":
            assert findings[note["findingIndex"]]["filePath"] == "report.ts" and note["passNos"] == [1, 2]
        else:
            assert note["filePath"] == "skip.ts" and "findingIndex" not in note
            first = next(item for item in submitted if item["decision"] == "SKIP")
            later = {**first, "passNo": 2, "subject": "运费计算中的" + first["subject"],
                     "checklistRequirement": "Nested ternary expressions", "reason": "重新核对后金额符合约定"}
            merged = validated_conflicts([first, later], case, result["groupCoverage"], findings, 1)
            assert len(merged) == 1 and merged[0]["passNos"] == [1, 2]
    assert len(transport.calls) == (len(paths) > 1) + 2 * len(paths) + 3 * len(findings)
    print(protocol, paths, "calls", len(transport.calls), "extra output tokens per note", transport.note_tokens,
          "offline ms", round((perf_counter() - start) * 1000))


if __name__ == "__main__":
    with TemporaryDirectory() as directory:
        for protocol in ("chat", "responses"):
            for paths in (["skip.ts"], ["report.ts"], ["other.ts"], list(SOURCES)):
                replay(protocol, paths, Path(directory))
