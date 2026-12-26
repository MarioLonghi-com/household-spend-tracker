"""The figures a report definition asks for, and the rows behind each one (#511).

One reading of the ledger per request, however many tiles the dashboard has:
:class:`Ledger` loads the household's rows as columns, once, and every report
is integer arithmetic over them. The figure and its drill-through go through
the same generator, :meth:`_Report.hits`, so they cannot disagree about which
rows count -- a drill-through is the same pass, stopped at one cell.

**What counts is not decided here.** `reporting.kind` labels each row --
income, an expense, set apart as a work reimbursement, a transfer leg, an
opening balance -- and this module only says which labels a measure reads:

- **spend** is what expense rows came to, as a positive figure: a refund
  reduces it, as on Income vs Expense. **income** is what income rows came to.
  **net** is the two together and **flow** is all three side by side.
- Work reimbursements are set apart, and what a repayment came to beyond or
  short of its expenses is counted, on a line of its own, exactly as
  `reporting.income_expense` counts it.
- **balance** is every row that ever touched the account, transfers and
  opening balances included, added up to each month's end.

**A transfer counts when one leg is inside the account filter** (decided
2026-12-24): asked about one account alone, money sent to another is money
that left. With no account filter, or both legs inside it, it stays out. It is
never in a category, so a category filter leaves it out too. The answer says
how many were counted, and they are on a line of their own.

**No figure here adds two currencies.** A definition is answered in panels,
one per currency; "base" converts every row on its own first, through
`services/fx.py` (`reporting.Converting`), and lists what has no rate.
"""

from __future__ import annotations

from collections.abc import Iterator
from dataclasses import dataclass, field
from datetime import date as Date
from datetime import timedelta
from typing import NamedTuple

from sqlalchemy import String, select, type_coerce
from sqlalchemy.orm import Session, aliased

from ..errors import ValidationError
from ..models import (
    Account,
    Category,
    CategoryGroup,
    CategoryGroupRole,
    CategoryRole,
    FxPolicy,
    Household,
    Payee,
    ReimbursementState,
    Transaction,
)
from . import fx, reporting
from .net_worth import month_end

#: A series that is not somebody's category, payee or account.
UNSET = "unset"
TRANSFERS = "line:transfers"
SURPLUS = f"line:{reporting.REIMBURSEMENT_SURPLUS}"
SHORTFALL = f"line:{reporting.REIMBURSEMENT_SHORTFALL}"
#: The one series of a report that is not split, and the three of a flow.
TOTAL, IN, OUT, NET = "total", "in", "out", "net"

#: How many lines one panel will hold, largest first. A household has had
#: more payees than this; the answer then says it was cut, and its total is
#: still of every row.
MAX_SERIES = 1200


class Fact(NamedTuple):
    """One row of the ledger, as much of it as a report reads."""

    id: str
    #: ISO, which sorts and cuts to a month as text and costs no parsing.
    day: str
    amount: int
    account_id: str
    category_id: str | None
    group_id: str | None
    payee_id: str | None
    kind: str
    cleared: str
    reimbursed_by_id: str | None
    reimbursement: str | None
    #: The account on the other side of a transfer.
    other_account_id: str | None


class Hit(NamedTuple):
    """Something a flow report counts: usually one row, sometimes a claim."""

    way: str
    #: What it is classified and dated by.
    fact: Fact
    #: What adds up to it: the row itself, or a repayment and its expenses.
    parts: tuple[Fact, ...]
    line: str | None = None

    @property
    def amount(self) -> int:
        return sum(part.amount for part in self.parts)


