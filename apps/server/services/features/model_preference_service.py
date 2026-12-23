"""Account-owned model connection preferences.

The model endpoint stores only an encrypted API key. A masked hint is returned
to the browser so editing the rest of a connection does not require revealing
the credential again.
"""

from __future__ import annotations

import base64
import hashlib
import os
import secrets
from dataclasses import replace
from pathlib import Path
from typing import Any
from urllib.parse import urlparse
from uuid import uuid4

from cryptography.fernet import Fernet, InvalidToken
from pydantic import BaseModel, Field
from sqlmodel import Session, select

from agent.core import llm_providers
from core.error_codes import ErrorCode
from core.error_handler import APIException
from models import UserPreference
from services.features.model_transport import local_endpoint_allowed


def _fernet() -> Fernet:
    # Never encrypt credentials with the auth module's randomly generated
    # development fallback. That value changes after a restart and would make
    # saved credentials unrecoverable. Deployments may use a dedicated key or
    # their stable JWT signing key.
    secret = (os.getenv("MODEL_CREDENTIALS_ENCRYPTION_KEY") or os.getenv("JWT_SECRET_KEY") or "").strip()
    if not secret:
        environment = os.getenv("ENVIRONMENT", "development").strip().lower()
        if environment in {"production", "staging"}:
            raise RuntimeError("Set MODEL_CREDENTIALS_ENCRYPTION_KEY or a stable JWT_SECRET_KEY of at least 32 characters")
        secret = _load_or_create_development_key()
    if len(secret) < 32:
        raise RuntimeError("MODEL_CREDENTIALS_ENCRYPTION_KEY or a stable JWT_SECRET_KEY of at least 32 characters is required")
    digest = hashlib.sha256(secret.encode("utf-8")).digest()
    return Fernet(base64.urlsafe_b64encode(digest))


def _load_or_create_development_key() -> str:
    app_data = os.getenv("LOCALAPPDATA")
    config_root = Path(app_data) if app_data else Path.home() / ".config"
    key_path = config_root / "Zheye" / "secrets" / "model-api-key.key"
    key_path.parent.mkdir(parents=True, exist_ok=True)
    try:
        descriptor = os.open(key_path, os.O_WRONLY | os.O_CREAT | os.O_EXCL, 0o600)
    except FileExistsError:
        return key_path.read_text(encoding="ascii").strip()
    secret = secrets.token_urlsafe(48)
    with os.fdopen(descriptor, "w", encoding="ascii") as file:
        file.write(secret)
        file.flush()
        os.fsync(file.fileno())
    return secret


def encrypt_api_key(value: str) -> str:
    return _fernet().encrypt(value.encode("utf-8")).decode("ascii")


def decrypt_api_key(value: str | None) -> str | None:
    if not value:
        return None
    try:
        return _fernet().decrypt(value.encode("ascii")).decode("utf-8")
    except (InvalidToken, UnicodeDecodeError, ValueError):
        return None


def validate_base_url(value: str) -> str:
    cleaned = value.strip().rstrip("/")
    parsed = urlparse(cleaned)
    if (
        parsed.scheme not in {"http", "https"}
        or not parsed.hostname
        or parsed.username is not None
        or parsed.password is not None
        or parsed.query or parsed.fragment or parsed.params
        or "\\" in cleaned
        or any(char.isspace() for char in cleaned)
        or parsed.port == 0
        or (parsed.scheme == "http" and not local_endpoint_allowed(cleaned))
    ):
        raise ValueError("Use a public HTTPS base URL without credentials, query or fragment.")
    return cleaned


def api_key_hint(value: str) -> str:
    cleaned = value.strip()
    if len(cleaned) <= 8:
        return "••••"
    return f"{cleaned[:4]}…{cleaned[-4:]}"


def get_or_create(session: Session, user_id: str) -> UserPreference:
    preference = session.exec(
        select(UserPreference).where(UserPreference.user_id == user_id).with_for_update()
        .execution_options(populate_existing=True)
    ).first()
    if preference is None:
        preference = UserPreference(user_id=user_id)
        session.add(preference)
        session.flush()
    return preference


class Capabilities(BaseModel):
    supports_vision: bool = False
    supports_tools: bool = False
    context_window: int | None = None
    reasoning_efforts: tuple[str, ...] = ()


