"""Account-level interface preferences that should follow the user across devices."""
from datetime import datetime

from sqlmodel import Field, SQLModel

from config.datetime_utils import utcnow

SUPPORTED_UI_LANGUAGES = (
    "zh",
    "zh-TW",
    "en",
    "id",
    "pt",
    "es",
    "ja",
    "ko",
    "vi",
)


class UserPreference(SQLModel, table=True):
    __tablename__ = "user_preference"

    user_id: str = Field(primary_key=True, foreign_key="user.id")
    # Interface language the user last chose or signed up with; None until known.
    ui_language: str | None = Field(default=None, max_length=8)
    # Optional author-owned model connection. The API key is encrypted at rest
    # and is never returned by the API. These fields deliberately live beside
    # interface preferences so one account has one portable model profile.
    model_provider: str | None = Field(default=None, max_length=64)
    model_base_url: str | None = Field(default=None, max_length=500)
    model_name: str | None = Field(default=None, max_length=200)
    model_api_key_ciphertext: str | None = Field(default=None, max_length=8192)
    model_api_key_hint: str | None = Field(default=None, max_length=16)
    updated_at: datetime = Field(default_factory=utcnow)
