"""Keep the per-project default pointer separate from persistent conversation state."""

import sqlalchemy as sa

from alembic import op

revision = "20261224_010000"
down_revision = "20261223_010000"
branch_labels = None
depends_on = None

FLAGS = ("pinned", "archived", "deleted", "auto_title")


def upgrade() -> None:
    names = {column["name"] for column in sa.inspect(op.get_bind()).get_columns("chat_session")}
    for column in (
        sa.Column("kind", sa.String(), nullable=False, server_default="normal"),
        sa.Column("parent_session_id", sa.String(), nullable=True),
        sa.Column("fork_message_id", sa.String(), nullable=True),
        *(sa.Column(name, sa.Boolean(), nullable=False, server_default=sa.false()) for name in FLAGS),
    ):
        if column.name not in names:
            op.add_column("chat_session", column)


def downgrade() -> None:
    for name in (*FLAGS, "fork_message_id", "parent_session_id", "kind"):
        op.drop_column("chat_session", name)
