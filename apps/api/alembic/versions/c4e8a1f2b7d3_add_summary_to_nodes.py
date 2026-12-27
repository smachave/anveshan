"""add summary to nodes

Revision ID: c4e8a1f2b7d3
Revises: 9b2f4c7a1d10
Create Date: 2026-12-27 00:00:00.000000

"""
from typing import Sequence, Union

from alembic import op
import sqlalchemy as sa

# revision identifiers, used by Alembic.
revision: str = 'c4e8a1f2b7d3'
down_revision: Union[str, None] = '9b2f4c7a1d10'
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None


def upgrade() -> None:
    op.add_column('nodes', sa.Column('summary', sa.Text(), nullable=True))


def downgrade() -> None:
    op.drop_column('nodes', 'summary')
