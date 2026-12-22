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
from pathlib import Path
from urllib.parse import urlparse

from cryptography.fernet import Fernet, InvalidToken
from sqlmodel import Session

from models import UserPreference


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
    if parsed.scheme not in {"http", "https"} or not parsed.netloc or parsed.username or parsed.password:
        raise ValueError("base_url must be an http(s) URL without credentials")
    return cleaned


def api_key_hint(value: str) -> str:
    cleaned = value.strip()
    if len(cleaned) <= 8:
        return "••••"
    return f"{cleaned[:4]}…{cleaned[-4:]}"


def get_or_create(session: Session, user_id: str) -> UserPreference:
    preference = session.get(UserPreference, user_id)
    if preference is None:
        preference = UserPreference(user_id=user_id)
        session.add(preference)
        session.flush()
    return preference