class Ledger:
    """A household's rows and names, read once for everything a request draws."""

    def __init__(self, session: Session, household: Household, *, today: Date | None = None) -> None:
        self.session = session
        self.household = household
        self.today = today or Date.today()
        self.accounts: dict[str, tuple[str, str]] = {
            row[0]: (row[1], row[2])
            for row in session.execute(
                select(Account.id, Account.name, Account.currency)
                .where(Account.household_id == household.id)
                .order_by(Account.sort_order, Account.name)
            )
        }
        #: Busiest currency first, as every report's currency toggle has them.
        self.currencies = reporting.currencies_in_use(session, household.id)
        self.groups: dict[str, tuple[str, bool]] = {
            row[0]: (row[1], row[2] == CategoryGroupRole.income)
            for row in session.execute(
                select(CategoryGroup.id, CategoryGroup.name, CategoryGroup.role).where(
                    CategoryGroup.household_id == household.id
                )
            )
        }
        #: id -> (name, group, whether it is the Reimbursement category).
        self.categories: dict[str, tuple[str, str, bool]] = {
            row[0]: (row[1], row[2], row[3] == CategoryRole.reimbursement)
            for row in session.execute(
                select(Category.id, Category.name, Category.group_id, Category.role)
                .join(CategoryGroup, CategoryGroup.id == Category.group_id)
                .where(CategoryGroup.household_id == household.id)
            )
        }
        self._payees: dict[str, str] | None = None
        self._rates: fx.Rates | None = None
        self.rows = self._read()
        self._claims: list[tuple[Fact, tuple[Fact, ...]]] | None = None
        #: Repayments with an expense in another currency: no difference to state.
        self.mixed_claims = 0

    def _read(self) -> list[Fact]:
        """Every row, oldest first, labelled by `reporting.kind`.

        Columns, not objects: the register measured 863ms against 228ms for
        twenty thousand rows. The dates come as the text they are stored as.
        """
        other = aliased(Transaction)
        rows = self.session.execute(
            select(
                Transaction.id,
                type_coerce(Transaction.date, String),
                Transaction.amount,
                Transaction.account_id,
                Transaction.category_id,
                Category.group_id,
                Transaction.payee_id,
                reporting.kind(),
                type_coerce(Transaction.cleared, String),
                Transaction.reimbursed_by_id,
                type_coerce(Transaction.reimbursement, String),
                # A leg names its other account itself; one linked only by its
                # mirror row is asked there.
                Transaction.transfer_account_id,
                other.account_id,
            )
            .select_from(Transaction)
            .outerjoin(Payee, Payee.id == Transaction.payee_id)
            .outerjoin(Category, Category.id == Transaction.category_id)
            .outerjoin(CategoryGroup, CategoryGroup.id == Category.group_id)
            .outerjoin(other, other.id == Transaction.transfer_transaction_id)
            .where(Transaction.household_id == self.household.id)
            .order_by(Transaction.date, Transaction.created_at, Transaction.id)
        ).all()
        return [Fact(*row[:11], row[11] or row[12]) for row in rows]

    @property
    def payees(self) -> dict[str, str]:
        if self._payees is None:
            self._payees = {
                row[0]: row[1]
                for row in self.session.execute(
                    select(Payee.id, Payee.name).where(Payee.household_id == self.household.id)
                )
            }
        return self._payees

    @property
    def rates(self) -> fx.Rates:
        if self._rates is None:
            self._rates = fx.rates(self.session, self.household)
        return self._rates

    def currency(self, fact: Fact) -> str:
        return self.accounts[fact.account_id][1]

    def claims(self) -> list[tuple[Fact, tuple[Fact, ...]]]:
        """Each repayment that came to more or less than its expenses.

        `reporting.claim_lines` and `claim_side`, over rows in hand: only the
        Reimbursement category's rows are repayments, only expenses flagged
        ``expected`` are covered by one, and one with an expense in another
        currency has no difference to state.
        """
        if self._claims is not None:
            return self._claims
        covered: dict[str, list[Fact]] = {}
        for fact in self.rows:
            if fact.reimbursed_by_id and fact.reimbursement == ReimbursementState.expected:
                covered.setdefault(fact.reimbursed_by_id, []).append(fact)
        self._claims = []
        for fact in self.rows:
            if fact.kind != reporting.REIMBURSEMENT_INCOME or not fact.amount:
                continue
            expenses = covered.get(fact.id, [])
            foreign = sum(1 for one in expenses if self.currency(one) != self.currency(fact))
            if foreign:
                self.mixed_claims += 1
            line, _ = reporting.claim_side(
                fact.amount, sum(one.amount for one in expenses), len(expenses), foreign
            )
            if line is not None:
                self._claims.append((fact, (fact, *expenses)))
        return self._claims


# --------------------------------------------------------------------------- #
# What comes back
# --------------------------------------------------------------------------- #


