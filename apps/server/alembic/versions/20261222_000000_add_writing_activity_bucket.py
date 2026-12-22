"""Add durable minute buckets for manuscript writing activity.

Revision ID: 20261222_000000
Revises: 20261205_000000
Create Date: 2026-12-22 00:00:00.000000
"""

from __future__ import annotations

from collections.abc import Sequence

import sqlalchemy as sa
from alembic import op

revision: str = "20261222_000000"
down_revision: str | Sequence[str] | None = "20261205_000000"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None


def _has_index(inspector: sa.Inspector, index_name: str) -> bool:
    return any(
        index.get("name") == index_name
        for index in inspector.get_indexes("writing_activity_bucket")
    )


def _create_index_if_missing(
    inspector: sa.Inspector,
    name: str,
    columns: list[str],
) -> None:
    if not _has_index(inspector, name):
        op.create_index(name, "writing_activity_bucket", columns)


def upgrade() -> None:
    bind = op.get_bind()
    inspector = sa.inspect(bind)
    if not inspector.has_table("writing_activity_bucket"):
        op.create_table(
            "writing_activity_bucket",
            sa.Column("id", sa.String(), nullable=False),
            sa.Column("project_id", sa.String(), nullable=False),
            sa.Column("file_id", sa.String(), nullable=False),
            sa.Column("source", sa.String(length=8), nullable=False),
            sa.Column("bucket_start", sa.DateTime(), nullable=False),
            sa.Column("word_count", sa.Integer(), nullable=False),
            sa.Column("updated_at", sa.DateTime(), nullable=False),
            sa.CheckConstraint("word_count > 0", name="ck_writing_activity_positive_words"),
            sa.ForeignKeyConstraint(["file_id"], ["file.id"]),
            sa.ForeignKeyConstraint(["project_id"], ["project.id"]),
            sa.PrimaryKeyConstraint("id"),
            sa.UniqueConstraint(
                "project_id",
                "file_id",
                "source",
                "bucket_start",
                name="uq_writing_activity_project_file_source_minute",
            ),
        )
        inspector = sa.inspect(bind)
    _create_index_if_missing(inspector, "ix_writing_activity_bucket_project_id", ["project_id"])
    _create_index_if_missing(inspector, "ix_writing_activity_bucket_file_id", ["file_id"])
    _create_index_if_missing(inspector, "ix_writing_activity_bucket_source", ["source"])
    _create_index_if_missing(inspector, "ix_writing_activity_bucket_start", ["bucket_start"])
    _create_index_if_missing(inspector, "ix_writing_activity_project_minute", ["project_id", "bucket_start"])
    _create_index_if_missing(
        inspector,
        "ix_writing_activity_project_source_minute",
        ["project_id", "source", "bucket_start"],
    )


def downgrade() -> None:
    bind = op.get_bind()
    if not sa.inspect(bind).has_table("writing_activity_bucket"):
        return
    for index_name in (
        "ix_writing_activity_project_source_minute",
        "ix_writing_activity_project_minute",
        "ix_writing_activity_bucket_start",
        "ix_writing_activity_bucket_source",
        "ix_writing_activity_bucket_file_id",
        "ix_writing_activity_bucket_project_id",
    ):
        op.drop_index(index_name, table_name="writing_activity_bucket")
    op.drop_table("writing_activity_bucket")
