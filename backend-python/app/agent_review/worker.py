from __future__ import annotations

import json
import logging
import os
from copy import deepcopy
from pathlib import Path
import re
import signal
import socket
import sys
from threading import Event, Lock, RLock, Thread
import tempfile
import time
import traceback
from typing import Any
from urllib.error import HTTPError, URLError
from urllib.request import Request, urlopen

from app.agent_review.schemas import (
    GROUPED_CHAT_CAPABILITY,
    GROUPED_CHAT_RUNNER_VERSION,
    GROUPED_REVIEW_CAPABILITY,
    GROUPED_REVIEW_RUNNER_VERSION,
    UNIFIED_REVIEW_CAPABILITY,
    UNIFIED_REVIEW_RUNNER_VERSION,
    CONTEXT_REVIEW_CAPABILITY,
    CONTEXT_REVIEW_RUNNER_VERSIONS,
    MR_DIFF_REVIEW_CAPABILITY,
    FIXED_DIFF_REVIEW_RUNNER_VERSIONS,
    LOCAL_GIT_REVIEW_CAPABILITY,
    LOCAL_GIT_REVIEW_RUNNER_VERSION,
    PARTIAL_DIFF_REVIEW_CAPABILITY,
    PARTIAL_DIFF_REVIEW_RUNNER_VERSION,
    AssessmentResult,
    ContextReviewSettings,
    GroupedReviewSettings,
)
from app.agent_review.worker_resources import WorkerResourceSampler
from app.agent_review_spike.budgets import (
    AgentBudgetValidationError,
    validate_agent_budgets,
)
from app.agent_review_spike.anthropic_messages_runner import (
    AnthropicMessagesAgentRunner,
    AnthropicMessagesRunnerConfig,
    HttpxAnthropicMessagesTransport,
)
from app.agent_review_spike.chat_completions_runner import (
    ChatCompletionsRunnerConfig,
    HttpxChatCompletionsTransport,
    OpenAIChatCompletionsAgentRunner,
)
from app.agent_review_spike.conversation_capture import AgentReviewProgress
from app.agent_review_spike.feedback_assessment import evaluate
from app.agent_review_spike.grouped import EFFORT_PASSES, GroupedRunner, run_grouped_review
from app.agent_review_spike.responses_runner import (
    OpenAIResponsesAgentRunner,
    ResponsesRunnerConfig,
)
from app.agent_review_spike.responses_stream import HttpxResponsesTransport
from app.agent_review_spike.runner import RunnerConfig, run_agent_candidate
WORKER_VERSION = "agent-worker-v1"
CLI_VERSION = "2.1.112"
DEFAULT_RUNTIME = "CLAUDE_CODE_DEEPSEEK"
CUSTOM_RUNTIME = "OPENAI_RESPONSES_CUSTOM"
CLAUDE_CODE_RUNNER = "CLAUDE_CODE"
OPENAI_RESPONSES_RUNNER = "OPENAI_RESPONSES_AGENT"
OPENAI_CHAT_RUNNER = "OPENAI_CHAT_AGENT"
ANTHROPIC_MESSAGES_RUNNER = "ANTHROPIC_MESSAGES_AGENT"
RESPONSES_RUNNER_VERSION = "openai-responses-agent-v1"
CHAT_COMPLETIONS_RUNNER_VERSION = "openai-chat-completions-agent-v1"
ANTHROPIC_MESSAGES_RUNNER_VERSION = "anthropic-messages-agent-v1"
WORKER_CAPABILITIES = [
    DEFAULT_RUNTIME,
    CLAUDE_CODE_RUNNER,
    CUSTOM_RUNTIME,
    OPENAI_RESPONSES_RUNNER,
    OPENAI_CHAT_RUNNER,
    GROUPED_CHAT_CAPABILITY,
    GROUPED_REVIEW_CAPABILITY,
    UNIFIED_REVIEW_CAPABILITY,
    CONTEXT_REVIEW_CAPABILITY,
    MR_DIFF_REVIEW_CAPABILITY,
    PARTIAL_DIFF_REVIEW_CAPABILITY,
    LOCAL_GIT_REVIEW_CAPABILITY,
    ANTHROPIC_MESSAGES_RUNNER,
]
AGENT_WORKER_SHUTDOWN_GRACE_SECONDS = 930
_LOGGER = logging.getLogger(__name__)