@dataclass(slots=True)
class Series:
    """One line, one stack of bars, or one row of a table."""

    key: str
    #: The household's own name for it. None for a key the client words:
    #: `total`, `in`, `out`, `net`, `unset`, and the `line:` ones.
    name: str | None
    #: One figure per column. None where there is none to give: a balance
    #: before the account's first row, or at a month that has not come.
    values: list[int | None]
    total_minor: int = 0
    count: int = 0


@dataclass(slots=True)
class Panel:
    """The answer in one currency."""

    currency: str
    series: list[Series]
    total_minor: int
    count: int
    #: Months between the first row and today with no row of any kind on the
    #: accounts asked about: nothing was imported, not nothing was spent.
    missing_months: list[str]
    capped: bool = False


@dataclass(slots=True)
class Answer:
    since: Date
    until: Date
    #: The months, or the days that hold a row, `values` are aligned to.
    #: Empty for a report that is not over time.
    columns: list[str]
    panels: list[Panel]
    #: Transfer legs counted because only one side is inside the filter.
    transfers_counted: int
    excluded: dict[str, int]
    months_in_range: int
    months_with_activity: int
    #: Ids the definition names that this household no longer has.
    unresolved: dict[str, list[str]]
    converting: reporting.Converting | None = None


@dataclass(slots=True)
class BalancePart:
    """One account's share of a balance at a month's end."""

    account_id: str
    account_name: str
    currency: str
    opening_minor: int
    change_minor: int
    closing_minor: int
    #: In the base currency, when the report is; None when there is no rate.
    converted_minor: int | None = None


@dataclass(slots=True)
class Behind:
    """The rows behind one figure."""

    currency: str
    converted: bool
    #: The figure as the report shows it: spending is positive.
    figure_minor: int
    #: What the rows come to, in the ledger's own signs.
    total_minor: int
    count: int
    entries: list[reporting.Entry]
    capped: bool
    #: A balance is not made of one month's rows alone, so it says what each
    #: account opened the month with.
    balances: list[BalancePart] = field(default_factory=list)
    register: dict = field(default_factory=dict)


# --------------------------------------------------------------------------- #
# Answering
# --------------------------------------------------------------------------- #


def run(ledger: Ledger, definition: dict) -> Answer:
    """What a validated definition asks for."""
    return _Report(ledger, definition).answer()


def behind(
    ledger: Ledger,
    definition: dict,
    *,
    currency: str,
    series: str | None = None,
    column: str | None = None,
    limit: int = reporting.DRILL_CEILING,
) -> Behind:
    """The rows behind one figure of :func:`run`'s answer.

    ``currency`` is the panel's, ``series`` a series' key and ``column`` one
    of its columns; without them, the panel's total.
    """
    return _Report(ledger, definition).behind(currency, series, column, limit)


