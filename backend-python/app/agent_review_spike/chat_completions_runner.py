from __future__ import annotations

from dataclasses import dataclass
import json
from pathlib import Path
import tempfile
from time import monotonic, perf_counter, sleep
from typing import Any, Callable, Mapping, Protocol
from urllib.parse import urlparse

import httpx

from app.agent_review_spike.model_request import retryable_transport_status
from app.agent_review_spike.context_summary import ContextSummarizer
from app.agent_review_spike.budgets import DEFAULT_AGENT_BUDGETS, validate_agent_budgets
from app.agent_review_spike.conversation_capture import (
    AgentReviewProgress,
    ConversationCallback,
    ConversationCapture,
)
from app.agent_review_spike.diff import diff_by_file
from app.agent_review_spike.prompting import agent_system_prompt, review_input
from app.agent_review_spike.review_context import (
    REQUEST_TIMEOUT_SECONDS,
    ReviewContext,
    normalized_openai_usage,
)
from app.agent_review_spike.review_candidates import ReviewCandidates
from app.agent_review_spike.tool_executor import ReviewToolExecutor, tool_definitions
from app.agent_review_spike.workspace import ReviewWorkspace, ToolBudget


ALLOWED_TOOL_NAMES = frozenset(item["name"] for item in tool_definitions())
SAFE_ERROR_MESSAGES = {
    "AGENT_CUSTOM_CONFIG_INCOMPLETE": "自定义 Agent 配置不完整",
    "AGENT_CHAT_COMPLETIONS_UNSUPPORTED": "中转站不支持 Chat Completions 协议",
    "AGENT_CHAT_COMPLETIONS_PROTOCOL_INVALID": "中转站返回的 Chat Completions 协议结构无效",
    "AGENT_CUSTOM_AUTH_FAILED": "中转站认证失败",
    "AGENT_CUSTOM_MODEL_UNAVAILABLE": "中转站不支持当前模型",
    "AGENT_CUSTOM_RATE_LIMITED": "中转站请求频率受限",
    "AGENT_CUSTOM_NETWORK_ERROR": "中转站网络请求失败",
    "AGENT_CUSTOM_TOOL_CALL_INVALID": "中转站返回了无效工具调用",
    "AGENT_CANCELLED": "Agent Review 已取消",
    "AGENT_TIMEOUT": "Agent Review 执行超时",
    "AGENT_MAX_TURNS_EXCEEDED": "Agent Review 已达到最大决策回合数",
    "AGENT_CONTEXT_LIMIT_EXCEEDED": "Agent Review 压缩后仍超过上下文阈值",
    "AGENT_SUBMIT_DEADLINE_EXCEEDED": "Agent Review 未在规定回合进入提交阶段",
    "AGENT_REVIEW_NOT_SUBMITTED": "Agent Review 未调用 submit_review",
    "AGENT_REVIEW_SCHEMA_RETRY_EXHAUSTED": "Review Card 结构修正已达到安全上限",
}


class ChatCompletionsAgentError(RuntimeError):
    def __init__(self, code: str) -> None:
        self.code = code
        super().__init__(SAFE_ERROR_MESSAGES.get(code, "Agent Review 执行失败"))


class ChatCompletionsTransportError(RuntimeError):
    def __init__(self, *, status_code: int | None = None) -> None:
        self.status_code = status_code
        super().__init__("Chat Completions transport failed")


class ChatCompletionsTransport(Protocol):
    def create(self, payload: dict[str, Any], timeout_seconds: float) -> dict[str, Any]: ...


