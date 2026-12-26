"""How far the other reports can be trusted, account by account (#83).

Everything here is computed from what the ledger already holds -- the rows,
their import source and cleared state, reconciliations, receipts and the
import log. Nothing is stored.

**A gap is not a zero.** A month with no rows on an account that has rows
before it is *missing*: nobody imported it. It is never shown as a month with
no spending. The month still running is neither.
"""

from __future__ import annotations

from dataclasses import dataclass, field
from datetime import date as Date

from sqlalchemy import func, select

from ..models import (
    Account,
    Batch,
    BatchKind,
    BatchStatus,
    ClearedState,
    ImportLine,
    ImportOutcome,
    Receipt,
    Reconciliation,
    Transaction,
)
from . import reporting
from .report_engine import Fact, Ledger

#: How many months the strip shows, this one included.
STRIP_MONTHS = 18
#: The latest imports listed.
IMPORTS = 50

IMPORTED, TYPED, MISSING, RUNNING, BEFORE = "imported", "typed", "missing", "running", "before"
#: What a figure on the report can be opened to.
CHECKS = ("uncleared", "cleared", "no_receipt", "uncategorised")


@dataclass(slots=True)
class Month:
    month: str
    #: `imported` (a statement gave it a row), `typed` (rows by hand only),
    #: `missing`, `running` (this month) or `before` the account's first row.
    state: str
    rows: int


@dataclass(slots=True)
class AccountHealth:
    account_id: str
    account_name: str
    currency: str
    months: list[Month]
    missing: list[str]
    last_import: Date | None
    last_row: Date | None
    reconciled_to: Date | None
    uncleared: int = 0
    cleared: int = 0
    reconciled: int = 0
    #: Spending in the period, and how much of it has a receipt. The amounts
    #: are positive.
    spend_count: int = 0
    spend_minor: int = 0
    receipt_count: int = 0
    receipt_minor: int = 0
    uncategorised_count: int = 0
    #: In the ledger's sign: money out is negative.
    uncategorised_minor: int = 0


@dataclass(slots=True)
class ImportRun:
    """One statement brought in, and what became of its lines."""

    batch_id: str
    at: Date
    account_id: str | None
    account_name: str | None
    filename: str | None
    outcomes: dict[str, int] = field(default_factory=dict)


def _spending(fact: Fact) -> bool:
    return fact.kind == reporting.EXPENSE and fact.amount < 0


def _needs_category(fact: Fact) -> bool:
    """The register's "Needs a category": any row but a transfer's leg."""
    return fact.category_id is None and fact.kind != reporting.TRANSFER


def _with_receipt(ledger: Ledger) -> set[str]:
    return set(
        ledger.session.execute(
            select(Receipt.transaction_id).where(
                Receipt.household_id == ledger.household.id, Receipt.transaction_id.is_not(None)
            )
        ).scalars()
    )