class _Report:
    def __init__(self, ledger: Ledger, definition: dict) -> None:
        self.ledger = ledger
        self.definition = definition
        self.measure: str = definition["measure"]
        self.by: str = definition["by"]
        self.split: str | None = definition["split"]
        self.mode: str = definition["currency"]
        filters = definition["filters"]
        self.accounts = None if filters["accounts"] is None else set(filters["accounts"])
        self.payees = None if filters["payees"] is None else set(filters["payees"])
        self.cleared: str | None = filters["cleared"]
        self.uncategorised = False
        self.categories: set[str] | None = None
        chosen = filters["categories"]
        if chosen is not None:
            self.uncategorised = chosen["uncategorised"]
            groups = set(chosen["groups"])
            self.categories = set(chosen["ids"]) | {
                cid for cid, (_, group, _) in ledger.categories.items() if group in groups
            }
        self.converting = reporting.Converting(ledger.rates) if self.mode == "base" else None
        self.since, self.until = self._window()

    # -- which rows ----------------------------------------------------------

    def _in_scope(self, fact: Fact) -> bool:
        """The account and the currency: what a balance reads too."""
        if self.accounts is not None and fact.account_id not in self.accounts:
            return False
        return self.mode in ("split", "base") or self.ledger.currency(fact) == self.mode

    def _asked_for(self, fact: Fact) -> bool:
        """The filters only a flow has."""
        if self.cleared is not None and fact.cleared != self.cleared:
            return False
        if self.payees is not None and fact.payee_id not in self.payees:
            return False
        if self.categories is None:
            return True
        if fact.category_id is None:
            return self.uncategorised
        return fact.category_id in self.categories

    def hits(self) -> Iterator[Hit]:
        """Everything this report counts, over all dates, oldest first per kind.

        Rows that move no money are counted nowhere, as on Income vs Expense.
        """
        counted = reporting.COUNTED
        for fact in self.ledger.rows:
            if not fact.amount or not self._in_scope(fact):
                continue
            if fact.kind in counted:
                if self._asked_for(fact):
                    yield Hit(fact.kind, fact, (fact,))
            elif (
                fact.kind == reporting.TRANSFER
                and self.accounts is not None
                and self.categories is None
                and fact.other_account_id not in self.accounts
                and self._asked_for(fact)
            ):
                way = reporting.INCOME if fact.amount > 0 else reporting.EXPENSE
                yield Hit(way, fact, (fact,), TRANSFERS)
        for payment, parts in self.ledger.claims():
            if self._in_scope(payment) and self._asked_for(payment):
                surplus = sum(part.amount for part in parts) > 0
                yield Hit(
                    reporting.INCOME if surplus else reporting.EXPENSE,
                    payment,
                    parts,
                    SURPLUS if surplus else SHORTFALL,
                )

    def _measured(self, way: str) -> bool:
        if self.measure == "spend":
            return way == reporting.EXPENSE
        if self.measure == "income":
            return way == reporting.INCOME
        return True

    def _window(self) -> tuple[Date, Date]:
        asked, today = self.definition["range"], self.ledger.today
        preset = asked.get("preset")
        this_month = today.replace(day=1)
        if preset is None:
            return Date.fromisoformat(asked["since"]), Date.fromisoformat(asked["until"])
        if preset == "this_year":
            return Date(today.year, 1, 1), today
        if preset == "last_year":
            return Date(today.year - 1, 1, 1), Date(today.year - 1, 12, 31)
        if preset == "all":
            if self.measure == "balance":
                days = [fact.day for fact in self.ledger.rows if self._in_scope(fact)]
                days = [min(days), today.isoformat()] if days else []
            else:
                days = [hit.fact.day for hit in self.hits() if self._measured(hit.way)]
            if not days:
                return this_month, today
            return Date.fromisoformat(min(days)), Date.fromisoformat(max(days))
        # The latest n months that have ended, so the last column is a whole one.
        until = this_month - timedelta(days=1)
        months = until.year * 12 + until.month - 1 - (int(preset.removeprefix("latest_")) - 1)
        return Date(months // 12, months % 12 + 1, 1), until

    # -- naming --------------------------------------------------------------

    def _key(self, dimension: str | None, hit: Hit) -> str:
        fact = hit.fact
        if dimension is None:
            return TOTAL
        if dimension == "month":
            return fact.day[:7]
        if dimension == "day":
            return fact.day
        if dimension == "account":
            return fact.account_id
        # A claim's payment has a payee like any row; a transfer's other side
        # is one of the household's own accounts.
        if hit.line and (dimension != "payee" or hit.line == TRANSFERS):
            return hit.line
        value = {
            "category": fact.category_id,
            "group": fact.group_id,
            "payee": fact.payee_id,
        }[dimension]
        return value or UNSET

    def _name(self, dimension: str | None, key: str) -> str | None:
        ledger = self.ledger
        names = {
            "account": ledger.accounts,
            "category": ledger.categories,
            "group": ledger.groups,
        }.get(dimension or "")
        if names is not None:
            return names[key][0] if key in names else None
        return ledger.payees.get(key) if dimension == "payee" else None

    def _series_of(self, hit: Hit) -> tuple[str, ...]:
        """Which series a hit is on. A flow's are read twice: its side, and net."""
        if self.measure == "flow":
            return (IN if hit.way == reporting.INCOME else OUT, NET)
        return (self._key(self.split if self._over_time else self.by, hit),)

    @property
    def _over_time(self) -> bool:
        return self.by in ("month", "day")

    # -- the figures ---------------------------------------------------------

    def _figure(self, hit: Hit, converting: reporting.Converting | None) -> int | None:
        """What a hit adds to a total in the ledger's own signs, or None."""
        if converting is None:
            return hit.amount
        code, day = self.ledger.currency(hit.fact), Date.fromisoformat(hit.fact.day)
        month = hit.fact.day[:7]
        if len(hit.parts) == 1:
            return converting.row(hit.amount, code, day, month)
        figure = converting.claim([part.amount for part in hit.parts], code, day, month)
        if figure is None:
            converting.row(hit.fact.amount, code, day, month)  # lists it as left out
        return figure

    def _panel_code(self, fact: Fact) -> str:
        return self.converting.base if self.converting else self.ledger.currency(fact)

    def answer(self) -> Answer:
        months = reporting.months_between(self.since, self.until)
        columns, panels, transfers = (
            self._balances(months) if self.measure == "balance" else self._flows(months)
        )
        first, last = self.since.isoformat(), self.until.isoformat()
        scoped = [fact for fact in self.ledger.rows if self._in_scope(fact)]
        active = {fact.day[:7] for fact in scoped if first <= fact.day <= last}
        return Answer(
            since=self.since,
            until=self.until,
            columns=columns,
            panels=panels,
            transfers_counted=transfers,
            excluded=self._excluded(first, last),
            months_in_range=len(months),
            months_with_activity=len(active),
            unresolved=self._unresolved(),
            converting=self.converting,
        )

    def _flows(self, months: list[str]) -> tuple[list[str], list[Panel], int]:
        first, last = self.since.isoformat(), self.until.isoformat()
        sign = -1 if self.measure == "spend" else 1
        #: currency -> series -> column -> figure, and rows behind each series.
        cells: dict[str, dict[str, dict[str, int]]] = {}
        counts: dict[str, dict[str, int]] = {}
        totals: dict[str, list[int]] = {}
        days: set[str] = set()
        transfers = 0
        for hit in self.hits():
            if not first <= hit.fact.day <= last or not self._measured(hit.way):
                continue
            figure = self._figure(hit, self.converting)
            if figure is None:
                continue
            transfers += hit.line == TRANSFERS
            code = self._panel_code(hit.fact)
            column = self._key(self.by, hit) if self._over_time else ""
            if self.by == "day":
                days.add(column)
            mine = cells.setdefault(code, {})
            for key in self._series_of(hit):
                line = mine.setdefault(key, {})
                line[column] = line.get(column, 0) + sign * figure
                tally = counts.setdefault(code, {})
                tally[key] = tally.get(key, 0) + 1
            total = totals.setdefault(code, [0, 0])
            total[0] += sign * figure
            total[1] += 1
        columns = sorted(days) if self.by == "day" else months if self._over_time else []
        dimension = self.split if self._over_time else self.by
        panels = []
        for code in self._panel_order(cells):
            series = [
                Series(
                    key=key,
                    name=self._name(dimension, key),
                    values=[line.get(column, 0) for column in columns],
                    total_minor=sum(line.values()),
                    count=counts[code][key],
                )
                for key, line in cells[code].items()
            ]
            if self.measure == "flow":
                # All three, in the order they are read, whatever is missing.
                have = {one.key: one for one in series}
                series = [
                    have.get(key) or Series(key=key, name=None, values=[0] * len(columns))
                    for key in (IN, OUT, NET)
                ]
            else:
                series.sort(
                    key=lambda one: (one.key.startswith("line:"), -one.total_minor, one.name or "")
                )
            panels.append(
                Panel(
                    currency=code,
                    series=series[:MAX_SERIES],
                    total_minor=totals[code][0],
                    count=totals[code][1],
                    missing_months=self._missing(code, months),
                    capped=len(series) > MAX_SERIES,
                )
            )
        return columns, panels, transfers

    def _panel_order(self, found) -> list[str]:
        """Currencies with something to show, busiest in the ledger first."""
        if self.converting is not None:
            return [code for code in (self.converting.base,) if code in found]
        return [code for code in self.ledger.currencies if code in found]

    def _missing(self, code: str, months: list[str]) -> list[str]:
        """Months nobody imported, among those the ledger should know about.

        A month before the accounts' first row or still running is not a gap.
        """
        held = {
            fact.day[:7]
            for fact in self.ledger.rows
            if self._in_scope(fact) and (self.converting or self.ledger.currency(fact) == code)
        }
        if not held:
            return []
        first, running = min(held), self.ledger.today.isoformat()[:7]
        return [month for month in months if first < month < running and month not in held]

    def _excluded(self, first: str, last: str) -> dict[str, int]:
        """Rows the filters let through and a flow report still leaves out."""
        out = {"transfers": 0, "opening_balances": 0, "reimbursements": 0}
        if self.measure == "balance":
            return out
        inside = self.accounts
        for fact in self.ledger.rows:
            if not first <= fact.day <= last or not self._in_scope(fact):
                continue
            if fact.kind in reporting.SET_APART:
                if fact.amount and self._asked_for(fact):
                    out["reimbursements"] += 1
            elif fact.kind in (reporting.TRANSFER, reporting.OPENING_BALANCE):
                # Neither is ever in a category, so a report about some
                # categories did not leave them out: it never asked for them.
                if self.categories is not None or not self._asked_for(fact):
                    continue
                if fact.kind == reporting.OPENING_BALANCE:
                    out["opening_balances"] += 1
                elif inside is None or fact.other_account_id in inside:
                    out["transfers"] += 1
        return out

    def _unresolved(self) -> dict[str, list[str]]:
        """Ids in the filters that are nobody's any more.

        Deletes are hard here, so a saved report can outlive what it names.
        It is told, rather than dropped: a filter with nothing left in it
        matches nothing, and a report that quietly showed everything instead
        would be about something nobody asked.
        """
        filters, ledger = self.definition["filters"], self.ledger
        chosen = filters["categories"] or {"groups": [], "ids": []}
        asked = {
            "accounts": (filters["accounts"] or [], ledger.accounts),
            "groups": (chosen["groups"], ledger.groups),
            "categories": (chosen["ids"], ledger.categories),
            "payees": (filters["payees"] or [], ledger.payees if filters["payees"] else {}),
        }
        gone = {name: [one for one in ids if one not in known] for name, (ids, known) in asked.items()}
        return {name: ids for name, ids in gone.items() if ids}

    # -- balances ------------------------------------------------------------

    def _balance_date(self, month: str) -> Date | None:
        """The date a month's balance is struck on: its end, or today while it
        runs. None for a month that has not come."""
        end = month_end(Date.fromisoformat(f"{month}-01"))
        today = self.ledger.today
        if end <= today:
            return min(end, self.until) if month == self.until.isoformat()[:7] else end
        return today if month == today.isoformat()[:7] else None

    def _running(self) -> dict[str, list[tuple[str, int]]]:
        """account -> (day, balance after that day's rows), oldest first."""
        out: dict[str, list[tuple[str, int]]] = {}
        for fact in self.ledger.rows:
            if not self._in_scope(fact):
                continue
            mine = out.setdefault(fact.account_id, [])
            if mine and mine[-1][0] == fact.day:
                mine[-1] = (fact.day, mine[-1][1] + fact.amount)
            else:
                mine.append((fact.day, (mine[-1][1] if mine else 0) + fact.amount))
        return out

    @staticmethod
    def _at(steps: list[tuple[str, int]], day: str) -> int | None:
        """The balance at the end of ``day``; None before the first row."""
        found = None
        for when, balance in steps:
            if when > day:
                break
            found = balance
        return found

    def _balances(self, months: list[str]) -> tuple[list[str], list[Panel], int]:
        running = self._running()
        dates = [self._balance_date(month) for month in months]
        lines: dict[str, dict[str, list[int | None]]] = {}
        # A currency's accounts, one at a time, each converted at the date the
        # balance is struck on -- the way Net worth does it -- and then added.
        for account_id, steps in running.items():
            currency = self.ledger.accounts[account_id][1]
            code = self.converting.base if self.converting else currency
            values: list[int | None] = []
            at = 0
            for month, on in zip(months, dates, strict=True):
                if on is None:
                    values.append(None)
                    continue
                day = on.isoformat()
                while at < len(steps) and steps[at][0] <= day:
                    at += 1
                value = steps[at - 1][1] if at else None
                if value is not None and self.converting is not None:
                    value = self.converting.row(value, currency, on, month, policy=FxPolicy.spot)
                values.append(value)
            if all(value is None for value in values):
                continue
            key = account_id if self.split == "account" else TOTAL
            mine = lines.setdefault(code, {})
            mine[key] = values if key not in mine else [_plus(*two) for two in zip(mine[key], values, strict=True)]
        panels = []
        for code in self._panel_order(lines):
            series = [
                Series(
                    key=key,
                    name=self._name(self.split, key),
                    values=values,
                    total_minor=next((v for v in reversed(values) if v is not None), 0),
                )
                for key, values in lines[code].items()
            ]
            if self.split == "account":
                order = {account_id: n for n, account_id in enumerate(self.ledger.accounts)}
                series.sort(key=lambda one: order[one.key])
            panels.append(
                Panel(
                    currency=code,
                    series=series[:MAX_SERIES],
                    total_minor=sum(one.total_minor for one in series),
                    count=0,
                    missing_months=self._missing(code, months),
                    capped=len(series) > MAX_SERIES,
                )
            )
        return months, panels, 0

    # -- the rows behind a figure --------------------------------------------

    def behind(self, currency: str, series: str | None, column: str | None, limit: int) -> Behind:
        first, last = self.since.isoformat(), self.until.isoformat()
        if column is not None and not self._over_time:
            column = None
        if self.measure == "balance":
            return self._behind_balance(currency, series, column, limit)
        found: list[tuple[Hit, int]] = []
        for hit in self.hits():
            if not first <= hit.fact.day <= last or not self._measured(hit.way):
                continue
            if self._panel_code(hit.fact) != currency:
                continue
            if column is not None and self._key(self.by, hit) != column:
                continue
            if series is not None and series not in self._series_of(hit):
                continue
            figure = self._figure(hit, self.converting)
            if figure is not None:
                found.append((hit, figure))
        total = sum(figure for _, figure in found)
        parts = [(part, hit.fact) for hit, _ in found for part in hit.parts]
        parts.sort(key=lambda one: one[0].day, reverse=True)
        register = self._register(currency, series, column)
        if parts:
            # A repayment's expenses can be months older than the repayment.
            register["since"] = min(register["since"], Date.fromisoformat(parts[-1][0].day))
        return Behind(
            currency=currency,
            converted=self.converting is not None,
            figure_minor=-total if self.measure == "spend" else total,
            total_minor=total,
            count=len(parts),
            entries=self._entries(parts[:limit]),
            capped=len(parts) > limit,
            register=register,
        )

    def _behind_balance(self, currency: str, series: str | None, column: str | None, limit: int) -> Behind:
        months = reporting.months_between(self.since, self.until)
        month = column if column in months else None
        if month is None:
            # The figure of a "one number" view, and of a line's last point.
            month = next((one for one in reversed(months) if self._balance_date(one)), months[0])
        on = self._balance_date(month)
        day = on.isoformat() if on else f"{month}-01"
        before = (Date.fromisoformat(f"{month}-01") - timedelta(days=1)).isoformat()
        balances: list[BalancePart] = []
        figure = 0
        for account_id, steps in self._running().items():
            name, code = self.ledger.accounts[account_id]
            if (self.converting is None and code != currency) or series not in (
                None,
                TOTAL,
                account_id,
            ):
                continue
            closing = self._at(steps, day)
            if closing is None or on is None:
                continue
            opening = self._at(steps, before) or 0
            converted = None
            if self.converting is not None:
                converted = self.converting.row(closing, code, on, month, policy=FxPolicy.spot)
            figure += (converted or 0) if self.converting is not None else closing
            balances.append(
                BalancePart(account_id, name, code, opening, closing - opening, closing, converted)
            )
        inside = {one.account_id for one in balances}
        rows = [
            (fact, fact)
            for fact in reversed(self.ledger.rows)
            if fact.account_id in inside and f"{month}-01" <= fact.day <= day
        ]
        return Behind(
            currency=currency,
            converted=self.converting is not None,
            figure_minor=figure,
            total_minor=figure,
            count=len(rows),
            entries=self._entries(rows[:limit], convert=False),
            capped=len(rows) > limit,
            balances=balances,
            register=self._register(currency, series, month),
        )

    def _entries(self, parts: list[tuple[Fact, Fact]], *, convert: bool = True) -> list[reporting.Entry]:
        """Rows as the pop-up lists them, each converted as the figure was:
        at its own date's rate, or its repayment's for a claim's rows."""
        entries = entries_of(self.ledger, [part for part, _ in parts])
        if self.converting is not None and convert:
            for entry, (_, owner) in zip(entries, parts, strict=True):
                done = self.ledger.rates.convert(
                    entry.amount_minor, entry.currency, Date.fromisoformat(owner.day)
                )
                if done is not None:
                    entry.converted_minor, entry.rate = done.amount_minor, done.rate_used
        return entries

    def _register(self, currency: str, series: str | None, column: str | None) -> dict:
        """The Transactions filters that come nearest to one figure.

        Nearest, because the register lists rows and this counts money: it has
        no way to say "only transfers that left these accounts". What it is
        opened on never shows fewer rows than the figure is made of.
        """
        since, until = self.since.isoformat(), self.until.isoformat()
        if column is not None:
            since = max(since, column if len(column) == 10 else f"{column}-01")
            end = column if len(column) == 10 else month_end(Date.fromisoformat(f"{column}-01")).isoformat()
            until = min(until, end)
        accounts = None if self.accounts is None else sorted(self.accounts & set(self.ledger.accounts))
        dimension = self.split if self._over_time else self.by
        picked = series if series not in (None, TOTAL, IN, OUT, NET) else None
        if picked and dimension == "account":
            accounts = [picked]
        categories, uncategorised = self._register_categories(series, dimension, picked)
        payee_ids = None if self.payees is None else sorted(self.payees)
        if picked and dimension == "payee" and picked in self.ledger.payees:
            payee_ids = [picked]
        names = [self.ledger.payees[one] for one in payee_ids or [] if one in self.ledger.payees]
        return {
            "since": Date.fromisoformat(since),
            "until": Date.fromisoformat(until),
            "accounts": accounts,
            "categories": categories,
            "uncategorised": uncategorised,
            "payees": names or None,
            "cleared": self.cleared,
            "currencies": None if self.converting is not None else [currency],
        }

    def _register_categories(
        self, series: str | None, dimension: str | None, picked: str | None
    ) -> tuple[list[str] | None, bool]:
        """Category ids to tick, or None for every one, and "needs a category"."""
        # A transfer has no category, and a repayment's expenses are in any.
        if self.measure == "balance" or picked in (TRANSFERS, SURPLUS, SHORTFALL):
            return None, True
        known = self.ledger.categories
        if picked and dimension in ("category", "group"):
            if picked == UNSET:
                return [], True
            if dimension == "category":
                return [picked], False
            return sorted(cid for cid, (_, group, _) in known.items() if group == picked), False
        side = {"spend": OUT, "income": IN}.get(self.measure, series)
        if self.categories is None and side not in (IN, OUT):
            return None, True
        ids, uncategorised = [], self.uncategorised if self.categories is not None else side != IN
        for cid, (_, group, _) in known.items():
            if self.categories is not None and cid not in self.categories:
                continue
            income = self.ledger.groups[group][1]
            if side == IN and not income or side == OUT and income:
                continue
            ids.append(cid)
        # A transfer counted under an account filter has no category, and the
        # register would hide it behind any category tick.
        if self.categories is None and self.accounts is not None:
            return None, True
        return sorted(ids), uncategorised


def entries_of(ledger: Ledger, facts: list[Fact]) -> list[reporting.Entry]:
    """These rows with their names and memos, in the order given."""
    ids = [fact.id for fact in facts]
    memos: dict[str, str | None] = {}
    for start in range(0, len(ids), 500):
        for row_id, memo in ledger.session.execute(
            select(Transaction.id, Transaction.memo).where(
                Transaction.id.in_(ids[start : start + 500])
            )
        ):
            memos[row_id] = memo
    out = []
    for fact in facts:
        account, currency = ledger.accounts[fact.account_id]
        category = ledger.categories.get(fact.category_id or "")
        out.append(
            reporting.Entry(
                id=fact.id,
                date=Date.fromisoformat(fact.day),
                account_name=account,
                payee_name=ledger.payees.get(fact.payee_id or ""),
                category_name=category[0] if category else None,
                memo=memos.get(fact.id),
                amount_minor=fact.amount,
                currency=currency,
            )
        )
    return out


def _plus(one: int | None, other: int | None) -> int | None:
    if one is None:
        return other
    return one if other is None else one + other


def known_currency(ledger: Ledger, code: str) -> str:
    """``code`` if a panel could be in it; refused otherwise, never emptied."""
    code = code.upper()
    if code not in {*ledger.currencies, ledger.household.base_currency.upper()}:
        raise ValidationError(
            f"no account is in {code}", code="report.no_such_currency", params={"currency": code}
        )
    return code
