from typing import Literal

from pydantic import BaseModel, ConfigDict, Field, field_validator, model_validator

from app.core.errors import AppError


ReasoningEffort = Literal["low", "medium", "high"]
ReviewType = Literal["AGENT"]
ReviewModelConnectionProtocol = Literal[
    "ANTHROPIC_COMPATIBLE",
    "OPENAI_RESPONSES",
    "OPENAI_CHAT_COMPLETIONS",
    "ANTHROPIC_MESSAGES",
]


class UpdateReviewSettingsRequest(BaseModel):
    model_config = ConfigDict(extra="allow")


class CreateReviewProfileRequest(BaseModel):
    model_config = ConfigDict(populate_by_name=True, extra="forbid")

    source_profile_code: str = Field(alias="sourceProfileCode", min_length=1, max_length=64)
    profile_code: str = Field(alias="profileCode", pattern=r"^[A-Za-z][A-Za-z0-9_-]{0,63}$")
    profile_name: str = Field(alias="profileName", min_length=1, max_length=128)

    @field_validator("source_profile_code", "profile_code", "profile_name", mode="before")
    @classmethod
    def normalize_required_text(cls, value: object) -> object:
        return value.strip() if isinstance(value, str) else value


class UpdateReviewProfileRequest(BaseModel):
    # Preserve the existing update endpoint's other configuration fields.
    model_config = ConfigDict(populate_by_name=True, extra="allow")

    profile_name: str | None = Field(default=None, alias="profileName", min_length=1, max_length=128)
    review_instructions: str | None = Field(default=None, alias="reviewInstructions")
    provider_code: str | None = Field(default=None, alias="providerCode", max_length=64)
    model: str | None = Field(default=None, max_length=128)

    @field_validator("profile_name", mode="before")
    @classmethod
    def normalize_profile_name(cls, value: object) -> object:
        return value.strip() if isinstance(value, str) else value

    @field_validator("provider_code", "model", mode="before")
    @classmethod
    def normalize_optional_text(cls, value: object) -> object:
        return (value.strip() or None) if isinstance(value, str) else value

    @model_validator(mode="after")
    def validate_prompt_fields(self) -> "UpdateReviewProfileRequest":
        for name in ("profile_name", "review_instructions"):
            if name in self.model_fields_set and not str(getattr(self, name) or "").strip():
                raise ValueError(f"{name} must not be blank")
        if self.review_instructions is not None:
            if len(self.review_instructions.encode("utf-8")) > 65535:
                raise ValueError("reviewInstructions must not exceed 65535 UTF-8 bytes")
        return self


class ReviewModelPresetVariant(BaseModel):
    model_config = ConfigDict(populate_by_name=True)

    protocol: str
    base_url: str | None = Field(alias="baseUrl")
    models: list[str]
    default_model: str | None = Field(alias="defaultModel")
    reasoning_efforts: list[ReasoningEffort] = Field(alias="reasoningEfforts")
    default_reasoning_effort: ReasoningEffort | None = Field(alias="defaultReasoningEffort")


class ReviewModelPreset(BaseModel):
    model_config = ConfigDict(populate_by_name=True)

    preset_code: str = Field(alias="presetCode")
    review_type: ReviewType = Field(alias="reviewType")
    vendor_code: str = Field(alias="vendorCode")
    vendor_name: str = Field(alias="vendorName")
    custom: bool
    variants: list[ReviewModelPresetVariant]


class CreateReviewModelConnectionRequest(BaseModel):
    model_config = ConfigDict(populate_by_name=True, extra="forbid")

    review_type: ReviewType = Field(alias="reviewType")
    preset_code: str = Field(alias="presetCode", min_length=1, max_length=64)
    protocol: ReviewModelConnectionProtocol
    base_url: str = Field(alias="baseUrl", min_length=1, max_length=1024)
    model_name: str = Field(alias="model", min_length=1, max_length=128)
    reasoning_effort: ReasoningEffort | None = Field(
        default=None,
        alias="reasoningEffort",
    )
    api_key: str = Field(alias="apiKey", min_length=1, max_length=4096)
    tls_verify: bool = Field(default=True, alias="tlsVerify")

    @field_validator("review_type", mode="before")
    @classmethod
    def reject_retired_engine(cls, value: object) -> object:
        if isinstance(value, str) and value.strip().upper() == "STANDARD":
            raise AppError("STANDARD_REVIEW_RETIRED", "Standard Review 已退役，新增模型连接仅支持 Agent Review", 409)
        return value

    @field_validator("review_type", "preset_code", "protocol", mode="before")
    @classmethod
    def normalize_uppercase(cls, value: object) -> object:
        return value.strip().upper() if isinstance(value, str) else value

    @field_validator("base_url", "model_name", "api_key", mode="before")
    @classmethod
    def normalize_required_text(cls, value: object) -> object:
        return value.strip() if isinstance(value, str) else value

    @model_validator(mode="after")
    def validate_reasoning_effort(self) -> "CreateReviewModelConnectionRequest":
        supported = {"ANTHROPIC_COMPATIBLE", "OPENAI_RESPONSES"}
        if self.reasoning_effort is not None and self.protocol not in supported:
            raise ValueError(
                "reasoningEffort is only supported by ANTHROPIC_COMPATIBLE or OPENAI_RESPONSES"
            )
        return self