class HttpxChatCompletionsTransport:
    """HTTP adapter that never returns provider error bodies to the runner."""

    def __init__(self, endpoint_url: str, api_key: str, *, verify_tls: bool = True) -> None:
        if not endpoint_url.strip() or not api_key.strip() or not isinstance(verify_tls, bool):
            raise ChatCompletionsAgentError("AGENT_CUSTOM_CONFIG_INCOMPLETE")
        parsed = urlparse(endpoint_url.strip())
        if (
            parsed.scheme not in {"http", "https"}
            or not parsed.hostname
            or not parsed.path.rstrip("/").endswith("/chat/completions")
            or parsed.username
            or parsed.password
            or parsed.query
            or parsed.fragment
        ):
            raise ChatCompletionsAgentError("AGENT_CUSTOM_CONFIG_INCOMPLETE")
        self.endpoint_url = endpoint_url.strip()
        self.api_key = api_key
        self.verify_tls = verify_tls

    def create(self, payload: dict[str, Any], timeout_seconds: float) -> dict[str, Any]:
        try:
            response = httpx.post(
                self.endpoint_url,
                json=payload,
                headers={
                    "Authorization": f"Bearer {self.api_key}",
                    "Content-Type": "application/json",
                    "User-Agent": "ai-code-review-chat-completions-agent/0.1",
                },
                timeout=max(float(timeout_seconds), 0.001),
                verify=self.verify_tls,
            )
        except httpx.TransportError as exception:
            raise ChatCompletionsTransportError() from exception
        if response.status_code >= 400:
            raise ChatCompletionsTransportError(status_code=response.status_code)
        try:
            value = response.json()
        except (TypeError, ValueError) as exception:
            raise ChatCompletionsAgentError(
                "AGENT_CHAT_COMPLETIONS_PROTOCOL_INVALID"
            ) from exception
        if not isinstance(value, dict):
            raise ChatCompletionsAgentError("AGENT_CHAT_COMPLETIONS_PROTOCOL_INVALID")
        return value


@dataclass(frozen=True)
class ChatCompletionsRunnerConfig:
    model: str = "synthetic-chat-model"
    max_turns: int = DEFAULT_AGENT_BUDGETS["maxTurns"]
    max_tool_calls: int = DEFAULT_AGENT_BUDGETS["maxToolCalls"]
    max_source_bytes: int = DEFAULT_AGENT_BUDGETS["maxSourceBytes"]
    timeout_seconds: int = DEFAULT_AGENT_BUDGETS["timeoutSeconds"]
    inline_diff_bytes: int = DEFAULT_AGENT_BUDGETS["inlineDiffBytes"]
    max_evidence_calls: int = DEFAULT_AGENT_BUDGETS["maxEvidenceCalls"]
    converge_at_calls: int = DEFAULT_AGENT_BUDGETS["convergeAtCalls"]
    submit_by_turn: int = DEFAULT_AGENT_BUDGETS["submitByTurn"]
    max_retries: int = 2
    retry_wait_seconds: int = 1

    def __post_init__(self) -> None:
        validate_agent_budgets(self.effective_budgets())
        if (
            not self.model.strip()
            or not 0 <= self.max_retries <= 5
            or not 0 <= self.retry_wait_seconds <= 60
        ):
            raise ChatCompletionsAgentError("AGENT_CUSTOM_CONFIG_INCOMPLETE")

    @classmethod
    def from_budgets(
        cls,
        budgets: Mapping[str, int],
        *,
        model: str = "synthetic-chat-model",
        max_retries: int | None = None,
        retry_wait_seconds: int | None = None,
    ) -> ChatCompletionsRunnerConfig:
        validated = validate_agent_budgets(dict(budgets))
        return cls(
            model=model.strip(),
            max_turns=validated["maxTurns"],
            max_tool_calls=validated["maxToolCalls"],
            max_source_bytes=validated["maxSourceBytes"],
            timeout_seconds=validated["timeoutSeconds"],
            inline_diff_bytes=validated["inlineDiffBytes"],
            max_evidence_calls=validated["maxEvidenceCalls"],
            converge_at_calls=validated["convergeAtCalls"],
            submit_by_turn=validated["submitByTurn"],
            max_retries=2 if max_retries is None else max_retries,
            retry_wait_seconds=1 if retry_wait_seconds is None else retry_wait_seconds,
        )

    def effective_budgets(self) -> dict[str, int]:
        return {
            "maxTurns": self.max_turns,
            "maxToolCalls": self.max_tool_calls,
            "maxSourceBytes": self.max_source_bytes,
            "timeoutSeconds": self.timeout_seconds,
            "inlineDiffBytes": self.inline_diff_bytes,
            "maxEvidenceCalls": self.max_evidence_calls,
            "convergeAtCalls": self.converge_at_calls,
            "submitByTurn": self.submit_by_turn,
        }