class _LatestAuditSnapshot:
    def __init__(self) -> None:
        self._lock = Lock()
        self._value: dict[str, Any] = {}
        self._conversation: list[dict[str, Any]] = []
        self._group_progress: dict[str, Any] = {}
        self._pending_passes: dict[tuple[int, int], dict[str, Any]] = {}
        self._pass_revision = 0
        self.pass_wakeup = Event()

    def update_groups(self, value: dict[str, Any]) -> None:
        with self._lock:
            self._group_progress = deepcopy(value)

    def update_group_pass(self, value: dict[str, Any]) -> None:
        if value["groupId"] > 250:
            return
        with self._lock:
            self._pass_revision += 1
            key = value["groupId"], value["passNo"]
            self._pending_passes[key] = {**deepcopy(value), "revision": self._pass_revision}
        self.pass_wakeup.set()

    def acknowledge_group_passes(self, passes: list[dict[str, Any]]) -> None:
        with self._lock:
            for value in passes:
                key = value["groupId"], value["passNo"]
                pending = self._pending_passes.get(key)
                if pending and pending["revision"] == value["revision"]:
                    del self._pending_passes[key]
            if self._pending_passes:
                self.pass_wakeup.set()

    def update(self, value: dict[str, Any]) -> None:
        if not isinstance(value, dict):
            return
        with self._lock:
            self._value = json.loads(json.dumps(value, ensure_ascii=False))

    def update_conversation(self, events: list[dict[str, Any]]) -> None:
        with self._lock:
            self._conversation = deepcopy(events)

    def summary_snapshot(self, *, pass_limit: int | None = None) -> dict[str, Any]:
        with self._lock:
            result = {"audit": self._value} if self._value else {}
            if self._conversation:
                result["conversationEvents"] = self._conversation
            if self._group_progress:
                result["groupProgress"] = self._group_progress
            if self._pending_passes:
                result["groupPassProgress"] = list(self._pending_passes.values())[:pass_limit]
            return deepcopy(result)


class _WorkerActivityState:
    def __init__(self) -> None:
        self._lock = RLock()
        self._state = "IDLE"
        self._active_job_id: int | None = None
        self._active_run_id: int | None = None

    def begin(self, job: dict[str, Any]) -> None:
        with self._lock:
            if self._state != "DRAINING":
                self._state = "BUSY"
            self._active_job_id = (
                int(job["jobId"]) if job.get("jobId") is not None else None
            )
            self._active_run_id = (
                int(job["runId"]) if job.get("runId") is not None else None
            )

    def idle(self) -> None:
        with self._lock:
            if self._state != "DRAINING":
                self._state = "IDLE"
            self._active_job_id = None
            self._active_run_id = None

    def drain(self) -> None:
        with self._lock:
            self._state = "DRAINING"

    def snapshot(self) -> dict[str, Any]:
        with self._lock:
            result: dict[str, Any] = {
                "state": self._state,
                "capacity": 1,
            }
            if self._active_job_id is not None:
                result["activeJobId"] = self._active_job_id
            if self._active_run_id is not None:
                result["activeRunId"] = self._active_run_id
            return result


class _DrainController:
    def __init__(
        self,
        activity: _WorkerActivityState,
        heartbeat_wakeup: Event,
    ) -> None:
        self._lock = RLock()
        self._requested = Event()
        self._activity = activity
        self._heartbeat_wakeup = heartbeat_wakeup

    def request(self) -> bool:
        with self._lock:
            if self._requested.is_set():
                return False
            self._activity.drain()
            self._requested.set()
            self._heartbeat_wakeup.set()
            return True

    def handle_signal(self, _signum, _frame) -> None:
        self.request()

    def is_requested(self) -> bool:
        return self._requested.is_set()

    def wait(self, timeout: float | None = None) -> bool:
        return self._requested.wait(timeout)


def main() -> int:
    backend_url = _required_env("AGENT_REVIEW_BACKEND_URL").rstrip("/")
    worker_id = _resolve_worker_id()
    arguments = sys.argv[1:]
    if arguments:
        if arguments != ["--healthcheck"]:
            raise ValueError("Only --healthcheck is supported")
        return _healthcheck(backend_url, worker_id)
    token = _required_env("AGENT_REVIEW_WORKER_TOKEN")
    workspace_root = Path(os.getenv("AGENT_REVIEW_WORKSPACE_ROOT", "/workspaces")).resolve(strict=True)
    poll_seconds = max(float(os.getenv("AGENT_REVIEW_WORKER_POLL_SECONDS", "3")), 1.0)
    process_stop = Event()
    heartbeat_wakeup = Event()
    activity = _WorkerActivityState()
    drain = _DrainController(activity, heartbeat_wakeup)
    signal.signal(signal.SIGTERM, drain.handle_signal)
    process_heartbeat = Thread(
        target=_worker_heartbeat_loop,
        args=(
            backend_url,
            token,
            worker_id,
            process_stop,
            activity,
            heartbeat_wakeup,
        ),
        daemon=True,
    )
    shutdown_watchdog = Thread(
        target=_shutdown_watchdog,
        args=(drain, process_stop),
        daemon=True,
    )
    process_heartbeat.start()
    shutdown_watchdog.start()
    try:
        return _worker_loop(
            backend_url,
            token,
            worker_id,
            workspace_root,
            poll_seconds,
            activity,
            drain,
        )
    except KeyboardInterrupt:
        return 0
    finally:
        process_stop.set()
        heartbeat_wakeup.set()
        process_heartbeat.join(timeout=2)


