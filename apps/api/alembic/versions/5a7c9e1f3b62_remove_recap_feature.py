"""remove recap feature

Revision ID: 5a7c9e1f3b62
Revises: c4e8a1f2b7d3
Create Date: 2026-12-29 12:00:00.000000

"""
from typing import Sequence, Union

from alembic import op
import sqlalchemy as sa

# revision identifiers, used by Alembic.
revision: str = '5a7c9e1f3b62'
down_revision: Union[str, None] = 'c4e8a1f2b7d3'
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None


def upgrade() -> None:
    op.execute(sa.text("DELETE FROM messages WHERE kind = 'recap'"))
    op.execute(
        sa.text(
            "DELETE FROM jobs WHERE type = 'recap' AND status IN ('queued', 'running')"
        )
    )
    op.drop_column('messages', 'kind')


def downgrade() -> None:
    op.add_column('messages', sa.Column('kind', sa.String(length=20), nullable=True))