class OpenAIChatCompletionsAgentRunner:
    def __init__(
        self,
        transport: ChatCompletionsTransport,
        config: ChatCompletionsRunnerConfig | None = None,
        *,
        clock: Callable[[], float] = monotonic,
        sleeper: Callable[[float], None] = sleep,
    ) -> None:
        self.transport = transport
        self.config = config or ChatCompletionsRunnerConfig.from_budgets(
            DEFAULT_AGENT_BUDGETS
        )
        self.clock = clock
        self.sleeper = sleeper

    def run(
        self,
        case: dict[str, Any],
        worktree: Path,
        *,
        cancel_event: Any = None,
        progress_callback: Callable[[dict[str, Any]], None] | None = None,
        conversation_callback: ConversationCallback | None = None,
        diff_context: dict[str, str] | None = None,
        group_deadline: float | None = None,
        context_soft_limit: int | None = None,
        on_model_turn: Callable[[int, dict[str, Any]], None] | None = None,
        candidates: ReviewCandidates | None = None,
    ) -> dict[str, Any]:
        if conversation_callback is None and isinstance(progress_callback, AgentReviewProgress):
            conversation_callback = progress_callback.conversation
        started = perf_counter()
        usage: dict[str, int] = {}
        turn_count = 0
        audit: dict[str, Any] = {}
        try:
            self._validate_case(case)
            effective_case = dict(case)
            context_review = context_soft_limit is not None
            if not context_review and len(str(case.get("diff") or "").encode("utf-8")) > self.config.inline_diff_bytes:
                effective_case["diffMode"] = "TOOL_PAGED"
            deadline = group_deadline if group_deadline is not None else float("inf")
            if not context_review:
                deadline = min(deadline, self.clock() + self.config.timeout_seconds)
            with tempfile.TemporaryDirectory(prefix="chat-completions-agent-review-") as name:
                temporary = Path(name)
                result_path = temporary / "review-card.json"
                executor = ReviewToolExecutor(
                    ReviewWorkspace(worktree, context_review=context_review),
                    [str(item).replace("\\", "/") for item in effective_case["changedFiles"]],
                    result_path,
                    temporary / "tool-audit.json",
                    ToolBudget(
                        max_calls=self.config.max_tool_calls,
                        max_source_bytes=self.config.max_source_bytes,
                        max_evidence_calls=self.config.max_evidence_calls,
                        converge_at_evidence_calls=self.config.converge_at_calls,
                        unlimited=context_review,
                    ),
                    diff_by_file(effective_case) if diff_context is None else diff_context,
                    three_tier=bool(effective_case.get("severityPolicy")),
                    diff_paths=None if diff_context is None else set(diff_context),
                    candidates=candidates,
                    rule_keys=effective_case.get("groupConflictRules"),
                    conflict_profile=effective_case.get("conflictProfile", ""),
                )
                conversation = ConversationCapture(
                    "OPENAI_CHAT_COMPLETIONS",
                    effective_case,
                    executor.diff_by_file,
                    conversation_callback,
                    self.config.submit_by_turn,
                    context_review=context_review, finding_anchors=candidates is not None,
                )
                initial_payload = self.initial_request(
                    effective_case, context_review=context_review, finding_anchors=candidates is not None,
                )
                messages = initial_payload["messages"]
                seen_call_ids: set[str] = set()
                context = None
                if context_soft_limit is not None:
                    summarizer = ContextSummarizer(
                        self.transport.create, self.clock, deadline, cancel_event, usage,
                    ) if case.get("contextSummaryEnabled") is True else None
                    context = ReviewContext(len(messages), context_soft_limit, summarizer)
                final_submission = False
                while not final_submission and (context is not None or turn_count < self.config.max_turns):
                    self._check_control(cancel_event, deadline)
                    payload = initial_payload if not turn_count else self._request_payload(
                        messages, context_review=context_review, finding_anchors=candidates is not None,
                        three_tier=bool(effective_case.get("severityPolicy")),
                        rule_conflicts=bool(effective_case.get("groupConflictRules")),
                    )
                    if context is not None:
                        metrics: dict[str, Any] = {}
                        action = context.prepare(
                            payload, "messages", last_turn=turn_count >= self.config.max_turns,
                            metrics=metrics if on_model_turn is not None else None,
                        )
                        if on_model_turn is not None:
                            on_model_turn(turn_count + 1, {
                                **metrics, "status": "SKIPPED" if action == "CONTEXT_LIMIT" else "RUNNING",
                            })
                        if action == "CONTEXT_LIMIT":
                            raise ChatCompletionsAgentError("AGENT_CONTEXT_LIMIT_EXCEEDED")
                        final_submission = action == "SUBMIT"
                        context.turn_starts.append(len(messages))
                    requested_at = perf_counter()
                    response = self.request_with_retry(
                        payload, cancel_event, deadline, conversation,
                        request_timeout=REQUEST_TIMEOUT_SECONDS if context_review else float("inf"),
                    )
                    request_ms = max(int((perf_counter() - requested_at) * 1000), 0)
                    turn_count += 1
                    _merge_usage(usage, response.get("usage"))
                    if on_model_turn is not None:
                        usage_now = normalized_openai_usage(response.get("usage"))
                        on_model_turn(turn_count, {
                            "status": "COMPLETED", "requestMs": request_ms,
                            "inputTokens": usage_now.get("input_tokens"),
                            "outputTokens": usage_now.get("output_tokens"),
                        })
                    assistant, calls = _validate_response(response)
                    messages.append(assistant)
                    if not calls:
                        raise ChatCompletionsAgentError("AGENT_REVIEW_NOT_SUBMITTED")
                    if (final_submission or (context is None and turn_count >= self.config.submit_by_turn)) and any(
                        call["function"]["name"] != "submit_review" for call in calls
                    ):
                        raise ChatCompletionsAgentError(
                            "AGENT_SUBMIT_DEADLINE_EXCEEDED"
                        )
                    if any(
                        call["function"]["name"] == "submit_review"
                        for call in calls[:-1]
                    ):
                        raise ChatCompletionsAgentError(
                            "AGENT_CUSTOM_TOOL_CALL_INVALID"
                        )
                    for index, call in enumerate(calls, 1):
                        self._check_control(cancel_event, deadline)
                        call_id = _required_call_id(call, seen_call_ids)
                        function = call["function"]
                        tool_name = function["name"]
                        if tool_name not in ALLOWED_TOOL_NAMES and (tool_name != "submit_candidate" or candidates is None):
                            raise ChatCompletionsAgentError(
                                "AGENT_CUSTOM_TOOL_CALL_INVALID"
                            )
                        arguments = _parse_tool_arguments(function["arguments"])
                        result = executor.execute(tool_name, arguments)
                        audit = executor.audit_summary()
                        conversation.record_tool(tool_name, result)
                        messages.append(
                            {
                                "role": "tool",
                                "tool_call_id": call_id,
                                "content": json.dumps(
                                    result.value,
                                    ensure_ascii=False,
                                    separators=(",", ":"),
                                ),
                            }
                        )
                        self._notify_progress(progress_callback, executor)
                        if index == len(calls):
                            conversation.finish_turn(
                                turn_count, request_ms, response.get("usage"), audit
                            )
                        if cancel_event is not None and cancel_event.is_set():
                            raise ChatCompletionsAgentError("AGENT_CANCELLED")
                        if executor.output_repair_exhausted:
                            raise ChatCompletionsAgentError(
                                "AGENT_REVIEW_SCHEMA_RETRY_EXHAUSTED"
                            )
                        if executor.submitted:
                            return _safe_summary(
                                status="SUCCESS",
                                started=started,
                                turn_count=turn_count,
                                usage=usage,
                                audit=audit,
                                budgets=self.config.effective_budgets(),
                                card=json.loads(result_path.read_text(encoding="utf-8")),
                            )
                raise ChatCompletionsAgentError(
                    "AGENT_REVIEW_NOT_SUBMITTED" if final_submission else "AGENT_MAX_TURNS_EXCEEDED"
                )
        except ChatCompletionsAgentError as exception:
            return _safe_summary(
                status="FAILED",
                started=started,
                turn_count=turn_count,
                usage=usage,
                audit=audit,
                budgets=self.config.effective_budgets(),
                error_code=exception.code,
            )
        except (OSError, TypeError, ValueError, json.JSONDecodeError):
            return _safe_summary(
                status="FAILED",
                started=started,
                turn_count=turn_count,
                usage=usage,
                audit=audit,
                budgets=self.config.effective_budgets(),
                error_code="AGENT_CHAT_COMPLETIONS_PROTOCOL_INVALID",
            )

    def initial_request(
        self, case: dict[str, Any], *, context_review: bool = False, finding_anchors: bool = False,
    ) -> dict[str, Any]:
        messages = [
            {
                "role": "system",
                "content": agent_system_prompt(
                    case, self.config.submit_by_turn, context_review=context_review, finding_anchors=finding_anchors,
                ),
            },
            {"role": "user", "content": review_input(case)},
        ]
        return self._request_payload(messages, context_review=context_review, finding_anchors=finding_anchors,
                                     three_tier=bool(case.get("severityPolicy")),
                                     rule_conflicts=bool(case.get("groupConflictRules")))

    def _request_payload(
        self, messages: list[dict[str, Any]], *, three_tier: bool = False, rule_conflicts: bool = False,
        context_review: bool = False, finding_anchors: bool = False,
    ) -> dict[str, Any]:
        return {
            "model": self.config.model,
            "messages": messages,
            "tools": [
                {
                    "type": "function",
                    "function": {
                        "name": item["name"],
                        "description": item["description"],
                        "parameters": item["inputSchema"],
                    },
                }
                for item in tool_definitions(context_review=context_review, finding_anchors=finding_anchors,
                                             three_tier=three_tier, rule_conflicts=rule_conflicts)
            ],
            "tool_choice": "required",
            "parallel_tool_calls": False,
        }

    def request_with_retry(
        self,
        payload: dict[str, Any],
        cancel_event: Any,
        deadline: float,
        conversation: ConversationCapture | None = None,
        *,
        request_timeout: float = float("inf"),
    ) -> dict[str, Any]:
        if conversation is not None:
            conversation.prepare_request(payload)
        attempts = 0
        while True:
            self._check_control(cancel_event, deadline)
            try:
                if conversation is not None:
                    conversation.record_request()
                return self.transport.create(
                    payload, min(request_timeout, max(deadline - self.clock(), 0.001))
                )
            except ChatCompletionsAgentError:
                raise
            except (ChatCompletionsTransportError, httpx.TransportError, OSError) as exception:
                status = exception.status_code if isinstance(exception, ChatCompletionsTransportError) else None
                if retryable_transport_status(status) and attempts < self.config.max_retries:
                    attempts += 1
                    delay = min(self.config.retry_wait_seconds, max(deadline - self.clock(), 0.0))
                    if delay <= 0:
                        raise ChatCompletionsAgentError("AGENT_TIMEOUT") from exception
                    self.sleeper(delay)
                    continue
                raise ChatCompletionsAgentError(
                    _transport_error_code(status)
                ) from exception
            except Exception as exception:
                raise ChatCompletionsAgentError(
                    "AGENT_CHAT_COMPLETIONS_PROTOCOL_INVALID"
                ) from exception

    def _check_control(self, cancel_event: Any, deadline: float) -> None:
        if cancel_event is not None and cancel_event.is_set():
            raise ChatCompletionsAgentError("AGENT_CANCELLED")
        if self.clock() >= deadline:
            raise ChatCompletionsAgentError("AGENT_TIMEOUT")

    @staticmethod
    def _validate_case(case: Any) -> None:
        if not isinstance(case, dict) or not str(case.get("id") or "").strip():
            raise ChatCompletionsAgentError(
                "AGENT_CHAT_COMPLETIONS_PROTOCOL_INVALID"
            )
        changed_files = case.get("changedFiles")
        if not isinstance(changed_files, list) or not changed_files:
            raise ChatCompletionsAgentError(
                "AGENT_CHAT_COMPLETIONS_PROTOCOL_INVALID"
            )

    @staticmethod
    def _notify_progress(
        callback: Callable[[dict[str, Any]], None] | None,
        executor: ReviewToolExecutor,
    ) -> None:
        if callback is None:
            return
        try:
            callback(executor.audit_summary())
        except Exception:
            return


