"""add message kind

Revision ID: 9b2f4c7a1d10
Revises: 1e0e30688b33
Create Date: 2026-12-26 03:00:00.000000

"""
from typing import Sequence, Union

from alembic import op
import sqlalchemy as sa

# revision identifiers, used by Alembic.
revision: str = '9b2f4c7a1d10'
down_revision: Union[str, None] = '1e0e30688b33'
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None


def upgrade() -> None:
    op.add_column('messages', sa.Column('kind', sa.String(length=20), nullable=True))


def downgrade() -> None:
    op.drop_column('messages', 'kind')