# Exact protocol IDs only. A gateway alias has no inferred reasoning controls.
_GPT4O = Capabilities(supports_vision=True, supports_tools=True, context_window=128_000)
_GPT41 = _GPT4O.model_copy(update={"context_window": 1_047_576})
_GPT5 = Capabilities(
    supports_vision=True, supports_tools=True, context_window=400_000,
    reasoning_efforts=("minimal", "low", "medium", "high"),
)
_O3 = Capabilities(
    supports_vision=True, supports_tools=True, context_window=200_000,
    reasoning_efforts=("low", "medium", "high"),
)
_KNOWN = {
    "gpt-4o": _GPT4O, "gpt-4o-mini": _GPT4O,
    "gpt-4.1": _GPT41, "gpt-4.1-mini": _GPT41, "gpt-4.1-nano": _GPT41,
    "gpt-5": _GPT5, "gpt-5-mini": _GPT5, "gpt-5-nano": _GPT5,
    "o3": _O3, "o4-mini": _O3,
    "deepseek-flash": Capabilities(
        supports_tools=True, context_window=1_000_000, reasoning_efforts=("high", "max")
    ),
    "MiniMax-M3.1-Flash": Capabilities(
        supports_tools=True, context_window=1_000_000,
        reasoning_efforts=("low", "medium", "high", "xhigh", "max"),
    ),
}


class CapabilityOverrides(BaseModel):
    supports_tools: bool | None = None
    supports_vision: bool | None = None
    context_window: int | None = None


class SavedProfile(CapabilityOverrides):
    id: str
    provider: str
    base_url: str
    model: str
    key_ciphertext: str | None = Field(default=None, repr=False)
    key_hint: str | None = None
    available_models: list[str] = Field(default_factory=list)
    overrides: dict[str, CapabilityOverrides] = Field(default_factory=dict)

    def capabilities(self, model: str) -> Capabilities:
        defaults = _KNOWN.get(model, Capabilities())
        custom = self if model == self.model else self.overrides.get(model)
        if custom is None:
            return defaults
        overrides = custom.model_dump(include=set(CapabilityOverrides.model_fields), exclude_none=True)
        return defaults.model_copy(update=overrides)


class ModelOption(Capabilities):
    available_models: dict[str, Capabilities] = Field(default_factory=dict)
    id: str
    provider: str
    model: str
    base_url: str | None = None
    api_key_set: bool
    api_key_hint: str | None = None


def invalid_model(detail: str) -> APIException:
    return APIException(error_code=ErrorCode.VALIDATION_ERROR, status_code=422, detail=detail)


def saved_profiles(preference: UserPreference | None) -> list[SavedProfile]:
    if not preference:
        return []
    if preference.model_catalog:
        return [SavedProfile.model_validate(entry) for entry in preference.model_catalog]
    if preference.model_name and preference.model_provider and preference.model_base_url:
        return [SavedProfile(
            id="legacy", provider=preference.model_provider, model=preference.model_name,
            base_url=preference.model_base_url, key_ciphertext=preference.model_api_key_ciphertext,
            key_hint=preference.model_api_key_hint,
        )]
    return []


def hosted_capabilities(provider: llm_providers.ModelProvider) -> Capabilities:
    capabilities = _KNOWN.get(provider.model, Capabilities(supports_tools=provider.supports_tools))
    efforts = tuple(value for value in capabilities.reasoning_efforts if value in provider.kind.reasoning_efforts)
    return capabilities.model_copy(update={"reasoning_efforts": efforts})


def model_options(preference: UserPreference | None) -> tuple[list[ModelOption], list[ModelOption]]:
    custom = [
        ModelOption(
            id=profile.id, provider=profile.provider, model=profile.model, base_url=profile.base_url,
            api_key_set=bool(profile.key_ciphertext), api_key_hint=profile.key_hint,
            available_models={model: profile.capabilities(model) for model in profile.available_models},
            **profile.capabilities(profile.model).model_dump(),
        )
        for profile in saved_profiles(preference)
    ]
    try:
        configured = llm_providers.configured_providers()
    except ValueError:
        configured = []
    deployed = [
        ModelOption(
            id=f"hosted-{provider.slot}", provider=provider.name, model=provider.model,
            api_key_set=True, **hosted_capabilities(provider).model_dump(),
        )
        for provider in configured if not provider.user_owned
    ]
    return custom, deployed


def store_profiles(preference: UserPreference, profiles: list[SavedProfile]) -> None:
    from config.datetime_utils import utcnow

    current = profiles[0] if profiles else None
    preference.model_catalog = [profile.model_dump() for profile in profiles]
    preference.model_provider = current.provider if current else None
    preference.model_name = current.model if current else None
    preference.model_base_url = current.base_url if current else None
    preference.model_api_key_ciphertext = current.key_ciphertext if current else None
    preference.model_api_key_hint = current.key_hint if current else None
    preference.updated_at = utcnow()


def profile_for_edit(profiles: list[SavedProfile], connection_id: str | None) -> SavedProfile | None:
    if connection_id == "new":
        return None
    if connection_id is None:
        return profiles[0] if profiles else None
    for profile in profiles:
        if profile.id == connection_id:
            return profile
    raise invalid_model("模型配置已变更，请刷新后重新选择。")