def _worker_loop(
    backend_url: str,
    token: str,
    worker_id: str,
    workspace_root: Path,
    poll_seconds: float,
    activity: _WorkerActivityState,
    drain: _DrainController,
) -> int:
    while not drain.is_requested():
        try:
            claimed = _post(
                backend_url,
                token,
                "/internal/agent-review/jobs/claim",
                {"workerId": worker_id},
            )
            job = claimed.get("data")
            if job:
                activity.begin(job)
                try:
                    _run_job(backend_url, token, worker_id, workspace_root, job)
                finally:
                    activity.idle()
                if drain.is_requested():
                    return 0
                continue
            if not drain.is_requested():
                prefix = "/internal/agent-review/feedback-assessments"
                assessment = _post(backend_url, token, prefix + "/claim", {"workerId": worker_id}).get("data")
                if assessment:
                    activity.begin({})
                    try:
                        ref = dict(workerId=worker_id, revision=assessment["revision"], lease=assessment["lease"])
                        path = f"{prefix}/{assessment['feedbackId']}"
                        def report(stage):
                            try:
                                _post(backend_url, token, path + "/progress", dict(ref, stage=stage))
                            except (OSError, ValueError):
                                pass  # Progress delivery is best-effort; completion still owns the result.

                        try:
                            result = AssessmentResult.model_validate(evaluate(assessment, report)).model_dump()
                        except Exception:
                            result = None
                        _post(backend_url, token, path + "/complete", dict(ref, result=result))
                    finally:
                        activity.idle()
                    continue
        except (OSError, ValueError, HTTPError, URLError):
            pass
        if drain.wait(poll_seconds):
            return 0
    return 0


def _shutdown_watchdog(
    drain: _DrainController,
    process_stop: Event,
    grace_seconds: float = AGENT_WORKER_SHUTDOWN_GRACE_SECONDS,
    force_exit=None,
) -> None:
    drain.wait()
    if process_stop.wait(max(float(grace_seconds), 0.0)):
        return
    (force_exit or os._exit)(0)


