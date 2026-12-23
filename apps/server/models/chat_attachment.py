"""Private, read-only items in one uploaded conversation attachment."""

from datetime import datetime

from sqlmodel import Field, SQLModel

from .utils import generate_uuid


class ChatAttachment(SQLModel, table=True):
    __tablename__ = "chat_attachment"

    id: str = Field(default_factory=generate_uuid, primary_key=True)
    upload_id: str = Field(index=True)
    user_id: str = Field(foreign_key="user.id", ondelete="CASCADE")
    project_id: str = Field(foreign_key="project.id", ondelete="CASCADE", index=True)
    filename: str
    path: str
    content: str
    image: bytes | None = None
    mime_type: str | None = None
    created_at: datetime = Field(default_factory=datetime.utcnow)
    sent: bool = False
