"""Account interface language: stored at sign-up, read after sign-in, updated when the user switches."""

from unittest.mock import AsyncMock

import pytest
from httpx import AsyncClient
from sqlmodel import select

from models import User
from services.core.auth_service import hash_password


async def _login_headers(client: AsyncClient, db_session, username: str) -> dict[str, str]:
    db_session.add(
        User(
            username=username,
            email=f"{username}@example.com",
            hashed_password=hash_password("testpassword123"),
            email_verified=True,
            is_active=True,
        )
    )
    db_session.commit()
    response = await client.post("/api/auth/login", data={"username": username, "password": "testpassword123"})
    assert response.status_code == 200
    return {"Authorization": f"Bearer {response.json()['access_token']}"}


@pytest.mark.integration
async def test_model_connection_round_trip_and_model_list_request_uses_saved_key(
    client: AsyncClient, db_session, monkeypatch
):
    from models import UserPreference
    from services.features import model_preference_service

    headers = await _login_headers(client, db_session, "model_connection_user")
    monkeypatch.setenv("MODEL_CREDENTIALS_ENCRYPTION_KEY", "k" * 40)

    saved = await client.put(
        "/api/auth/me/model-connection",
        headers=headers,
        json={
            "provider": "writer-gateway",
            "base_url": "https://models.example/v1",
            "model": "writer-default",
            "api_key": "secret-model-key-123",
        },
    )
    assert saved.status_code == 200
    assert saved.json()["model"] == "writer-default"
    assert saved.json()["api_key_hint"] != "secret-model-key-123"

    preference = db_session.exec(select(UserPreference)).one()
    assert preference.model_api_key_ciphertext != "secret-model-key-123"
    assert model_preference_service.decrypt_api_key(preference.model_api_key_ciphertext) == "secret-model-key-123"

    class FakeModels:
        async def list(self):
            return type("Response", (), {"data": [type("Model", (), {"id": "model-a"})(), type("Model", (), {"id": "model-a"})(), type("Model", (), {"id": "model-b"})()]})()

    class FakeClient:
        instances = []

        def __init__(self, *, base_url, api_key, **_kwargs):
            self.base_url = base_url
            self.api_key = api_key
            self.models = FakeModels()
            self.closed = False
            self.instances.append(self)

        async def close(self):
            self.closed = True

    monkeypatch.setattr("api.auth.AsyncOpenAI", FakeClient)
    response = await client.post(
        "/api/auth/me/model-connection/models",
        headers=headers,
        json={"base_url": "https://models.example/v1"},
    )
    assert response.status_code == 200
    assert response.json() == {"models": ["model-a", "model-b"]}
    assert FakeClient.instances[-1].api_key == "secret-model-key-123"
    assert FakeClient.instances[-1].closed is True

    from core.error_handler import APIException

    after = (await client.get("/api/auth/me/model-connection", headers=headers)).json()
    assert set(after["profiles"][0]["available_models"]) == {"model-a", "model-b"}
    assert after["profiles"][0]["available_models"]["model-b"]["supports_tools"] is False
    db_session.refresh(preference)
    selection = {"model_connection_id": after["active_id"], "model": "model-b"}
    assert model_preference_service.resolve_selection(preference, selection).model == "model-b"
    with pytest.raises(APIException):
        model_preference_service.resolve_selection(preference, {**selection, "model": "not-in-list"})

    changed_endpoint = {"base_url": "https://other.example/v1"}
    check = await client.post(
        "/api/auth/me/model-connection/models", headers=headers, json=changed_endpoint
    )
    assert check.status_code == 422
    assert len(FakeClient.instances) == 1
    update = await client.put(
        "/api/auth/me/model-connection",
        headers=headers,
        json={**changed_endpoint, "provider": "other", "model": "writer-default"},
    )
    assert update.status_code == 422

    monkeypatch.setattr(
        "api.auth.AsyncOpenAI",
        lambda **_kwargs: type(
            "RejectedClient",
            (),
            {
                "models": type(
                    "RejectedModels",
                    (),
                    {"list": AsyncMock(side_effect=RuntimeError("upstream body contains secret-model-key-123"))},
                )(),
                "close": AsyncMock(),
            },
        )(),
    )
    rejected = await client.post(
        "/api/auth/me/model-connection/models",
        headers=headers,
        json={"base_url": "https://models.example/v1"},
    )
    assert rejected.status_code == 502
    assert "secret-model-key-123" not in rejected.text