def _run_job(
    backend_url: str, token: str, worker_id: str, workspace_root: Path, job: dict[str, Any]
) -> None:
    if job.get("kind") == "CONFIG_TEST":
        _run_configuration_test(backend_url, token, worker_id, job)
        return
    job_id = int(job["jobId"])
    claim_attempt = int(job["claimAttempt"])
    stop = Event()
    cancelled = Event()
    latest_audit = _LatestAuditSnapshot()
    review_progress = AgentReviewProgress(latest_audit.update, latest_audit.update_conversation)
    heartbeat = Thread(
        target=_heartbeat_loop,
        args=(
            backend_url,
            token,
            worker_id,
            job_id,
            claim_attempt,
            stop,
            cancelled,
            latest_audit,
        ),
        daemon=True,
    )
    heartbeat.start()
    try:
        worktree = _resolve_worktree(workspace_root, str(job.get("worktree") or ""))
        runtime = job.get("runtime") if isinstance(job.get("runtime"), dict) else {}
        review_input = job.get("input") if isinstance(job.get("input"), dict) else {}
        retry_settings = review_input.get("groupedReview")
        retry_settings = retry_settings if isinstance(retry_settings, dict) else {}
        runtime_type = str(runtime.get("runtimeType") or DEFAULT_RUNTIME).upper()
        runner_type = str(runtime.get("runnerType") or "").upper()
        if runner_type == ANTHROPIC_MESSAGES_RUNNER:
            endpoint = f"{str(runtime.get('baseUrl') or '').rstrip('/')}/messages"
            anthropic_result = AnthropicMessagesAgentRunner(
                HttpxAnthropicMessagesTransport(
                    endpoint,
                    str(runtime.get("apiKey") or ""),
                    verify_tls=_custom_tls_verify(runtime),
                ),
                _anthropic_runner_config_from_budgets(
                    job.get("budgets"),
                    model=str(runtime.get("model") or "synthetic-anthropic-model"),
                    max_retries=retry_settings.get("maxRetries"),
                    retry_wait_seconds=retry_settings.get("retryWaitSeconds"),
                ),
            ).run(
                job.get("input") or {},
                worktree,
                cancel_event=cancelled,
                progress_callback=review_progress,
            )
            summary = _normalize_anthropic_summary(anthropic_result)
        elif runner_type == OPENAI_CHAT_RUNNER:
            endpoint = f"{str(runtime.get('baseUrl') or '').rstrip('/')}/chat/completions"
            chat_runner = OpenAIChatCompletionsAgentRunner(
                HttpxChatCompletionsTransport(
                    endpoint,
                    str(runtime.get("apiKey") or ""),
                    verify_tls=_custom_tls_verify(runtime),
                ),
                _chat_runner_config_from_budgets(
                    job.get("budgets"),
                    model=str(runtime.get("model") or "synthetic-chat-model"),
                    max_retries=retry_settings.get("maxRetries"),
                    retry_wait_seconds=retry_settings.get("retryWaitSeconds"),
                ),
            )
            summary = _run_openai_review(
                chat_runner, job.get("input") or {}, worktree, cancelled, latest_audit, review_progress,
                runner_version=job.get("runnerVersion"), workspace_root=workspace_root,
            )
        elif runner_type == OPENAI_RESPONSES_RUNNER or runtime_type == CUSTOM_RUNTIME:
            endpoint = f"{str(runtime.get('baseUrl') or '').rstrip('/')}/responses"
            responses_runner = OpenAIResponsesAgentRunner(
                HttpxResponsesTransport(
                    endpoint,
                    str(runtime.get("apiKey") or ""),
                    verify_tls=_custom_tls_verify(runtime),
                    cancel_event=cancelled,
                ),
                _responses_runner_config_from_budgets(
                    job.get("budgets"),
                    model=str(runtime.get("model") or "gpt-5.6-sol"),
                    reasoning_effort=str(runtime.get("reasoningEffort") or "high"),
                    max_retries=retry_settings.get("maxRetries"),
                    retry_wait_seconds=retry_settings.get("retryWaitSeconds"),
                ),
            )
            summary = _run_openai_review(
                responses_runner, job.get("input") or {}, worktree, cancelled, latest_audit, review_progress,
                runner_version=job.get("runnerVersion"), workspace_root=workspace_root,
            )
        elif runner_type == CLAUDE_CODE_RUNNER or runtime_type == DEFAULT_RUNTIME:
            summary = run_agent_candidate(
                job.get("input") or {},
                worktree,
                str(runtime.get("apiKey") or job.get("apiKey") or ""),
                _runner_config_from_budgets(job.get("budgets"), runtime=runtime),
                cancel_event=cancelled,
                progress_callback=review_progress,
            )
        else:
            raise ValueError("unsupported Agent runtime")
        snapshot = latest_audit.summary_snapshot()
        if "conversationEvents" in summary and "conversationEvents" in snapshot:
            snapshot["conversationEvents"] += summary["conversationEvents"]
        summary.update(snapshot)
        base = {
            "workerId": worker_id,
            "claimAttempt": claim_attempt,
            "idempotencyKey": job["idempotencyKey"],
            "runSummary": summary,
        }
        if cancelled.is_set():
            _post(backend_url, token, f"/internal/agent-review/jobs/{job_id}/cancelled", base)
        elif summary.get("status") in {"SUCCESS", "PARTIAL"} and isinstance(summary.get("reviewCard"), dict):
            _post(backend_url, token, f"/internal/agent-review/jobs/{job_id}/complete", {**base, "reviewCard": summary["reviewCard"]})
        else:
            error_code = summary.get("errorCode") or "AGENT_RUN_FAILED"
            failure_message = _failure_message(error_code)
            if summary.get("runnerVersion") in {
                RESPONSES_RUNNER_VERSION, CHAT_COMPLETIONS_RUNNER_VERSION, ANTHROPIC_MESSAGES_RUNNER_VERSION,
            }:
                failure_message = summary.get("message") or failure_message
            _post(backend_url, token, f"/internal/agent-review/jobs/{job_id}/fail", {
                **base,
                "failureCode": error_code,
                "failureMessage": failure_message,
            })
    except Exception as exception:
        error_code = (
            "AGENT_INVALID_BUDGET_CONFIG"
            if isinstance(exception, AgentBudgetValidationError)
            else "AGENT_WORKER_ERROR"
        )
        _LOGGER.error(
            "Agent Worker job failed before terminal report: jobId=%s exceptionType=%s location=%s",
            job_id,
            type(exception).__name__,
            _safe_exception_location(exception),
        )
        _post(backend_url, token, f"/internal/agent-review/jobs/{job_id}/fail", {
            "workerId": worker_id,
            "claimAttempt": claim_attempt,
            "idempotencyKey": job["idempotencyKey"],
            "failureCode": error_code,
            "failureMessage": _failure_message(error_code),
            "runSummary": {"audit": {}, **latest_audit.summary_snapshot()},
        })
    finally:
        stop.set()
        latest_audit.pass_wakeup.set()
        heartbeat.join(timeout=2)


