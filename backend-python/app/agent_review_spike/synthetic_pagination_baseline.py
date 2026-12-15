"""Replay the frozen pagination cases through both grouped runners without external services."""

import hashlib
import json
import os
from pathlib import Path
import re
import sqlite3
import subprocess
import sys
from tempfile import TemporaryDirectory
from threading import Event
from time import perf_counter
from xml.etree import ElementTree

from app.agent_review.schemas import ContextReviewSettings
from app.agent_review_spike.chat_completions_runner import OpenAIChatCompletionsAgentRunner
from app.agent_review_spike.fact_check import FACT_CHECK_PROMPT
from app.agent_review_spike.grouped import run_grouped_review, validate_group_coverage
from app.agent_review_spike.responses_runner import OpenAIResponsesAgentRunner, ResponsesRunnerConfig
from app.agent_review_spike.review_context import ReviewContext, estimate_context_tokens
from app.agent_review_spike.synthetic_chat_completions_validation import _call, _response as chat_response
from app.agent_review_spike.synthetic_responses_validation import _response as responses_response
from app.code_quality.repository import DEFAULT_PROFILE_DEFINITIONS
from app.review_rules import FILE_REVIEW_PROFILE_CODE
from app.review_rules.catalog import built_in_catalog


EXAMPLES = Path(__file__).resolve().parents[3] / "examples"
MAPPER = "src/main/resources/mapper/OrderMapper.xml"
PAGE = "src/main/java/demo/OrderPage.java"
BASE = "5fc2dec4f6afe2b119ae56279a5ab3801025db68"
HEAD = "2707877b086ceda7e6d4877a5ba99444202f15a1"
MODEL = "synthetic-chat-model"


def build_checkout(worktree: Path) -> None:
    env = {k: v for k, v in os.environ.items() if not k.upper().startswith("GIT_")}
    env.update(GIT_CONFIG_NOSYSTEM="1", GIT_CONFIG_GLOBAL=os.devnull)
    for role in ("AUTHOR", "COMMITTER"):
        env[f"GIT_{role}_NAME"] = "Fixture"
        env[f"GIT_{role}_EMAIL"] = "fixture@example.invalid"
        env[f"GIT_{role}_DATE"] = "2000-01-01T00:00:00Z"

    def git(*args: str, data: bytes | None = None) -> bytes:
        return subprocess.check_output(["git", "-C", str(worktree), *args], input=data, env=env)

    git("init", "--quiet", "--object-format=sha1")
    git("config", "core.autocrlf", "false")
    git("commit", "--quiet", "--allow-empty", "-m", "base")
    assert git("rev-parse", "HEAD").decode().strip() == BASE
    for name in ("review-baseline-order-pagination.patch", "review-baseline-order-pagination-api.patch"):
        git("apply", "--index", "-", data=(EXAMPLES / name).read_text(encoding="utf-8").encode())
    git("commit", "--quiet", "-m", "head")
    assert git("rev-parse", "HEAD").decode().strip() == HEAD


def verify_pagination(worktree: Path) -> None:
    query = ElementTree.parse(worktree / MAPPER).findtext("select").replace("#{limit}", ":limit")
    with sqlite3.connect(":memory:") as db:
        db.execute("CREATE TABLE orders (id INTEGER PRIMARY KEY)")
        db.executemany("INSERT INTO orders VALUES (?)", [(i,) for i in range(1, 5)])
        pages = [db.execute(query, {"offset": offset, "limit": 2}).fetchall() for offset in (0, 2)]
    assert pages == [[(1,), (2,)], [(1,), (2,)]]