def _validate_response(response: Any) -> tuple[dict[str, Any], list[dict[str, Any]]]:
    if (
        not isinstance(response, dict)
        or response.get("object") != "chat.completion"
        or not isinstance(response.get("id"), str)
        or not response["id"].strip()
    ):
        raise ChatCompletionsAgentError("AGENT_CHAT_COMPLETIONS_PROTOCOL_INVALID")
    choices = response.get("choices")
    if not isinstance(choices, list) or len(choices) != 1:
        raise ChatCompletionsAgentError("AGENT_CHAT_COMPLETIONS_PROTOCOL_INVALID")
    choice = choices[0]
    if not isinstance(choice, dict) or choice.get("finish_reason") != "tool_calls":
        raise ChatCompletionsAgentError("AGENT_CHAT_COMPLETIONS_PROTOCOL_INVALID")
    message = choice.get("message")
    if not isinstance(message, dict) or message.get("role") != "assistant":
        raise ChatCompletionsAgentError("AGENT_CHAT_COMPLETIONS_PROTOCOL_INVALID")
    if message.get("content") is not None and not isinstance(message.get("content"), str):
        raise ChatCompletionsAgentError("AGENT_CHAT_COMPLETIONS_PROTOCOL_INVALID")
    calls = message.get("tool_calls")
    if not isinstance(calls, list) or not calls:
        raise ChatCompletionsAgentError("AGENT_REVIEW_NOT_SUBMITTED")
    safe_calls: list[dict[str, Any]] = []
    for call in calls:
        if not isinstance(call, dict) or call.get("type") != "function":
            raise ChatCompletionsAgentError("AGENT_CUSTOM_TOOL_CALL_INVALID")
        function = call.get("function")
        if (
            not isinstance(function, dict)
            or not isinstance(function.get("name"), str)
            or not isinstance(function.get("arguments"), str)
        ):
            raise ChatCompletionsAgentError("AGENT_CUSTOM_TOOL_CALL_INVALID")
        safe_calls.append(
            {
                "id": call.get("id"),
                "type": "function",
                "function": {
                    "name": function["name"],
                    "arguments": function["arguments"],
                },
            }
        )
    return {
        "role": "assistant",
        "content": message.get("content"),
        "tool_calls": safe_calls,
    }, safe_calls


