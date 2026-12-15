"""Replay a long HTTP read and an unguarded scheduled caller through both grouped review runners."""

import json
from pathlib import Path
from tempfile import TemporaryDirectory
from threading import Event

from app.agent_review.schemas import ContextReviewSettings
from app.agent_review_spike.chat_completions_runner import OpenAIChatCompletionsAgentRunner
from app.agent_review_spike.context_summary import SUMMARY_PROMPT
from app.agent_review_spike.diff import with_diff_section_header
from app.agent_review_spike.fact_check import FACT_CHECK_PROMPT
from app.agent_review_spike.grouped import run_grouped_review
from app.agent_review_spike.responses_runner import OpenAIResponsesAgentRunner, ResponsesRunnerConfig
from app.agent_review_spike.synthetic_chat_completions_validation import _call, _response as chat_response
from app.agent_review_spike.synthetic_responses_validation import _response as responses_response


VALUE = "export const title = value => value.label;"
GUARD = "export const http = value => value == null ? '' : title(value);"
JOB = "export const runJob = () => title(null);"


def fixture(tree: Path, *, short: bool = False) -> dict:
    (tree / "package.json").write_text('{"type":"module"}', encoding="utf-8")
    (tree / "value.js").write_text(VALUE, encoding="utf-8")
    dependency = "import { title } from './value.js';\n"
    (tree / "jobs.js").write_text(dependency + JOB, encoding="utf-8")
    padding = ("// " + "x1" * 900 + "\n") * (1 if short else 100)
    (tree / "http.js").write_text(dependency + padding + GUARD, encoding="utf-8")
    patch = "@@ -1 +1 @@\n-export const title = value => value?.label;\n+" + VALUE
    return {"id": "scheduled-null", "changedFiles": ["value.js"],
            "diff": with_diff_section_header("value.js", patch), "baselineContext": ""}


class FixtureTransport:
    def __init__(self, mode: str, cancel: Event) -> None:
        self.mode = mode
        self.cancel = cancel
        self.paths = []
        self.summary_calls = 0

    def create(self, payload: dict, timeout: float) -> dict:
        responses = "instructions" in payload
        system = payload["instructions"] if responses else payload["messages"][0]["content"]
        if system in (SUMMARY_PROMPT, FACT_CHECK_PROMPT):
            material = json.loads(payload["input"] if responses else payload["messages"][1]["content"])
            if system == SUMMARY_PROMPT:
                self.summary_calls += 1
                assert 0 < timeout <= 90 and "tools" not in payload
                assert len(material) == 1 and material[0]["path"] == "http.js" and GUARD in material[0]["excerpt"]
                if self.mode == "failure":
                    raise OSError("synthetic transport failure")
                if self.mode == "cancel":
                    self.cancel.set()
                rows = [{"id": 1, "confirmed": "HTTP guards null", "ruledOut": "HTTP null dereference",
                         "pending": "Check the separate scheduled caller in jobs.js"}]
                if self.mode == "invalid":
                    rows[0]["id"] = 2
            else:
                rows = [{"findingId": f["findingId"], "verdict": "KEEP", "reason": "Job calls title(null)."}
                        for f in material["findings"]]
            content = json.dumps(rows)
            if responses:
                return responses_response(1, [{"type": "message", "content": [{"type": "output_text", "text": content}]}])
            return {"choices": [{"finish_reason": "stop", "message": {"content": content}}],
                    "usage": {"prompt_tokens": 10, "completion_tokens": 5, "total_tokens": 15}}

        history = payload["input"] if responses else payload["messages"]
        prompt = json.dumps(history, ensure_ascii=False)
        if "jobs.js" in self.paths:
            assert JOB in prompt
            finding = {"filePath": "value.js", "severity": "MAJOR", "category": "CORRECTNESS",
                       "startLine": 1, "endLine": 1, "title": "Scheduled input can be null",
                       "body": "The scheduled caller passes null to title.", "suggestion": "Handle null.",
                       "confidence": "HIGH", "contextStatus": "SUFFICIENT", "contextSummary": "Job caller checked",
                       "evidence": ["jobs.js:2", "value.js:1"], "missingContext": [],
                       "anchorQuote": {"text": VALUE, "side": "NEW"}}
            name, args = "submit_review", {"summary": "Scheduled caller", "overallLevel": "HIGH", "findings": [finding]}
        else:
            path, start = "http.js", 1
            if self.paths:
                remembered = "HTTP guards null" in prompt or GUARD in prompt
                path, start = ("jobs.js", 1) if remembered else ("http.js", 102)
            self.paths.append(path)
            name, args = "read_file_range", {"path": path, "startLine": start, "endLine": 102}
        turn = len(self.paths) + int(name == "submit_review")
        call_id = f"call_{turn}"
        if responses:
            return responses_response(turn, [{"type": "function_call", "name": name, "call_id": call_id,
                                             "arguments": json.dumps(args)}])
        return chat_response(turn, [_call(call_id, name, args)])


def main() -> None:
    for protocol in ("chat", "responses"):
        for mode in ("local", "model", "failure", "invalid", "cancel", "short"):
            with TemporaryDirectory() as directory:
                tree = Path(directory)
                case = fixture(tree, short=mode == "short")
                case["contextSummaryEnabled"] = mode != "local"
                cancel = Event()
                transport = FixtureTransport(mode, cancel)
                runner = (OpenAIResponsesAgentRunner(transport, ResponsesRunnerConfig(model="offline"))
                          if protocol == "responses" else OpenAIChatCompletionsAgentRunner(transport))
                snapshot = {}
                result = run_grouped_review(runner, case, tree, ContextReviewSettings(concurrency=1, maxPasses=1),
                                            unified=True, cancel_event=cancel, progress=lambda _: None,
                                            on_pass_progress=snapshot.update)
                assert transport.summary_calls == int(mode not in ("short", "local"))
                if mode == "cancel":
                    assert result["errorCode"] == "AGENT_CANCELLED" and transport.paths == ["http.js"]
                else:
                    assert result["status"] == "SUCCESS", (result.get("errorCode"), transport.paths)
                    assert len(result["card"]["findings"]) == 1 and result["anchorResults"][0]["status"] == "MATCHED"
                    assert result["factCheckResults"][0]["verdict"] == "KEEP"
                    assert transport.paths.count("http.js") == (2 if mode in ("local", "failure", "invalid") else 1)
                turns = [t for t in snapshot["turns"] if "compressionBeforeTokens" in t]
                assert len(turns) == int(mode != "short")
                print(protocol, mode, transport.paths, turns)


if __name__ == "__main__":
    main()