class PaginationTransport:
    """Supply a fixed group, a read, a scripted verdict and its fact check."""

    def __init__(self, quote: str | None):
        self.quote = quote
        self.calls = []
        self.inputs = []
        self.request_hashes = []
        self.read_path = MAPPER if quote else PAGE

    def create(self, payload: dict, timeout: float) -> dict:
        responses = "instructions" in payload
        system = payload["instructions"] if responses else payload["messages"][0]["content"]
        history = payload["input"] if responses else payload["messages"][1:]
        self.inputs.append(estimate_context_tokens(payload))
        wire = json.dumps(payload, sort_keys=True, ensure_ascii=False, separators=(",", ":")).encode()
        self.request_hashes.append(hashlib.sha256(wire).hexdigest())
        if system.startswith("为本组代码审查拟定首遍核验项"):
            assert "tools" not in payload
            self.calls.append("plan")
            content = json.dumps(["核对分页偏移量是否传到实际执行的查询。"], ensure_ascii=False)
            if responses:
                return responses_response(1, [{"type": "message", "content": [{"type": "output_text", "text": content}]}])
            return {"choices": [{"finish_reason": "stop", "message": {"role": "assistant", "content": content}}]}
        if system.startswith("Partition the supplied changed files") or system == FACT_CHECK_PROMPT:
            data = json.loads(history if responses else history[0]["content"])
            if system == FACT_CHECK_PROMPT:
                self.calls.append("fact")
                output = [{"findingId": f["findingId"], "verdict": "KEEP", "reason": "Frozen pagination fixture."}
                          for f in data["findings"]]
            else:
                self.calls.append("group")
                output = [{"files": [item["index"] for item in data]}]
            content = json.dumps(output)
            if responses:
                return responses_response(1, [{"type": "message", "content": [{"type": "output_text", "text": content}]}])
            return {"choices": [{"message": {"content": content}}], "usage": {}}
        if "read" not in self.calls:
            assert ("核对分页偏移量" in json.dumps(history, ensure_ascii=False)) == ("plan" in self.calls)
            self.calls.append("read")
            tool, args = "read_file_range", {"path": self.read_path, "startLine": 1, "endLine": 5}
        else:
            evidence = history[-1]["output" if responses else "content"]
            assert ("LIMIT" if self.quote else "OrderPage") in evidence
            self.calls.append("submit")
            findings = []
            if self.quote:
                findings.append({
                    "filePath": MAPPER, "severity": "MAJOR", "category": "CORRECTNESS",
                    "startLine": 5, "endLine": 5, "title": "后续页重复返回第一页",
                    "body": "Service 传入 offset，Mapper 只使用 limit。", "suggestion": "应用分页偏移量",
                    "confidence": "HIGH", "contextStatus": "SUFFICIENT", "contextSummary": "固定 SQL 样本",
                    "evidence": ["OrderService.java:13", "OrderMapper.xml:5"], "missingContext": [],
                    "anchorQuote": {"text": self.quote, "side": "NEW"},
                })
            tool, args = "submit_review", {
                "summary": "固定回放", "overallLevel": "HIGH" if findings else "LOW", "findings": findings,
            }
        turn = len(self.calls)
        call_id = f"call-{turn}"
        if responses:
            return responses_response(turn, [{"type": "function_call", "name": tool, "call_id": call_id,
                                             "id": call_id, "arguments": json.dumps(args)}])
        return chat_response(turn, [_call(call_id, tool, args)])