@pytest.mark.integration
async def test_gateway_capabilities_follow_model_id_when_default_changes(client, db_session, monkeypatch):
    monkeypatch.setenv("MODEL_CREDENTIALS_ENCRYPTION_KEY", "k" * 40)
    headers = await _login_headers(client, db_session, "gateway_writer")
    url = "/api/auth/me/model-connection"
    base = {"provider": "gateway", "base_url": "https://gateway.example/v1"}
    first = await client.put(url, headers=headers, json={
        **base, "model": "writer", "available_models": ["writer", "artist", "plain"],
        "api_key": "example-only", "supports_tools": True, "context_window": 64000,
    })
    second = await client.put(url, headers=headers, json={
        **base, "connection_id": first.json()["active_id"], "model": "artist", "supports_vision": True,
    })
    catalog = second.json()["profiles"][0]["available_models"]
    assert catalog["writer"]["supports_tools"] and catalog["writer"]["context_window"] == 64000
    assert not catalog["writer"]["supports_vision"]
    assert catalog["artist"]["supports_vision"] and not catalog["artist"]["supports_tools"]
    assert not catalog["plain"]["supports_tools"] and not catalog["plain"]["supports_vision"]


@pytest.mark.integration
async def test_model_catalog_rejects_stale_identity_and_invalid_effort(client, db_session, monkeypatch):
    from core.error_handler import APIException
    from models import UserPreference
    from services.features.model_preference_service import resolve_selection

    monkeypatch.setenv("MODEL_CREDENTIALS_ENCRYPTION_KEY", "x" * 40)
    headers = await _login_headers(client, db_session, "catalog_writer")
    url = "/api/auth/me/model-connection"
    first = {"provider": "first", "model": "gpt-5", "base_url": "https://one.example/v1", "api_key": "synthetic-key"}
    saved = (await client.put(url, headers=headers, json=first)).json()
    old_id = saved["active_id"]
    second = {**first, "provider": "second", "connection_id": "new", "base_url": "https://two.example/v1",
              "model": "custom", "api_key": "another-key", "supports_tools": False}
    result = await client.put(url, headers=headers, json=second)
    assert result.status_code == 200
    assert len(result.json()["profiles"]) == 2
    assert "synthetic-key" not in result.text and "another-key" not in result.text
    pref = db_session.exec(select(UserPreference)).one()
    choice = {"model_connection_id": old_id, "model": "gpt-5", "reasoning_effort": "medium"}
    selected = resolve_selection(pref, choice)
    assert selected.supports_vision and selected.model == "gpt-5"
    assert selected.api_key == "synthetic-key" and selected.base_url == first["base_url"]
    with pytest.raises(APIException):
        resolve_selection(pref, {**choice, "reasoning_effort": "max"})
    with pytest.raises(APIException):
        resolve_selection(pref, {**choice, "model": "custom"})
    assert (await client.delete(f"{url}/{old_id}", headers=headers)).status_code == 200
    db_session.refresh(pref)
    with pytest.raises(APIException):
        resolve_selection(pref, choice)


@pytest.mark.integration
async def test_model_connection_model_listing_requires_authentication(client: AsyncClient):
    response = await client.post(
        "/api/auth/me/model-connection/models",
        json={"base_url": "https://models.example/v1", "api_key": "secret"},
    )
    assert response.status_code == 401


@pytest.mark.integration
async def test_language_follows_the_account_across_devices(client: AsyncClient, db_session):
    headers = await _login_headers(client, db_session, "pref_user")

    assert (await client.get("/api/auth/me", headers=headers)).json()["ui_language"] is None

    response = await client.put("/api/auth/me/preferences", headers=headers, json={"ui_language": "en-US"})
    assert response.status_code == 200
    assert response.json() == {"ui_language": "en"}
    # The user payload the app already loads carries it, so a new device can open in it.
    assert (await client.get("/api/auth/me", headers=headers)).json()["ui_language"] == "en"
    login = await client.post("/api/auth/login", data={"username": "pref_user", "password": "testpassword123"})
    assert login.json()["user"]["ui_language"] == "en"

    # Newly supported languages (including hyphenated zh-TW and regional codes) are stored cleanly.
    response = await client.put("/api/auth/me/preferences", headers=headers, json={"ui_language": "zh-TW"})
    assert response.json() == {"ui_language": "zh-TW"}
    response = await client.put("/api/auth/me/preferences", headers=headers, json={"ui_language": "id-ID"})
    assert response.json() == {"ui_language": "id"}
    response = await client.put("/api/auth/me/preferences", headers=headers, json={"ui_language": "en"})
    assert response.json() == {"ui_language": "en"}

    # An interface language the app does not offer leaves the stored choice alone.
    response = await client.put("/api/auth/me/preferences", headers=headers, json={"ui_language": "de"})
    assert response.json() == {"ui_language": "en"}


