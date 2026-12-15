from __future__ import annotations

import hashlib
import json
from typing import Any, Literal

from pydantic import BaseModel, ConfigDict, Field, ValidationError, model_validator

from app.agent_review_spike.budgets import AGENT_BUDGET_LIMITS
from app.agent_review_spike.prompting import (
    agent_platform_instructions_v1, agent_platform_instructions_v2, agent_system_prompt,
)
from app.code_quality.prompt import (
    STANDARD_PLATFORM_INSTRUCTIONS_V1, STANDARD_PLATFORM_INSTRUCTIONS_V2, STANDARD_PLATFORM_INSTRUCTIONS_V3,
)
from app.review_severity import SeverityPolicy, apply_severity_policy


REVIEW_PLATFORM_PROMPT = "REVIEW_PLATFORM_PROMPT"
MAX_REVIEW_INPUT_BYTES = 10 * 1024 * 1024


class ReviewInputSource(BaseModel):
    model_config = ConfigDict(extra="ignore", strict=True)

    source: Literal[
        "PLATFORM_INSTRUCTIONS", "PROFILE", "PROJECT_POLICY", "PREFLIGHT", "MEMORY",
        "BASELINE_CONTEXT", "CHANGED_FILES", "DIFF", "CONTEXT_PACK",
    ]
    count: int | None = Field(default=None, ge=0, le=10_000)
    bytes: int | None = Field(default=None, ge=0, le=MAX_REVIEW_INPUT_BYTES)
    truncated: bool | None = None


class ReviewProfileInput(BaseModel):
    model_config = ConfigDict(extra="ignore", strict=True)

    code: str = Field(pattern=r"^[a-zA-Z0-9][a-zA-Z0-9_.-]{0,63}$")
    sha256: str | None = Field(default=None, pattern=r"^[a-f0-9]{64}$")
    bytes: int | None = Field(default=None, ge=0, le=MAX_REVIEW_INPUT_BYTES)


def review_profile_input(code: str | None, instructions: str | None) -> ReviewProfileInput | None:
    if not code:
        return None
    encoded = instructions.strip().encode("utf-8") if instructions is not None else None
    try:
        return ReviewProfileInput(
            code=code,
            sha256=hashlib.sha256(encoded).hexdigest() if encoded is not None else None,
            bytes=len(encoded) if encoded is not None else None,
        )
    except ValidationError:
        return None


class PlatformPromptMarker(BaseModel):
    model_config = ConfigDict(extra="ignore", strict=True)

    phase: Literal["REVIEW_PLATFORM_PROMPT"] = REVIEW_PLATFORM_PROMPT
    schemaVersion: Literal[1] = 1
    templateId: Literal[
        "STANDARD_SYSTEM_V1", "STANDARD_SYSTEM_V2", "STANDARD_SYSTEM_V3",
        "AGENT_SYSTEM_V1", "AGENT_SYSTEM_V2", "AGENT_SYSTEM_V3", "AGENT_SYSTEM_V4", "STANDARD_SYSTEM_V4",
    ]
    severityPolicy: SeverityPolicy | None = None
    agentPromptMode: Literal["CONTEXT", "CONTEXT_ANCHORS"] | None = None
    source: Literal["STANDARD_HTTP", "AGENT_HTTP", "CLAUDE_CLI_APPEND"]
    protocol: Literal[
        "OPENAI_RESPONSES", "OPENAI_CHAT_COMPLETIONS", "ANTHROPIC_MESSAGES",
        "ANTHROPIC_COMPATIBLE",
    ]
    submitByTurn: int | None = Field(
        default=None,
        ge=AGENT_BUDGET_LIMITS["submitByTurn"]["min"],
        le=AGENT_BUDGET_LIMITS["submitByTurn"]["max"],
    )
    effectiveEngine: Literal["STANDARD", "STANDARD_FALLBACK"] | None = None
    runId: int | None = Field(default=None, gt=0)
    claimAttempt: int | None = Field(default=None, gt=0)
    profile: ReviewProfileInput | None = None
    sourceSummaries: list[ReviewInputSource] | None = Field(default=None, max_length=8)
    requestBytes: int | None = Field(default=None, ge=0, le=MAX_REVIEW_INPUT_BYTES)

    @model_validator(mode="after")
    def validate_source(self) -> PlatformPromptMarker:
        if self.templateId.endswith("_V4") != (self.severityPolicy is not None):
            raise ValueError("Severity policy and template version must match")
        if self.agentPromptMode and (
            self.templateId not in {"AGENT_SYSTEM_V3", "AGENT_SYSTEM_V4"} or self.protocol not in {"OPENAI_RESPONSES", "OPENAI_CHAT_COMPLETIONS"}
        ):
            raise ValueError("Invalid context review prompt marker")
        if self.source == "STANDARD_HTTP":
            if (
                not self.templateId.startswith("STANDARD_SYSTEM_")
                or self.effectiveEngine is None
                or self.submitByTurn is not None
                or self.claimAttempt is not None
                or self.protocol == "ANTHROPIC_COMPATIBLE"
                or (self.effectiveEngine == "STANDARD" and self.runId is not None)
            ):
                raise ValueError("Invalid Standard prompt marker")
        elif (
            not self.templateId.startswith("AGENT_SYSTEM_")
            or self.submitByTurn is None
            or self.effectiveEngine is not None
            or (self.source == "CLAUDE_CLI_APPEND") != (self.protocol == "ANTHROPIC_COMPATIBLE")
            or (self.runId is None) != (self.claimAttempt is None)
        ):
            raise ValueError("Invalid Agent prompt marker")
        return self

    def detail(self) -> dict[str, Any]:
        return self.model_dump(exclude={"phase"}, exclude_none=True)


def public_platform_prompt_detail(raw_detail: str | None) -> str | None:
    try:
        value = json.loads(raw_detail or "null")
        if not isinstance(value, dict) or type(value.get("schemaVersion")) is not int:
            return None
        marker = PlatformPromptMarker.model_validate(value)
    except (ValidationError, ValueError, RecursionError):
        return None
    if marker.source == "STANDARD_HTTP":
        instructions = {
            "STANDARD_SYSTEM_V1": STANDARD_PLATFORM_INSTRUCTIONS_V1,
            "STANDARD_SYSTEM_V2": STANDARD_PLATFORM_INSTRUCTIONS_V2,
            "STANDARD_SYSTEM_V3": STANDARD_PLATFORM_INSTRUCTIONS_V3,
            "STANDARD_SYSTEM_V4": STANDARD_PLATFORM_INSTRUCTIONS_V3,
        }[marker.templateId]
    else:
        if marker.runId is None or marker.submitByTurn is None:
            return None
        if marker.templateId in {"AGENT_SYSTEM_V3", "AGENT_SYSTEM_V4"}:
            instructions = agent_system_prompt(
                {}, marker.submitByTurn, context_review=bool(marker.agentPromptMode),
                finding_anchors=marker.agentPromptMode == "CONTEXT_ANCHORS",
            )
        else:
            render = agent_platform_instructions_v2 if marker.templateId == "AGENT_SYSTEM_V2" else agent_platform_instructions_v1
            instructions = render(marker.submitByTurn)
    if marker.severityPolicy:
        instructions = apply_severity_policy(instructions, marker.severityPolicy.model_dump())
    return json.dumps(
        {**marker.detail(), "platformInstructions": instructions},
        ensure_ascii=False,
        separators=(",", ":"),
    )
