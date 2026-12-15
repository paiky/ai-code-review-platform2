"""Replay frozen anchor candidates with scripted transports through both grouped review protocols."""

import json
from pathlib import Path
from tempfile import TemporaryDirectory
from threading import Event

from app.agent_review.schemas import ContextReviewSettings
from app.agent_review_spike.anchor_relocation import RELOCATION_PROMPT
from app.agent_review_spike.chat_completions_runner import OpenAIChatCompletionsAgentRunner
from app.agent_review_spike.diff import with_diff_section_header
from app.agent_review_spike.fact_check import FACT_CHECK_PROMPT
from app.agent_review_spike.finding_anchor import attach_finding_anchors
from app.agent_review_spike.grouped import run_grouped_review
from app.agent_review_spike.responses_runner import OpenAIResponsesAgentRunner, ResponsesRunnerConfig
from app.agent_review_spike.synthetic_chat_completions_validation import _call, _response as chat_response
from app.agent_review_spike.synthetic_grouped_validation import GroupedSyntheticTransport
from app.agent_review_spike.synthetic_responses_validation import _response as responses_response


PATH = "queries/orders.sql"
OLD_PATH = "queries/old_orders.sql"


def fixture(mode: str) -> tuple[dict, dict, dict]:
    lines = ["-- page query", "SELECT o.id", "FROM orders o", "LIMIT #{limit}"]
    old = ["-- old page", "SELECT old.id", "FROM orders old"]
    side = "OLD" if mode == "old" else "NEW"
    original = "SELECT id"
    if mode == "direct":
        original = lines[1]
    if mode in ("ambiguous", "specific"):
        lines += ["-- archive query", "SELECT o.id", "FROM archived o"]
        original = lines[1]
    if mode == "offset":
        original = "LIMIT #{limit} OFFSET #{offset}"
    patch = f"@@ -1,{len(old)} +1,{len(lines)} @@\n" + "\n".join(
        ["-" + line for line in old] + ["+" + line for line in lines]
    )
    case = {"id": "relocation", "changedFiles": [PATH], "diff": with_diff_section_header(PATH, patch, old_path=OLD_PATH),
            "anchorRelocationEnabled": True, "baselineContext": ""}
    if mode == "missing":
        case["diff"] = ""
        case["anchorSnapshot"] = {"baseSha": "1" * 40, "headSha": "2" * 40}
    finding = {**GroupedSyntheticTransport._finding(PATH), "title": "Projection only returns id",
               "body": "The caller needs the total column, but the SELECT projection only returns id.",
               "anchorQuote": {"text": original, "side": side}}
    if mode == "offset":
        finding.update(title="Page query misses offset", body="The page query repeats the first page: offset is missing.")
    if mode == "specific":
        finding["body"] += ' The affected statement contains "FROM orders o".'
    source = old if side == "OLD" else lines
    i = 3 if mode == "offset" else 1
    proposal = {"path": OLD_PATH if side == "OLD" else PATH, "side": side, "text": source[i],
                "before": source[i - 1], "after": source[i + 1] if i + 1 < len(source) else ""}
    if mode == "wrong":
        proposal.update(text=lines[2], before=lines[1], after=lines[3])
    if mode == "wrong_side":
        proposal["side"] = "OLD"
    if mode == "wrong_path":
        proposal["path"] = OLD_PATH
    return case, finding, proposal


class FixtureTransport:
    def __init__(self, finding: dict, proposal: dict):
        self.finding = finding
        self.proposal = proposal
        self.relocations = 0

    def create(self, payload: dict, timeout: float) -> dict:
        responses = "instructions" in payload
        system = payload["instructions"] if responses else payload["messages"][0]["content"]
        if system in (FACT_CHECK_PROMPT, RELOCATION_PROMPT):
            if system == RELOCATION_PROMPT:
                self.relocations += 1
                assert "tools" not in payload and 0 < timeout <= 30
                result = self.proposal
            else:
                result = [{"findingId": 1, "verdict": "KEEP", "reason": "Synthetic finding."}]
            text = json.dumps(result)
            if responses:
                return responses_response(1, [{"type": "message", "content": [{"type": "output_text", "text": text}]}])
            return {"choices": [{"finish_reason": "stop", "message": {"content": text}}], "usage": {"total_tokens": 15}}
        args = {"summary": "Synthetic review", "overallLevel": "HIGH", "findings": [self.finding]}
        if responses:
            return responses_response(1, [{"type": "function_call", "name": "submit_review",
                                         "call_id": "c1", "arguments": json.dumps(args)}])
        return chat_response(1, [_call("c1", "submit_review", args)])


def main() -> None:
    for protocol in ("chat", "responses"):
        for mode in ("alias", "old", "offset", "specific", "direct", "ambiguous", "wrong", "wrong_side",
                     "wrong_path", "missing", "disabled"):
            case, finding, proposal = fixture(mode)
            case["anchorRelocationEnabled"] = mode != "disabled"
            transport = FixtureTransport(finding, proposal)
            runner = (OpenAIResponsesAgentRunner(transport, ResponsesRunnerConfig(model="offline"))
                      if protocol == "responses" else OpenAIChatCompletionsAgentRunner(transport))
            with TemporaryDirectory() as directory:
                result = run_grouped_review(runner, case, Path(directory), ContextReviewSettings(maxPasses=1),
                                            unified=True, progress=lambda _: None, cancel_event=Event())
            assert result["status"] == "SUCCESS"
            assert transport.relocations == int(mode not in ("direct", "missing", "disabled"))
            findings = attach_finding_anchors(result["card"]["findings"], result["anchorResults"],
                                              result["groupCoverage"], case["diff"],
                                              relocation_enabled=case["anchorRelocationEnabled"])
            anchor = findings[0]["anchor"]
            if mode in ("alias", "old", "offset", "specific"):
                assert anchor["method"] == "MODEL_RELOCATED" and "relocationProof" not in anchor
                assert anchor["location"] == {"filePath": proposal["path"], "side": proposal["side"],
                                              "startLine": 4 if mode == "offset" else 2,
                                              "endLine": 4 if mode == "offset" else 2}
                # The same section supplied only by fixed-commit recovery cannot establish a relocated anchor.
                recovered = attach_finding_anchors(result["card"]["findings"], result["anchorResults"],
                                                   result["groupCoverage"], case["diff"], relocation_enabled=True,
                                                   original_diff_paths=set())
                assert "anchor" not in recovered[0]
            else:
                assert "method" not in anchor
                assert anchor["status"] == {"ambiguous": "AMBIGUOUS", "direct": "MATCHED",
                                            "missing": "UNAVAILABLE"}.get(mode, "UNMATCHED")
            print(protocol, mode, anchor["status"], transport.relocations)


if __name__ == "__main__":
    main()