@pytest.mark.integration
async def test_preferences_require_sign_in(client: AsyncClient):
    response = await client.put("/api/auth/me/preferences", json={"ui_language": "en"})
    assert response.status_code == 401


@pytest.mark.integration
async def test_sign_up_stores_the_interface_language(client: AsyncClient, db_session, monkeypatch):
    monkeypatch.setenv("AUTH_REGISTER_INVITE_CODE_OPTIONAL", "true")
    monkeypatch.setattr("api.auth.clear_registration_verification", AsyncMock())
    monkeypatch.setattr("api.auth.send_verification_code", AsyncMock(return_value=(True, None)))

    response = await client.post(
        "/api/auth/register",
        json={
            "username": "english_writer",
            "email": "english_writer@example.com",
            "password": "testpassword123",
            "language": "en",
        },
    )
    assert response.status_code == 200

    from models import UserPreference

    user = db_session.exec(select(User).where(User.email == "english_writer@example.com")).one()
    assert db_session.get(UserPreference, user.id).ui_language == "en"


@pytest.mark.integration
def test_staging_an_unsupported_language_reads_nothing(db_session):
    """Sign-up stages the language inside its own transaction: an unsupported value must not touch the session."""
    from unittest.mock import MagicMock

    from services.features.user_preference_service import set_ui_language

    session = MagicMock()
    assert set_ui_language(session, "user-1", "de") is None
    assert session.method_calls == []


@pytest.mark.integration
async def test_only_if_unset_backfills_missing_or_null_without_overwriting_saved_language(
    client: AsyncClient, db_session
):
    """Backfill writes when absent or NULL, and returns the existing value untouched when already set."""
    from models import UserPreference

    headers = await _login_headers(client, db_session, "only_if_unset_user")
    user = db_session.exec(select(User).where(User.username == "only_if_unset_user")).one()

    # No preference row yet -> writes 'en' and returns 'en'.
    resp = await client.put(
        "/api/auth/me/preferences",
        headers=headers,
        json={"ui_language": "en-US", "only_if_unset": True},
    )
    assert resp.status_code == 200
    assert resp.json() == {"ui_language": "en"}
    assert (await client.get("/api/auth/me", headers=headers)).json()["ui_language"] == "en"

    # Already set to 'en' -> only_if_unset='zh' must NOT overwrite it, and returns actual 'en'.
    resp = await client.put(
        "/api/auth/me/preferences",
        headers=headers,
        json={"ui_language": "zh-CN", "only_if_unset": True},
    )
    assert resp.status_code == 200
    assert resp.json() == {"ui_language": "en"}
    assert (await client.get("/api/auth/me", headers=headers)).json()["ui_language"] == "en"

    # Explicit switch (only_if_unset omitted / False) still overwrites to 'zh'.
    resp = await client.put(
        "/api/auth/me/preferences",
        headers=headers,
        json={"ui_language": "zh"},
    )
    assert resp.status_code == 200
    assert resp.json() == {"ui_language": "zh"}

    # Row exists with NULL ui_language -> only_if_unset writes the new language.
    pref = db_session.get(UserPreference, user.id)
    assert pref is not None
    pref.ui_language = None
    db_session.add(pref)
    db_session.commit()

    resp = await client.put(
        "/api/auth/me/preferences",
        headers=headers,
        json={"ui_language": "en", "only_if_unset": True},
    )
    assert resp.status_code == 200
    assert resp.json() == {"ui_language": "en"}
    assert (await client.get("/api/auth/me", headers=headers)).json()["ui_language"] == "en"


@pytest.mark.integration
def test_get_ui_language_failure_preserves_outer_transaction(db_session):
    """A failing preference read inside an open transaction must roll back only its savepoint."""
    from sqlalchemy.exc import OperationalError

    from services.core.auth_service import hash_password
    from services.features.user_preference_service import get_ui_language

    user = User(
        username="savepoint_user",
        email="savepoint_user@example.com",
        hashed_password=hash_password("password123"),
        email_verified=False,
        is_active=True,
    )
    db_session.add(user)
    db_session.flush()
    assert db_session.in_transaction()

    original_get = db_session.get

    def failing_get(entity, ident, *args, **kwargs):
        if entity.__name__ == "UserPreference":
            raise OperationalError("SELECT * FROM user_preference", {}, Exception("table missing"))
        return original_get(entity, ident, *args, **kwargs)

    db_session.get = failing_get  # type: ignore[method-assign]
    try:
        assert get_ui_language(db_session, user.id) is None
    finally:
        db_session.get = original_get  # type: ignore[method-assign]

    # Outer transaction and uncommitted flush remain intact.
    assert db_session.in_transaction()
    db_session.commit()
    assert db_session.exec(select(User).where(User.email == "savepoint_user@example.com")).first() is not None
