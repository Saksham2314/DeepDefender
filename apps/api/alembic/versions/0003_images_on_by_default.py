"""OCR on by default; user_settings.block_explicit_images

Revision ID: 0003
Revises: 0002
Create Date: 2026-12-02 02:00:00

Reading text in images is now part of normal protection, so it is switched
on for existing accounts too (it runs locally in the browser; users can still
turn it off in Settings).
"""
from typing import Sequence, Union

from alembic import op
import sqlalchemy as sa


revision: str = "0003"
down_revision: Union[str, Sequence[str], None] = "0002"
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None


def upgrade() -> None:
    with op.batch_alter_table("user_settings") as batch:
        batch.add_column(sa.Column("block_explicit_images", sa.Boolean(), nullable=False, server_default=sa.true()))
        batch.alter_column("ocr_enabled", existing_type=sa.Boolean(), existing_nullable=False, server_default=sa.true())
    op.execute(sa.text("UPDATE user_settings SET ocr_enabled = :t").bindparams(t=True))


def downgrade() -> None:
    with op.batch_alter_table("user_settings") as batch:
        batch.alter_column("ocr_enabled", existing_type=sa.Boolean(), existing_nullable=False, server_default=None)
        batch.drop_column("block_explicit_images")