def _required_call_id(call: dict[str, Any], seen: set[str]) -> str:
    call_id = str(call.get("id") or "").strip()
    if not call_id or len(call_id) > 200 or call_id in seen:
        raise ChatCompletionsAgentError("AGENT_CUSTOM_TOOL_CALL_INVALID")
    seen.add(call_id)
    return call_id


def _parse_tool_arguments(value: str) -> dict[str, Any]:
    try:
        parsed = json.loads(value)
    except json.JSONDecodeError as exception:
        raise ChatCompletionsAgentError("AGENT_CUSTOM_TOOL_CALL_INVALID") from exception
    if not isinstance(parsed, dict):
        raise ChatCompletionsAgentError("AGENT_CUSTOM_TOOL_CALL_INVALID")
    return parsed


def _transport_error_code(status_code: int | None) -> str:
    if status_code in {401, 403}:
        return "AGENT_CUSTOM_AUTH_FAILED"
    if status_code == 404:
        return "AGENT_CHAT_COMPLETIONS_UNSUPPORTED"
    if status_code in {400, 409, 422}:
        return "AGENT_CHAT_COMPLETIONS_PROTOCOL_INVALID"
    if status_code == 429:
        return "AGENT_CUSTOM_RATE_LIMITED"
    return "AGENT_CUSTOM_NETWORK_ERROR"


