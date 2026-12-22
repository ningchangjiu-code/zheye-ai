"""Compact durable facts about newly written manuscript words."""

from datetime import datetime

from sqlalchemy import CheckConstraint, Index, UniqueConstraint
from sqlmodel import Field, SQLModel

from config.datetime_utils import utcnow

from .utils import generate_uuid


class WritingActivityBucket(SQLModel, table=True):
    """Added word-count units grouped by project, file, source, and UTC minute."""

    __tablename__ = "writing_activity_bucket"
    __table_args__ = (
        UniqueConstraint(
            "project_id",
            "file_id",
            "source",
            "bucket_start",
            name="uq_writing_activity_project_file_source_minute",
        ),
        Index("ix_writing_activity_project_minute", "project_id", "bucket_start"),
        Index(
            "ix_writing_activity_project_source_minute",
            "project_id",
            "source",
            "bucket_start",
        ),
        CheckConstraint("word_count > 0", name="ck_writing_activity_positive_words"),
    )

    id: str = Field(default_factory=generate_uuid, primary_key=True)
    project_id: str = Field(foreign_key="project.id", index=True)
    file_id: str = Field(foreign_key="file.id", index=True)
    source: str = Field(max_length=8, index=True)
    bucket_start: datetime = Field(index=True)
    word_count: int = Field(ge=1)
    updated_at: datetime = Field(default_factory=utcnow)