def _run_configuration_test(
    backend_url: str, token: str, worker_id: str, job: dict[str, Any]
) -> None:
    started = time.perf_counter()
    status = "FAILED"
    message = "Agent configuration test failed"
    try:
        budgets = job.get("budgets") or {}
        runtime = job.get("runtime") if isinstance(job.get("runtime"), dict) else {}
        runtime_type = str(runtime.get("runtimeType") or DEFAULT_RUNTIME).upper()
        with tempfile.TemporaryDirectory(prefix="agent-config-test-") as temporary_name:
            worktree = Path(temporary_name)
            (worktree / "healthcheck.txt").write_text("agent_review_healthcheck=true\n", encoding="utf-8")
            synthetic_case = {
                    "id": "configuration-test",
                    "title": "Agent Review configuration test; submit an empty review",
                    "baseRef": "none",
                    "commitSha": "none",
                    "changedFiles": ["healthcheck.txt"],
                    "diff": "+agent_review_healthcheck=true",
                    "diffMode": "INLINE",
                    "baselineContext": "No production source is included in this configuration test.",
                    "reviewInstructions": "This is a connectivity test. Report no findings and submit the Review Card.",
                    "targetFinding": {"filePath": "healthcheck.txt", "startLine": 1, "endLine": 1},
                }
            runner_type = str(runtime.get("runnerType") or "").upper()
            if runner_type == ANTHROPIC_MESSAGES_RUNNER:
                endpoint = f"{str(runtime.get('baseUrl') or '').rstrip('/')}/messages"
                summary = AnthropicMessagesAgentRunner(
                    HttpxAnthropicMessagesTransport(
                        endpoint,
                        str(runtime.get("apiKey") or ""),
                        verify_tls=_custom_tls_verify(runtime),
                    ),
                    _anthropic_runner_config_from_budgets(
                        budgets,
                        model=str(runtime.get("model") or "synthetic-anthropic-model"),
                    ),
                ).run(synthetic_case, worktree)
            elif runner_type == OPENAI_CHAT_RUNNER:
                endpoint = (
                    f"{str(runtime.get('baseUrl') or '').rstrip('/')}/chat/completions"
                )
                summary = OpenAIChatCompletionsAgentRunner(
                    HttpxChatCompletionsTransport(
                        endpoint,
                        str(runtime.get("apiKey") or ""),
                        verify_tls=_custom_tls_verify(runtime),
                    ),
                    _chat_runner_config_from_budgets(
                        budgets,
                        model=str(runtime.get("model") or "synthetic-chat-model"),
                    ),
                ).run(synthetic_case, worktree)
            elif runner_type == OPENAI_RESPONSES_RUNNER or runtime_type == CUSTOM_RUNTIME:
                endpoint = f"{str(runtime.get('baseUrl') or '').rstrip('/')}/responses"
                summary = OpenAIResponsesAgentRunner(
                    HttpxResponsesTransport(
                        endpoint,
                        str(runtime.get("apiKey") or ""),
                        verify_tls=_custom_tls_verify(runtime),
                    ),
                    _responses_runner_config_from_budgets(
                        budgets,
                        model=str(runtime.get("model") or "gpt-5.6-sol"),
                        reasoning_effort=str(runtime.get("reasoningEffort") or "high"),
                    ),
                ).run(synthetic_case, worktree)
            elif runner_type == CLAUDE_CODE_RUNNER or runtime_type == DEFAULT_RUNTIME:
                summary = run_agent_candidate(
                    synthetic_case,
                    worktree,
                    str(runtime.get("apiKey") or job.get("apiKey") or ""),
                    _runner_config_from_budgets(budgets, runtime=runtime),
                )
            else:
                raise ValueError("unsupported Agent runtime")
        status = "SUCCESS" if summary.get("status") == "SUCCESS" else "FAILED"
        if status == "SUCCESS":
            message = (
                "Anthropic Messages Agent + read-only tools connectivity succeeded"
                if runner_type == ANTHROPIC_MESSAGES_RUNNER
                else "OpenAI Chat Completions Agent + read-only tools connectivity succeeded"
                if runner_type == OPENAI_CHAT_RUNNER
                else "OpenAI Responses Agent + read-only tools connectivity succeeded"
                if runner_type == OPENAI_RESPONSES_RUNNER
                or runtime_type == CUSTOM_RUNTIME
                else "Claude Code + DeepSeek + read-only MCP connectivity succeeded"
            )
        else:
            message = str(summary.get("errorCode") or message)
    except Exception as exception:
        message = _failure_message(
            "AGENT_INVALID_BUDGET_CONFIG"
            if isinstance(exception, AgentBudgetValidationError)
            else "AGENT_WORKER_ERROR"
        )
    _post(
        backend_url,
        token,
        "/internal/agent-review/configuration-test/complete",
        {
            "workerId": worker_id,
            "requestId": job["requestId"],
            "status": status,
            "message": message,
            "durationMs": int((time.perf_counter() - started) * 1000),
        },
    )