def _merge_usage(target: dict[str, int], value: Any) -> None:
    if not isinstance(value, dict):
        return
    for source, destination in (
        ("prompt_tokens", "input_tokens"),
        ("completion_tokens", "output_tokens"),
        ("total_tokens", "total_tokens"),
    ):
        number = value.get(source)
        if isinstance(number, int) and not isinstance(number, bool) and number >= 0:
            target[destination] = target.get(destination, 0) + number


def _safe_summary(
    *,
    status: str,
    started: float,
    turn_count: int,
    usage: dict[str, int],
    audit: dict[str, Any],
    budgets: dict[str, int],
    card: dict[str, Any] | None = None,
    error_code: str | None = None,
) -> dict[str, Any]:
    result: dict[str, Any] = {
        "status": status,
        "durationMs": max(int((perf_counter() - started) * 1000), 0),
        "session": {"turnCount": max(int(turn_count), 0), "usage": dict(usage)},
        "toolAudit": audit,
        "effectiveBudgets": budgets,
        "retention": {
            "rawResponseSaved": False,
            "reasoningSaved": False,
            "sourceSnippetsSaved": False,
            "toolArgumentsSaved": False,
        },
    }
    if card is not None:
        result["card"] = card
    if error_code:
        result["errorCode"] = error_code
        result["message"] = SAFE_ERROR_MESSAGES[error_code]
    return result
