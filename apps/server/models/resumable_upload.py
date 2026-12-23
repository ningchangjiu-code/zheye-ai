"""Private, short-lived staging area for interrupted transfers."""

from datetime import datetime

from sqlmodel import Field, SQLModel

from .utils import generate_uuid


class ResumableUpload(SQLModel, table=True):
    __tablename__ = "resumable_upload"

    id: str = Field(default_factory=generate_uuid, primary_key=True)
    user_id: str = Field(foreign_key="user.id", ondelete="CASCADE", index=True)
    project_id: str | None = Field(foreign_key="project.id", ondelete="CASCADE")
    filename: str
    scope: str
    size: int
    sha256: str
    touched_at: datetime = Field(default_factory=datetime.utcnow, index=True)


class UploadChunk(SQLModel, table=True):
    __tablename__ = "upload_chunk"

    upload_id: str = Field(primary_key=True, foreign_key="resumable_upload.id", ondelete="CASCADE")
    part: int = Field(primary_key=True)
    payload: bytes