def _worker_heartbeat_loop(
    backend_url: str,
    token: str,
    worker_id: str,
    stop: Event,
    activity: _WorkerActivityState,
    wake: Event | None = None,
) -> None:
    sampler = WorkerResourceSampler()
    while True:
        try:
            sample = sampler.sample()
        except Exception:
            sample = None
        try:
            _post(
                backend_url,
                token,
                "/internal/agent-review/workers/heartbeat",
                {
                    "workerId": worker_id,
                    "workerVersion": WORKER_VERSION,
                    "cliVersion": CLI_VERSION,
                    "capabilities": WORKER_CAPABILITIES,
                    "responsesRunnerVersion": RESPONSES_RUNNER_VERSION,
                    **({"resourceSample": sample} if sample is not None else {}),
                    **activity.snapshot(),
                },
            )
        except Exception:
            pass
        if wake is None:
            if stop.wait(15):
                return
        else:
            wake.wait(15)
            wake.clear()
            if stop.is_set():
                return


def _heartbeat_loop(
    backend_url: str,
    token: str,
    worker_id: str,
    job_id: int,
    claim_attempt: int,
    stop: Event,
    cancelled: Event,
    latest_audit: _LatestAuditSnapshot,
) -> None:
    heartbeat_sequence = 0
    while True:
        latest_audit.pass_wakeup.clear()
        try:
            payload: dict[str, Any] = {
                "workerId": worker_id,
                "claimAttempt": claim_attempt,
                "heartbeatSequence": heartbeat_sequence,
            }
            summary = latest_audit.summary_snapshot(pass_limit=16)
            if summary:
                payload["runSummary"] = summary
            response = _post(
                backend_url,
                token,
                f"/internal/agent-review/jobs/{job_id}/heartbeat",
                payload,
            )
            data = response.get("data") or {}
            if data.get("groupPassProgressAccepted"):
                latest_audit.acknowledge_group_passes(summary.get("groupPassProgress", []))
            if bool(data.get("cancelRequested")):
                cancelled.set()
        except Exception:
            pass
        heartbeat_sequence += 1
        if stop.wait(2):
            return
        latest_audit.pass_wakeup.wait(13)
        if stop.is_set():
            return


def _resolve_worktree(root: Path, relative: str) -> Path:
    if not relative or Path(relative).is_absolute():
        raise ValueError("worktree must be a relative path")
    resolved = (root / relative).resolve(strict=True)
    resolved.relative_to(root)
    if not resolved.is_dir():
        raise ValueError("worktree is unavailable")
    return resolved


def _post(base_url: str, token: str, path: str, payload: dict[str, Any]) -> dict[str, Any]:
    request = Request(
        base_url + path,
        data=json.dumps(payload, ensure_ascii=False).encode("utf-8"),
        headers={"Content-Type": "application/json", "X-Agent-Worker-Token": token},
        method="POST",
    )
    with urlopen(request, timeout=30) as response:
        value = json.loads(response.read().decode("utf-8"))
    return value if isinstance(value, dict) else {}


def _healthcheck(backend_url: str, worker_id: str) -> int:
    try:
        settings = _fetch_agent_settings(backend_url)
        pool = settings.get("workerPool")
        if not isinstance(pool, dict):
            return 1
        nodes = pool.get("nodes")
        if not isinstance(nodes, list):
            return 1
        matched = next(
            (
                node
                for node in nodes
                if isinstance(node, dict) and node.get("workerId") == worker_id
            ),
            None,
        )
    except Exception:
        return 1
    return 0 if matched and matched.get("online") is True else 1