def refresh_models(session: Session, user_id: str, connection_id: str, models: list[str]) -> None:
    preference = get_or_create(session, user_id)
    profiles = saved_profiles(preference)
    current = profile_for_edit(profiles, connection_id)
    if current is None:
        raise invalid_model("该连接已不存在。")
    current.available_models = models
    current.overrides = {name: current.overrides[name] for name in models if name in current.overrides}
    store_profiles(preference, profiles)
    session.commit()


def save_profile(preference: UserPreference, request: Any, base_url: str, provider: str, model: str) -> None:
    profiles = saved_profiles(preference)
    current = profile_for_edit(profiles, request.connection_id)
    if current is None and len(profiles) >= 50:
        raise invalid_model("最多保存 50 个模型，请删除不用的配置。")
    key_ciphertext = current.key_ciphertext if current else None
    hint = current.key_hint if current else None
    if request.clear_api_key:
        key_ciphertext = hint = None
    elif request.api_key is not None:
        key = request.api_key.strip()
        if not key or not key.isascii() or not key.isprintable():
            raise invalid_model("API Key 无效。")
        key_ciphertext, hint = encrypt_api_key(key), api_key_hint(key)
    elif current and current.base_url != base_url and key_ciphertext:
        raise invalid_model("接口地址已变更，请重新输入 API Key 或清除原密钥。")
    models = request.available_models
    if models is None and current and key_ciphertext == current.key_ciphertext and base_url == current.base_url:
        models = current.available_models
    if any(not name.strip() or len(name) > 200 for name in models or []):
        raise invalid_model("无效的模型 ID。")
    models = list(dict.fromkeys(name.strip() for name in models or []))
    overrides = {}
    if current and key_ciphertext == current.key_ciphertext and current.base_url == base_url:
        overrides = {name: current.overrides[name] for name in models if name in current.overrides and name != model}
        if current.model in models and current.model != model:
            previous = current.model_dump(include=set(CapabilityOverrides.model_fields), exclude_none=True)
            if previous:
                overrides[current.model] = CapabilityOverrides(**previous)
    # Replacing a configuration invalidates stale picker identities in other tabs.
    updated = SavedProfile(
        id=uuid4().hex, provider=provider, base_url=base_url, model=model,
        key_ciphertext=key_ciphertext, key_hint=hint,
        supports_tools=request.supports_tools, supports_vision=request.supports_vision,
        context_window=request.context_window,
        available_models=models, overrides=overrides,
    )
    store_profiles(preference, [updated, *(profile for profile in profiles if profile is not current)])


def resolve_selection(
    preference: UserPreference | None, metadata: dict[str, Any] | None, *, session_id: str | None = None
) -> llm_providers.ModelProvider | None:
    data = metadata or {}
    connection_id = data.get("model_connection_id")
    requested = data.get("model")
    effort = data.get("reasoning_effort")
    if connection_id is not None and (not isinstance(connection_id, str) or not connection_id):
        raise invalid_model("模型连接无效。")
    if connection_id and connection_id.startswith("hosted-"):
        try:
            providers = llm_providers.configured_providers(routing_key=session_id)
        except ValueError:
            providers = []
        target = next((p for p in providers if f"hosted-{p.slot}" == connection_id and not p.user_owned), None)
        if not target or target.model != requested or data.get("model_provider", target.name) != target.name:
            raise invalid_model("服务端模型已变更，请重新选择。")
        caps = hosted_capabilities(target)
        if effort is not None and effort not in caps.reasoning_efforts:
            raise invalid_model("该模型不支持所选推理强度。")
        return replace(
            target, requested_effort=effort, context_window=caps.context_window,
            supports_vision=caps.supports_vision, supports_tools=caps.supports_tools,
        )
    profile = profile_for_edit(saved_profiles(preference), connection_id)
    if not profile:
        if connection_id is not None or requested is not None or effort is not None:
            raise invalid_model("请先配置模型。")
        return None
    model = profile.model if requested is None else requested
    if model != profile.model and (not connection_id or model not in profile.available_models):
        raise invalid_model("配置与所选模型不匹配，请重新选择。")
    if data.get("model_provider", profile.provider) != profile.provider:
        raise invalid_model("所选服务商与配置不匹配。")
    caps = profile.capabilities(model)
    if effort is not None and effort not in caps.reasoning_efforts:
        raise invalid_model("该模型不支持所选推理强度。")
    try:
        base_url = validate_base_url(profile.base_url)
        key = decrypt_api_key(profile.key_ciphertext)
    except (ValueError, RuntimeError) as exc:
        raise invalid_model("请检查模型地址与密钥配置。") from exc
    if not key:
        raise invalid_model("缺少可用的 API Key，请在模型配置中重新填写。")
    return llm_providers.user_model_provider(
        provider=profile.provider, model=model, api_key=key, base_url=base_url,
        supports_tools=caps.supports_tools, supports_vision=caps.supports_vision,
        context_window=caps.context_window, reasoning_effort=effort, connection_id=profile.id,
    )
