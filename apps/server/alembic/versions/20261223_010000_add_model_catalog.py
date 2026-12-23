"""Keep named account model connections alongside the previous default."""

import sqlalchemy as sa

from alembic import op

revision = "20261223_010000"
down_revision = "20261223_000000"
branch_labels = None
depends_on = None


def upgrade() -> None:
    columns = sa.inspect(op.get_bind()).get_columns("user_preference")
    if not any(column["name"] == "model_catalog" for column in columns):
        op.add_column("user_preference", sa.Column("model_catalog", sa.JSON(), nullable=True))


def downgrade() -> None:
    op.drop_column("user_preference", "model_catalog")