def _fetch_agent_settings(backend_url: str) -> dict[str, Any]:
    request = Request(
        backend_url.rstrip("/") + "/api/code-quality-reviews/agent-settings",
        method="GET",
    )
    with urlopen(request, timeout=5) as response:
        value = json.loads(response.read().decode("utf-8"))
    data = value.get("data") if isinstance(value, dict) else None
    return data if isinstance(data, dict) else {}


def _required_env(name: str) -> str:
    value = os.getenv(name)
    if not value:
        raise ValueError(f"{name} is required")
    return value


def _resolve_worker_id() -> str:
    explicit = str(os.getenv("AGENT_REVIEW_WORKER_ID") or "").strip()
    if explicit:
        worker_id = explicit
    else:
        prefix = str(
            os.getenv("AGENT_REVIEW_WORKER_ID_PREFIX") or "agent-worker"
        ).strip() or "agent-worker"
        hostname = socket.gethostname().strip()
        worker_id = f"{prefix}-{hostname}"
    if not re.fullmatch(r"[A-Za-z0-9._-]{1,128}", worker_id):
        raise ValueError(
            "Agent Review Worker ID must contain only letters, numbers, dot, "
            "underscore, or hyphen and be at most 128 characters"
        )
    return worker_id


def _failure_message(error_code: str) -> str:
    if error_code == "AGENT_CUSTOM_NETWORK_ERROR":
        return "模型中转请求失败，未能完成分组审查"
    if error_code == "AGENT_INVALID_BUDGET_CONFIG":
        return "Agent Review rejected an invalid runtime budget contract"
    if error_code == "AGENT_MAX_TURNS_EXCEEDED":
        return "Agent Review reached the turn budget before submitting a Review Card"
    if error_code == "AGENT_CONTEXT_LIMIT_EXCEEDED":
        return "Agent Review could not fit the input context after compression"
    if error_code == "AGENT_MR_DIFF_UNAVAILABLE":
        return "The diff from the original commits is unavailable for one or more required files"
    if error_code == "AGENT_MR_DIFF_TOO_LARGE":
        return "The diff from the original commits exceeded the material limit for one or more required files"
    if error_code == "AGENT_MR_WORKTREE_MISMATCH":
        return "The review worktree does not match the frozen head commit"
    if error_code == "AGENT_REVIEW_SCHEMA_RETRY_EXHAUSTED":
        return "Review Card schema repair attempts reached the safety limit"
    if error_code == "AGENT_CLI_FAILED":
        return "Claude CLI exited with a non-zero status before submitting a Review Card"
    if error_code == "AGENT_WORKER_ERROR":
        return "Agent Worker failed before a valid Review Card could be submitted"
    if error_code == "AGENT_GROUP_TOKEN_BUDGET":
        return "The configured Agent token budget stopped review before all groups completed"
    if error_code in {"AGENT_GROUP_CARD_INVALID", "AGENT_GROUP_INCOMPLETE"}:
        return "Grouped Agent Review did not produce a valid card covering all required files"
    return "Agent Review did not produce a valid submitted Review Card"


def _runner_config_from_budgets(
    value: Any,
    *,
    runtime: dict[str, Any] | None = None,
) -> RunnerConfig:
    budgets = validate_agent_budgets(value)
    runtime = runtime or {}
    return RunnerConfig(
        timeout_seconds=budgets["timeoutSeconds"],
        max_turns=budgets["maxTurns"],
        max_tool_calls=budgets["maxToolCalls"],
        max_source_bytes=budgets["maxSourceBytes"],
        inline_diff_bytes=budgets["inlineDiffBytes"],
        max_evidence_calls=budgets["maxEvidenceCalls"],
        converge_at_calls=budgets["convergeAtCalls"],
        submit_by_turn=budgets["submitByTurn"],
        base_url=str(runtime.get("baseUrl") or "https://api.deepseek.com/anthropic"),
        model=str(runtime.get("model") or "deepseek-v4-pro[1m]"),
        reasoning_effort=str(runtime.get("reasoningEffort") or "high"),
        tls_verify=_custom_tls_verify(runtime),
    )


def _custom_tls_verify(runtime: dict[str, Any]) -> bool:
    """Only an explicit JSON false disables certificate verification."""
    return runtime.get("tlsVerify") is not False


def _responses_runner_config_from_budgets(
    value: Any,
    *,
    model: str,
    reasoning_effort: str,
    max_retries: int | None = None,
    retry_wait_seconds: int | None = None,
) -> ResponsesRunnerConfig:
    return ResponsesRunnerConfig.from_budgets(
        validate_agent_budgets(value),
        model=model,
        reasoning_effort=reasoning_effort,
        max_retries=max_retries,
        retry_wait_seconds=retry_wait_seconds,
    )


