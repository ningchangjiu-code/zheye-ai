"""Store private conversation attachments outside the manuscript tree."""

import sqlalchemy as sa

from alembic import op

revision = "20261223_000000"
down_revision = "20261222_010000"
branch_labels = None
depends_on = None


def upgrade() -> None:
    if sa.inspect(op.get_bind()).has_table("chat_attachment"):
        return
    op.create_table(
        "chat_attachment",
        sa.Column("id", sa.String(), primary_key=True),
        sa.Column("upload_id", sa.String(), nullable=False),
        sa.Column("user_id", sa.String(), sa.ForeignKey("user.id", ondelete="CASCADE"), nullable=False),
        sa.Column("project_id", sa.String(), sa.ForeignKey("project.id", ondelete="CASCADE"), nullable=False),
        sa.Column("filename", sa.String(), nullable=False),
        sa.Column("path", sa.String(), nullable=False),
        sa.Column("content", sa.String(), nullable=False),
        sa.Column("image", sa.LargeBinary(), nullable=True),
        sa.Column("mime_type", sa.String(), nullable=True),
        sa.Column("created_at", sa.DateTime(), nullable=False),
        sa.Column("sent", sa.Boolean(), nullable=False),
    )
    op.create_index("ix_chat_attachment_upload_id", "chat_attachment", ["upload_id"])
    op.create_index("ix_chat_attachment_project_id", "chat_attachment", ["project_id"])


def downgrade() -> None:
    op.drop_table("chat_attachment")