def replay(worktree: Path, protocol: str, quote: str | None, *, group_plan: bool = False) -> dict:
    diff = subprocess.check_output([
        "git", "-C", str(worktree), "diff", "--no-ext-diff", "--no-color", BASE, HEAD, "--",
        *([] if quote else [PAGE]),
    ]).decode().replace("\r\n", "\n")
    paths = re.findall(r"^\+\+\+ b/(.+)$", diff, flags=re.MULTILINE)
    profile = DEFAULT_PROFILE_DEFINITIONS[FILE_REVIEW_PROFILE_CODE]["instructions"]
    case = {"id": "order-pagination", "changedFiles": paths, "diff": diff, "baseRef": BASE, "commitSha": HEAD,
            "groupRuleCatalogVersion": built_in_catalog().version, "groupBaseInstructions": profile,
            "baselineContext": ""}
    if group_plan:
        case["groupPlanEnabled"] = True
    transport = PaginationTransport(quote)
    runner = (OpenAIResponsesAgentRunner(transport, ResponsesRunnerConfig(model=MODEL)) if protocol == "responses"
              else OpenAIChatCompletionsAgentRunner(transport))
    start = perf_counter()
    result = run_grouped_review(runner, case, worktree, ContextReviewSettings(
        concurrency=1, maxPasses=1, maxTurns=12, timeoutMinutesPerPass=5,
    ), unified=True, cancel_event=Event(), progress=lambda _: None)
    elapsed = round(1000 * (perf_counter() - start))
    assert result["status"] == "SUCCESS", (result["status"], result.get("errorCode"), transport.calls)
    validate_group_coverage(result["groupCoverage"], paths)
    assert len(result["groupCoverage"]) == 1
    planned = ["plan"] if group_plan else []
    assert transport.calls == (["group", *planned, "read", "submit", "fact"] if quote else ["read", "submit"])
    assert len(result["card"]["findings"]) == int(bool(quote))
    anchors = result.get("anchorResults", [])
    if quote:
        assert len(anchors) == 1
        if "OFFSET" in quote:
            assert anchors[0]["status"] == "UNMATCHED"
        else:
            assert anchors[0]["status"] == "MATCHED" and anchors[0]["location"]["startLine"] == 5
    return {"protocol": protocol, "files": len(paths), "diffSHA256": hashlib.sha256(diff.encode()).hexdigest(),
            "anchor": anchors[0]["status"] if anchors else None, "calls": transport.calls,
            "estimatedRequestTokens": transport.inputs, "requestHashes": transport.request_hashes, "offlineMs": elapsed}


def replay_compression(protocol: str, repeats: int) -> dict:
    diff = (EXAMPLES / "review-baseline-order-pagination.patch").read_text(encoding="utf-8")
    paths = re.findall(r"^\+\+\+ b/(.+)$", diff, flags=re.MULTILINE)
    if protocol == "chat":
        history = [{"role": "system", "content": "Review"}, {"role": "user", "content": diff}]
        key, payload = "messages", {"messages": history, "tools": []}
    else:
        history = [{"role": "user", "content": [{"type": "input_text", "text": diff}]}]
        key, payload = "input", {"instructions": "Review", "input": history, "tools": []}
    ctx = ReviewContext(initial_count=len(history), soft_limit=0)
    condition = "Service computes offset; verify XML uses it."
    for i, path in enumerate(paths):
        ctx.turn_starts.append(len(history))
        content = "Order by id. " * repeats + condition if i == 0 else "Continue checking the current page."
        output = json.dumps({"path": path, "startLine": 1, "content": content})
        call_id = str(i)
        if protocol == "chat":
            call = _call(call_id, "read_file_range", {"path": path, "startLine": 1, "endLine": 5})
            history.extend([{"role": "assistant", "tool_calls": [call]},
                            {"role": "tool", "tool_call_id": call_id, "content": output}])
        else:
            history.extend([{"type": "function_call", "name": "read_file_range", "call_id": call_id,
                             "arguments": json.dumps({"path": path, "startLine": 1, "endLine": 5})},
                            {"type": "function_call_output", "call_id": call_id, "output": output}])
    metrics = {}
    assert ctx.prepare(payload, key, last_turn=False, metrics=metrics) == "REVIEW"
    retained = condition in json.dumps(payload)
    assert retained == (repeats == 1) and ("compressionAfterTokens" in metrics) == (repeats > 1)
    return {"protocol": protocol, "qualifierRetained": retained, **metrics}


if __name__ == "__main__":
    with TemporaryDirectory(prefix="pagination-baseline-") as directory:
        tree = Path(directory)
        build_checkout(tree)
        verify_pagination(tree)
        for protocol in ("chat", "responses"):
            for quote in ("    LIMIT #{limit}", "    LIMIT #{limit} OFFSET #{offset}", None):
                print(json.dumps(replay(tree, protocol, quote, group_plan="--group-plan" in sys.argv[1:])))
            for repeats in (1, 42000):
                print(json.dumps(replay_compression(protocol, repeats)))
