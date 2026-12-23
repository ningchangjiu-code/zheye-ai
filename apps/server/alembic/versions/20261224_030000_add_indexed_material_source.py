"""Retain private originals for standalone, chapter-only material imports."""

import sqlalchemy as sa

from alembic import op

revision = "20261224_030000"
down_revision = "20261224_020000"
branch_labels = None
depends_on = None


def upgrade() -> None:
    if not sa.inspect(op.get_bind()).has_table("indexed_material_source"):
        op.create_table(
            "indexed_material_source",
            sa.Column("novel_id", sa.Integer(), sa.ForeignKey("novels.id", ondelete="CASCADE"), primary_key=True),
            sa.Column("payload", sa.LargeBinary(), nullable=False),
        )


def downgrade() -> None:
    op.drop_table("indexed_material_source")