def accounts(ledger: Ledger, *, since: Date, until: Date) -> list[AccountHealth]:
    """Every open account. ``since`` and ``until`` are the receipts' period."""
    session, household_id = ledger.session, ledger.household.id
    open_ids = set(
        session.execute(
            select(Account.id).where(
                Account.household_id == household_id, Account.closed.is_(False)
            )
        ).scalars()
    )
    imported_rows = set(
        session.execute(
            select(Transaction.id).where(
                Transaction.household_id == household_id, Transaction.import_id.is_not(None)
            )
        ).scalars()
    )
    receipted = _with_receipt(ledger)
    reconciled_to = dict(
        session.execute(
            select(Reconciliation.account_id, func.max(Reconciliation.statement_date))
            .join(Account, Account.id == Reconciliation.account_id)
            .where(Account.household_id == household_id)
            .group_by(Reconciliation.account_id)
        ).all()
    )
    account_of = Batch.source["account_id"].as_string()
    last_import = dict(
        session.execute(
            select(account_of, func.max(Batch.started_at))
            .where(
                Batch.household_id == household_id,
                Batch.kind == BatchKind.imported,
                Batch.status == BatchStatus.applied,
            )
            .group_by(account_of)
        ).all()
    )
    by_account: dict[str, list[Fact]] = {}
    for fact in ledger.rows:
        by_account.setdefault(fact.account_id, []).append(fact)
    running = ledger.today.isoformat()[:7]
    strip = _latest_months(ledger.today)
    first, last = since.isoformat(), until.isoformat()
    out = []
    for account_id, (name, currency) in ledger.accounts.items():
        if account_id not in open_ids:
            continue
        rows = by_account.get(account_id, [])
        held: dict[str, list[int]] = {}
        for fact in rows:
            month = held.setdefault(fact.day[:7], [0, 0])
            month[0] += 1
            month[1] += fact.id in imported_rows
        opened = min(held, default=None)
        months = []
        for month in strip:
            count, imported = held.get(month, (0, 0))
            if month == running:
                state = RUNNING
            elif opened is None or month < opened:
                state = BEFORE
            elif not count:
                state = MISSING
            else:
                state = IMPORTED if imported else TYPED
            months.append(Month(month, state, count))
        states = [fact.cleared for fact in rows]
        spent = [fact for fact in rows if _spending(fact) and first <= fact.day <= last]
        kept = [fact for fact in spent if fact.id in receipted]
        loose = [fact for fact in rows if _needs_category(fact)]
        imported_at = last_import.get(account_id)
        out.append(
            AccountHealth(
                account_id=account_id,
                account_name=name,
                currency=currency,
                months=months,
                missing=[one.month for one in months if one.state == MISSING],
                last_import=imported_at.date() if imported_at else None,
                last_row=Date.fromisoformat(rows[-1].day) if rows else None,
                reconciled_to=reconciled_to.get(account_id),
                uncleared=states.count(ClearedState.uncleared),
                cleared=states.count(ClearedState.cleared),
                reconciled=states.count(ClearedState.reconciled),
                spend_count=len(spent),
                spend_minor=-sum(fact.amount for fact in spent),
                receipt_count=len(kept),
                receipt_minor=-sum(fact.amount for fact in kept),
                uncategorised_count=len(loose),
                uncategorised_minor=sum(fact.amount for fact in loose),
            )
        )
    return out


def _latest_months(today: Date) -> list[str]:
    last = today.year * 12 + today.month - 1
    return [
        f"{month // 12:04d}-{month % 12 + 1:02d}" for month in range(last - STRIP_MONTHS + 1, last + 1)
    ]


def imports(ledger: Ledger) -> list[ImportRun]:
    """The latest statements imported and committed, newest first."""
    session = ledger.session
    batches = session.execute(
        select(Batch.id, Batch.started_at, Batch.source)
        .where(
            Batch.household_id == ledger.household.id,
            Batch.kind == BatchKind.imported,
            Batch.status == BatchStatus.applied,
        )
        .order_by(Batch.started_at.desc())
        .limit(IMPORTS)
    ).all()
    out = {}
    for batch_id, started, source in batches:
        source = source or {}
        account_id = source.get("account_id")
        out[batch_id] = ImportRun(
            batch_id=batch_id,
            at=started.date(),
            account_id=account_id,
            account_name=ledger.accounts.get(account_id or "", (None,))[0],
            filename=source.get("filename"),
            outcomes=dict.fromkeys((one.value for one in ImportOutcome), 0),
        )
    for batch_id, outcome, count in session.execute(
        select(ImportLine.batch_id, ImportLine.outcome, func.count())
        .where(ImportLine.batch_id.in_(out or [""]))
        .group_by(ImportLine.batch_id, ImportLine.outcome)
    ).all():
        out[batch_id].outcomes[ImportOutcome(outcome).value] = count
    return list(out.values())


def behind(ledger: Ledger, *, account_id: str, check: str, since: Date, until: Date) -> list[Fact]:
    """The rows one figure on the report counts, newest first."""
    receipted = _with_receipt(ledger) if check == "no_receipt" else set()
    first, last = since.isoformat(), until.isoformat()
    test = {
        "uncleared": lambda fact: fact.cleared == ClearedState.uncleared,
        "cleared": lambda fact: fact.cleared == ClearedState.cleared,
        "uncategorised": _needs_category,
        "no_receipt": lambda fact: (
            _spending(fact) and first <= fact.day <= last and fact.id not in receipted
        ),
    }[check]
    return [
        fact for fact in reversed(ledger.rows) if fact.account_id == account_id and test(fact)
    ]
