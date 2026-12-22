"""Persist account-owned OpenAI-compatible model connection settings."""

import sqlalchemy as sa

from alembic import op

revision = "20261222_010000"
down_revision = "20261222_000000"
branch_labels = None
depends_on = None


def upgrade() -> None:
    bind = op.get_bind()
    columns = {column["name"] for column in sa.inspect(bind).get_columns("user_preference")}
    additions = (
        ("model_provider", sa.String(length=64)),
        ("model_base_url", sa.String(length=500)),
        ("model_name", sa.String(length=200)),
        ("model_api_key_ciphertext", sa.String(length=8192)),
        ("model_api_key_hint", sa.String(length=16)),
    )
    for name, column in additions:
        if name not in columns:
            op.add_column("user_preference", sa.Column(name, column, nullable=True))


def downgrade() -> None:
    for name in ("model_api_key_hint", "model_api_key_ciphertext", "model_name", "model_base_url", "model_provider"):
        op.drop_column("user_preference", name)
