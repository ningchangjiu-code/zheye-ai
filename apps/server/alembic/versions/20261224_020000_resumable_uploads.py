"""Private, expiring file fragments shared by upload endpoints."""

import sqlalchemy as sa

from alembic import op

revision = "20261224_020000"
down_revision = "20261224_010000"
branch_labels = None
depends_on = None


def upgrade() -> None:
    if not sa.inspect(op.get_bind()).has_table("resumable_upload"):
        op.create_table(
            "resumable_upload",
            sa.Column("id", sa.String(), primary_key=True),
            sa.Column("user_id", sa.String(), sa.ForeignKey("user.id", ondelete="CASCADE"), nullable=False),
            sa.Column("project_id", sa.String(), sa.ForeignKey("project.id", ondelete="CASCADE")),
            sa.Column("filename", sa.String(), nullable=False),
            sa.Column("scope", sa.String(), nullable=False),
            sa.Column("size", sa.Integer(), nullable=False),
            sa.Column("sha256", sa.String(), nullable=False),
            sa.Column("touched_at", sa.DateTime(), nullable=False),
        )
        op.create_index("ix_resumable_upload_user_id", "resumable_upload", ["user_id"])
        op.create_index("ix_resumable_upload_touched_at", "resumable_upload", ["touched_at"])
    if not sa.inspect(op.get_bind()).has_table("upload_chunk"):
        op.create_table(
            "upload_chunk",
            sa.Column("upload_id", sa.String(), sa.ForeignKey("resumable_upload.id", ondelete="CASCADE"), primary_key=True),
            sa.Column("part", sa.Integer(), primary_key=True),
            sa.Column("payload", sa.LargeBinary(), nullable=False),
        )


def downgrade() -> None:
    op.drop_table("upload_chunk")
    op.drop_table("resumable_upload")
