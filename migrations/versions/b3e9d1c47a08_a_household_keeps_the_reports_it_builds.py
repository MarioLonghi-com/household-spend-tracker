"""a household keeps the reports it builds

Issue #511. `report_definitions` holds each report a member saved -- a name and
one JSON document saying what to measure, by what, over which dates and drawn
how -- and the household's dashboard, which is the one row with
`pinned_as_home` set. No figure is stored. The table starts empty: every
household sees the built-in reports and the default dashboard, which are in
the code, until somebody saves one of their own.

Reversible: lossy -- downgrading drops every saved report and each household's own dashboard; nothing in the ledger changes.

Revision ID: b3e9d1c47a08
Revises: d5a8c3f19e62
Create Date: 2026-12-26 17:00:00.000000
"""

from collections.abc import Sequence

import sqlalchemy as sa
from alembic import op

revision: str = "b3e9d1c47a08"
down_revision: str | Sequence[str] | None = "d5a8c3f19e62"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None


def upgrade() -> None:
    op.create_table(
        "report_definitions",
        sa.Column("household_id", sa.String(length=32), nullable=False),
        sa.Column("created_by_id", sa.String(length=32), nullable=True),
        sa.Column("name", sa.String(length=120), nullable=False),
        sa.Column("schema_version", sa.Integer(), nullable=False),
        sa.Column("definition", sa.JSON(), nullable=False),
        sa.Column("revision", sa.Integer(), nullable=False),
        sa.Column("pinned_as_home", sa.Boolean(), nullable=False),
        sa.Column("id", sa.String(length=32), nullable=False),
        sa.Column("created_at", sa.DateTime(), nullable=False),
        sa.Column("updated_at", sa.DateTime(), nullable=False),
        sa.ForeignKeyConstraint(
            ["household_id"],
            ["households.id"],
            name=op.f("fk_report_definitions_household_id_households"),
            ondelete="CASCADE",
        ),
        sa.ForeignKeyConstraint(
            ["created_by_id"],
            ["users.id"],
            name=op.f("fk_report_definitions_created_by_id_users"),
            ondelete="SET NULL",
        ),
        sa.PrimaryKeyConstraint("id", name=op.f("pk_report_definitions")),
    )
    with op.batch_alter_table("report_definitions", schema=None) as batch_op:
        batch_op.create_index(
            batch_op.f("ix_report_definitions_household_id"), ["household_id"], unique=False
        )
        batch_op.create_index(
            "uq_report_definitions_home",
            ["household_id"],
            unique=True,
            sqlite_where=sa.text("pinned_as_home"),
        )


def downgrade() -> None:
    with op.batch_alter_table("report_definitions", schema=None) as batch_op:
        batch_op.drop_index("uq_report_definitions_home")
        batch_op.drop_index(batch_op.f("ix_report_definitions_household_id"))

    op.drop_table("report_definitions")
