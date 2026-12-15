"""Worker transport for the Responses API's server-sent events."""

import asyncio
import json
from threading import Event
from typing import Any

import httpx

from app.agent_review_spike.responses_runner import (
    HttpxResponsesTransport as JsonResponsesTransport,
    ResponsesAgentError,
    ResponsesTransportError,
    _validate_response,
)


class HttpxResponsesTransport(JsonResponsesTransport):
    def __init__(
        self, endpoint_url: str, api_key: str, *, verify_tls: bool = True, cancel_event: Event | None = None,
    ) -> None:
        super().__init__(endpoint_url, api_key, verify_tls=verify_tls)
        self.cancel_event = cancel_event

    def create(self, payload: dict[str, Any], timeout_seconds: float) -> dict[str, Any]:
        # Each synchronous Worker call owns its stream, including concurrent group requests.
        self._check_cancelled()
        return asyncio.run(self._request(payload, timeout_seconds))

    async def _request(self, payload: dict[str, Any], timeout: float) -> dict[str, Any]:
        try:
            # HTTPX read timeout alone resets on every heartbeat.
            async with asyncio.timeout(timeout), httpx.AsyncClient(verify=self.verify_tls, timeout=timeout) as client:
                async with client.stream(
                    "POST", self.endpoint_url, json={**payload, "stream": True},
                    headers={**self.request_headers(), "Accept": "text/event-stream, application/json"},
                ) as response:
                    if response.status_code >= 400:
                        raise ResponsesTransportError(status_code=response.status_code)
                    media_type = response.headers.get("content-type", "").partition(";")[0].strip().lower()
                    if media_type == "text/event-stream":
                        value = await self._completed_event(response)
                    else:
                        # Some compatible gateways ignore stream and return a full JSON response.
                        value = json.loads(await response.aread())
                    self._check_cancelled()
                    _validate_response(value)
                    return value
        except (TimeoutError, httpx.TransportError) as exception:
            raise ResponsesTransportError() from exception
        except (ValueError, RecursionError):
            raise ResponsesAgentError("AGENT_RESPONSES_PROTOCOL_INVALID") from None

    async def _completed_event(self, response: httpx.Response) -> dict[str, Any]:
        data_lines: list[str] = []
        async for line in response.aiter_lines():
            self._check_cancelled()
            if line:
                field, _, value = line.partition(":")
                if field == "data":
                    data_lines.append(value.removeprefix(" "))
                continue
            if not data_lines:
                continue
            data = "\n".join(data_lines)
            data_lines.clear()
            if data == "[DONE]":
                break
            event = json.loads(data)
            if not isinstance(event, dict) or not isinstance(event.get("type"), str):
                raise ResponsesAgentError("AGENT_RESPONSES_PROTOCOL_INVALID")
            if event["type"] == "response.completed":
                if not isinstance(event.get("response"), dict):
                    raise ResponsesAgentError("AGENT_RESPONSES_PROTOCOL_INVALID")
                return event["response"]
            if event["type"] in {"response.failed", "error"}:
                details = event
                if isinstance(event.get("response"), dict):
                    details = event["response"].get("error")
                code = details.get("code") if isinstance(details, dict) else None
                if code == "server_error":
                    raise ResponsesTransportError(status_code=500)
                if code == "rate_limit_exceeded":
                    raise ResponsesTransportError(status_code=429)
                raise ResponsesAgentError("AGENT_RESPONSES_PROTOCOL_INVALID")
            if event["type"] == "response.incomplete":
                raise ResponsesAgentError("AGENT_RESPONSES_PROTOCOL_INVALID")
        # No completed response: the caller may retry, but no partial tools have run.
        raise ResponsesTransportError()

    def _check_cancelled(self) -> None:
        if self.cancel_event is not None and self.cancel_event.is_set():
            raise ResponsesAgentError("AGENT_CANCELLED")
