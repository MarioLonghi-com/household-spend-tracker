"""a household keeps the statement formats it was taught

Issue #79. A person holding a statement the app reads wrongly can say how to
read it -- which row is the header, which column is the date, which way the
money went -- and the answer is kept as a named format, found again by the
file's shape.

`statement_formats` is the format's identity (a name, a household);
`statement_format_versions` holds what each teaching said, newest last, so an
import can name the reading it was made with. `accounts.statement_format_id`
says which format an account's statements are read with first. Both tables
start empty and the column starts null: every file is read by guessing,
exactly as before, until somebody teaches one.

Reversible: lossy -- downgrading drops every taught format and each account's link to one; statements are read by guessing again, and nothing in the ledger changes.

Revision ID: d5a8c3f19e62
Revises: a7d3f5c20b64
Create Date: 2026-12-24 17:30:00.000000
"""

from collections.abc import Sequence

import sqlalchemy as sa
from alembic import op

revision: str = "d5a8c3f19e62"
down_revision: str | Sequence[str] | None = "a7d3f5c20b64"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None


def upgrade() -> None:
    op.create_table(
        "statement_formats",
        sa.Column("household_id", sa.String(length=32), nullable=False),
        sa.Column("name", sa.String(length=120), nullable=False),
        sa.Column("id", sa.String(length=32), nullable=False),
        sa.Column("created_at", sa.DateTime(), nullable=False),
        sa.Column("updated_at", sa.DateTime(), nullable=False),
        sa.ForeignKeyConstraint(
            ["household_id"],
            ["households.id"],
            name=op.f("fk_statement_formats_household_id_households"),
            ondelete="CASCADE",
        ),
        sa.PrimaryKeyConstraint("id", name=op.f("pk_statement_formats")),
        sa.UniqueConstraint("household_id", "name", name="uq_statement_formats_name"),
    )
    with op.batch_alter_table("statement_formats", schema=None) as batch_op:
        batch_op.create_index(
            batch_op.f("ix_statement_formats_household_id"), ["household_id"], unique=False
        )

    op.create_table(
        "statement_format_versions",
        sa.Column("format_id", sa.String(length=32), nullable=False),
        sa.Column("version", sa.Integer(), nullable=False),
        sa.Column("shape", sa.String(length=64), nullable=False),
        sa.Column("spec", sa.JSON(), nullable=False),
        sa.Column("id", sa.String(length=32), nullable=False),
        sa.Column("created_at", sa.DateTime(), nullable=False),
        sa.Column("updated_at", sa.DateTime(), nullable=False),
        sa.ForeignKeyConstraint(
            ["format_id"],
            ["statement_formats.id"],
            name=op.f("fk_statement_format_versions_format_id_statement_formats"),
            ondelete="RESTRICT",
        ),
        sa.PrimaryKeyConstraint("id", name=op.f("pk_statement_format_versions")),
        sa.UniqueConstraint(
            "format_id", "version", name="uq_statement_format_versions_number"
        ),
    )
    with op.batch_alter_table("statement_format_versions", schema=None) as batch_op:
        batch_op.create_index(
            batch_op.f("ix_statement_format_versions_format_id"), ["format_id"], unique=False
        )
        batch_op.create_index(
            batch_op.f("ix_statement_format_versions_shape"), ["shape"], unique=False
        )

    with op.batch_alter_table("accounts", schema=None) as batch_op:
        batch_op.add_column(sa.Column("statement_format_id", sa.String(length=32), nullable=True))
        batch_op.create_index(
            batch_op.f("ix_accounts_statement_format_id"), ["statement_format_id"], unique=False
        )
        batch_op.create_foreign_key(
            batch_op.f("fk_accounts_statement_format_id_statement_formats"),
            "statement_formats",
            ["statement_format_id"],
            ["id"],
            ondelete="SET NULL",
        )


def downgrade() -> None:
    with op.batch_alter_table("accounts", schema=None) as batch_op:
        batch_op.drop_constraint(
            batch_op.f("fk_accounts_statement_format_id_statement_formats"), type_="foreignkey"
        )
        batch_op.drop_index(batch_op.f("ix_accounts_statement_format_id"))
        batch_op.drop_column("statement_format_id")

    with op.batch_alter_table("statement_format_versions", schema=None) as batch_op:
        batch_op.drop_index(batch_op.f("ix_statement_format_versions_shape"))
        batch_op.drop_index(batch_op.f("ix_statement_format_versions_format_id"))

    op.drop_table("statement_format_versions")
    with op.batch_alter_table("statement_formats", schema=None) as batch_op:
        batch_op.drop_index(batch_op.f("ix_statement_formats_household_id"))

    op.drop_table("statement_formats")