def _chat_runner_config_from_budgets(
    value: Any,
    *,
    model: str,
    max_retries: int | None = None,
    retry_wait_seconds: int | None = None,
) -> ChatCompletionsRunnerConfig:
    return ChatCompletionsRunnerConfig.from_budgets(
        validate_agent_budgets(value),
        model=model,
        max_retries=max_retries,
        retry_wait_seconds=retry_wait_seconds,
    )


def _anthropic_runner_config_from_budgets(
    value: Any,
    *,
    model: str,
    max_retries: int | None = None,
    retry_wait_seconds: int | None = None,
) -> AnthropicMessagesRunnerConfig:
    return AnthropicMessagesRunnerConfig.from_budgets(
        validate_agent_budgets(value),
        model=model,
        max_retries=max_retries,
        retry_wait_seconds=retry_wait_seconds,
    )


def _run_openai_review(
    runner: GroupedRunner,
    case: dict[str, Any],
    worktree: Path,
    cancelled: Event,
    latest_audit: _LatestAuditSnapshot,
    review_progress: AgentReviewProgress,
    *,
    runner_version: str | None = None,
    workspace_root: Path | None = None,
) -> dict[str, Any]:
    normalize = (
        _normalize_responses_summary
        if isinstance(runner, OpenAIResponsesAgentRunner)
        else _normalize_chat_summary
    )
    options = case.get("groupedReview")
    context_review = runner_version in CONTEXT_REVIEW_RUNNER_VERSIONS
    unified = context_review or runner_version == UNIFIED_REVIEW_RUNNER_VERSION
    if not unified and not isinstance(options, dict):
        return normalize(runner.run(
            case, worktree, cancel_event=cancelled, progress_callback=review_progress,
        ))
    version = runner_version if unified else GROUPED_REVIEW_RUNNER_VERSION
    if not unified and "effort" in options:
        version = GROUPED_CHAT_RUNNER_VERSION
        options = {**options, "maxPasses": EFFORT_PASSES[options["effort"]]}
        del options["effort"]
    settings = ContextReviewSettings if context_review else GroupedReviewSettings
    result = run_grouped_review(
        runner, case, worktree, settings.model_validate(options),
        cancel_event=cancelled, progress=latest_audit.update_groups, unified=unified,
        on_pass_progress=latest_audit.update_group_pass if context_review else None,
        fixed_mr_diff=case["fixedMrDiff"] if runner_version in FIXED_DIFF_REVIEW_RUNNER_VERSIONS else None,
        workspace_root=workspace_root,
        allow_partial=runner_version in (PARTIAL_DIFF_REVIEW_RUNNER_VERSION, LOCAL_GIT_REVIEW_RUNNER_VERSION),
        local_git=runner_version == LOCAL_GIT_REVIEW_RUNNER_VERSION,
    )
    return {**normalize(result), "runnerVersion": version}


def _normalize_responses_summary(value: dict[str, Any]) -> dict[str, Any]:
    result = dict(value)
    card = result.pop("card", None)
    audit = result.pop("toolAudit", None)
    if isinstance(card, dict):
        result["reviewCard"] = card
    if isinstance(audit, dict):
        result["audit"] = audit
    result["runnerVersion"] = RESPONSES_RUNNER_VERSION
    result["cliVersion"] = None
    return result


def _normalize_chat_summary(value: dict[str, Any]) -> dict[str, Any]:
    result = dict(value)
    card = result.pop("card", None)
    audit = result.pop("toolAudit", None)
    if isinstance(card, dict):
        result["reviewCard"] = card
    if isinstance(audit, dict):
        result["audit"] = audit
    result["runnerVersion"] = CHAT_COMPLETIONS_RUNNER_VERSION
    result["cliVersion"] = None
    return result


def _normalize_anthropic_summary(value: dict[str, Any]) -> dict[str, Any]:
    result = dict(value)
    card = result.pop("card", None)
    audit = result.pop("toolAudit", None)
    if isinstance(card, dict):
        result["reviewCard"] = card
    if isinstance(audit, dict):
        result["audit"] = audit
    result["runnerVersion"] = ANTHROPIC_MESSAGES_RUNNER_VERSION
    result["cliVersion"] = None
    return result


def _safe_exception_location(exception: Exception) -> str:
    frames = traceback.extract_tb(exception.__traceback__)
    if not frames:
        return "unknown"
    frame = frames[-1]
    return f"{Path(frame.filename).name}:{frame.lineno}:{frame.name}"


if __name__ == "__main__":
    raise SystemExit(main())
