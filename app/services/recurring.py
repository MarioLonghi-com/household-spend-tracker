"""Recurring payments, found in the rows (#72).

Detected, never declared, and nothing is stored: a stream is a consequence of
the rows, worked out each time the report is opened. So nobody confirms or
rejects one either (decided 2026-12-26) -- a wrong guess stays in the list and
in the year's total until the rows say otherwise, and the screen says so.

How one is found:

- **By payee, in the account's own currency.** Payees and payee rules already
  turn a bank's spellings into one name. A payee whose rows as a whole have no
  rhythm is tried again one amount at a time, which is how two subscriptions
  from one company are told apart.
- **By the gap between payments in days**, never "one per calendar month":
  a payment every four weeks is 13 a year, and a monthly test rejects it in
  the month it falls in twice.
- **Allowing for a missed or doubled one.** Three gaps in four have to fit, so
  a month nobody imported does not end a stream.

Transfers between the household's own accounts, opening balances and work
expenses are not in it: `reporting.kind` says which rows those are.

**The next 90 days are a projection inferred from these streams alone**, with
estimated dates and amounts. They are not scheduled payments.
"""

from __future__ import annotations

from collections import Counter
from dataclasses import dataclass, field
from datetime import date as Date
from datetime import timedelta
from statistics import median_low

from . import reporting
from .net_worth import month_end
from .report_engine import Fact, Ledger


@dataclass(frozen=True, slots=True)
class Cadence:
    key: str
    per_year: int
    #: The gap in days, and how far off it one may be.
    days: int
    slack: int
    #: Whole months to the next one; 0 for a cadence counted in days.
    months: int = 0


CADENCES = (
    Cadence("weekly", 52, 7, 1),
    Cadence("two_weekly", 26, 14, 2),
    Cadence("four_weekly", 13, 28, 1),
    Cadence("monthly", 12, 30, 4, months=1),
    Cadence("two_monthly", 6, 61, 6, months=2),
    Cadence("quarterly", 4, 91, 9, months=3),
    Cadence("half_yearly", 2, 182, 14, months=6),
    Cadence("yearly", 1, 365, 21, months=12),
)

#: Three gaps in four, as a fraction in integers.
FIT = (3, 4)
#: How close two amounts are to be "the same price", in percent.
SAME = 1
#: How many of the latest payments the typical amount is read from.
RECENT = 6
#: A stream whose last payment is older than this is history, not "stopped".
FORGET_DAYS = 550
AHEAD = timedelta(days=90)


@dataclass(slots=True)
class PriceChange:
    #: What it was before, in the ledger's sign, and the first row at the new price.
    from_minor: int
    since: Date


@dataclass(slots=True)
class Stream:
    key: str
    payee_id: str
    payee_name: str
    category_id: str | None
    category_name: str | None
    currency: str
    #: Money in: a salary rather than a bill.
    income: bool
    cadence: Cadence
    #: In the ledger's sign: a payment is negative.
    typical_minor: int
    year_minor: int
    first: Date
    last: Date
    #: When the next is due by the rhythm. For a stream that stopped, the date
    #: it was missed on.
    next: Date
    stopped: bool
    varies: bool
    seen_twice: bool
    change: PriceChange | None
    rows: list[Fact] = field(default_factory=list)


@dataclass(slots=True)
class Expected:
    """One payment the next 90 days would hold if a stream keeps its rhythm."""

    date: Date
    stream: str
    payee_name: str
    amount_minor: int
    currency: str


def streams(ledger: Ledger) -> list[Stream]:
    """Every rhythm in the rows, the dearest year first within its currency."""
    by_payee: dict[tuple[str, str, bool], list[Fact]] = {}
    latest: dict[str, str] = {}
    today = ledger.today.isoformat()
    for fact in ledger.rows:
        if fact.day > today:
            continue
        latest[fact.account_id] = fact.day
        if not fact.amount or not fact.payee_id or fact.kind not in reporting.COUNTED:
            continue
        income = fact.kind == reporting.INCOME
        if income != (fact.amount > 0):
            # A refund, or an income row taken back: not one of the payments.
            continue
        by_payee.setdefault((fact.payee_id, ledger.currency(fact), income), []).append(fact)
    found: list[Stream] = []
    for (payee_id, currency, income), rows in by_payee.items():
        key = f"{payee_id}.{currency}.{'in' if income else 'out'}"
        whole = _stream(ledger, key, payee_id, currency, income, rows, latest)
        if whole is not None:
            found.append(whole)
            continue
        prices = Counter(row.amount for row in rows)
        for amount, times in prices.items():
            if times < 3 or times == len(rows):
                continue
            same = [row for row in rows if row.amount == amount]
            one = _stream(ledger, f"{key}.{abs(amount)}", payee_id, currency, income, same, latest)
            if one is not None:
                found.append(one)
    found.sort(key=lambda one: (one.currency, one.year_minor, one.payee_name))
    return found


def _stream(
    ledger: Ledger,
    key: str,
    payee_id: str,
    currency: str,
    income: bool,
    rows: list[Fact],
    latest: dict[str, str],
) -> Stream | None:
    days = [Date.fromisoformat(row.day) for row in rows]
    cadence = cadence_of(days, [row.amount for row in rows])
    if cadence is None:
        return None
    last = days[-1]
    due = _after(last, cadence, last.day)
    # Judged by what has been imported, not by the calendar: an account whose
    # last statement is from June has not stopped paying anybody since.
    known_to = Date.fromisoformat(max(latest[row.account_id] for row in rows[-3:]))
    stopped = known_to > due + timedelta(days=max(cadence.slack * 2, cadence.days // 2))
    if stopped and (ledger.today - last).days > FORGET_DAYS:
        return None
    if not stopped:
        while due < ledger.today:
            due = _after(due, cadence, last.day)
    typical, varies, change = _price(rows, cadence)
    newest = rows[-1]
    category = ledger.categories.get(newest.category_id or "")
    return Stream(
        key=key,
        payee_id=payee_id,
        payee_name=ledger.payees.get(payee_id, ""),
        category_id=newest.category_id,
        category_name=category[0] if category else None,
        currency=currency,
        income=income,
        cadence=cadence,
        typical_minor=typical,
        year_minor=typical * cadence.per_year,
        first=days[0],
        last=last,
        next=due,
        stopped=stopped,
        varies=varies,
        seen_twice=len(rows) == 2,
        change=change,
        rows=rows,
    )


def cadence_of(days: list[Date], amounts: list[int]) -> Cadence | None:
    """The rhythm of these dates, oldest first, or None when there is none."""
    gaps = [(b - a).days for a, b in zip(days, days[1:], strict=False) if b != a]
    if not gaps:
        return None
    if len(gaps) == 1:
        return _seen_twice(days[0], days[-1], gaps[0], amounts)
    for cadence in CADENCES:
        fits = sum(1 for gap in gaps if abs(gap - cadence.days) <= cadence.slack)
        if fits * FIT[1] < len(gaps) * FIT[0]:
            continue
        if cadence.key == "four_weekly" and _same_day_of_month(days):
            # February to March is 28 days apart for a monthly payment too.
            continue
        if cadence.key == "monthly" and all(abs(gap - 28) <= 1 for gap in gaps):
            continue
        return cadence if _amounts_fit(cadence, amounts) else None
    return None


def _seen_twice(first: Date, last: Date, gap: int, amounts: list[int]) -> Cadence | None:
    """Two payments are a rhythm only when they are plainly the same payment:
    the same price a month apart, or much the same one a longer time apart."""
    for cadence in CADENCES:
        if cadence.months and abs(gap - cadence.days) <= cadence.slack:
            loose = 0 if cadence.months == 1 else 10
            if _near(amounts[0], amounts[-1], loose) and _same_day_of_month([first, last]):
                return cadence
    return None


def _same_day_of_month(days: list[Date]) -> bool:
    """Whether these keep to one day of the month, give or take a weekend."""
    # Counted from the month's end too, so the 31st, the 30th and the 28th of
    # February are one day.
    usual = median_low([day.day for day in days])
    near = sum(
        1
        for day in days
        if abs(day.day - usual) <= 3 or (usual > 27 and day == month_end(day))
    )
    return near * FIT[1] >= len(days) * FIT[0]


def _amounts_fit(cadence: Cadence, amounts: list[int]) -> bool:
    """A weekly shop is a habit, not a commitment: the shorter the rhythm, the
    closer the amounts have to be. An energy bill may swing with the seasons."""
    percent = 20 if not cadence.months else 60
    usual = median_low(amounts)
    near = sum(1 for amount in amounts if _near(amount, usual, percent))
    return near * FIT[1] >= len(amounts) * FIT[0]


def _near(one: int, other: int, percent: int) -> bool:
    return abs(one - other) * 100 <= abs(other) * percent


def _price(rows: list[Fact], cadence: Cadence) -> tuple[int, bool, PriceChange | None]:
    """``(typical, varies, change)``.

    A price that has held for two payments -- one, for a yearly bill -- is the
    typical amount as it stands, and what it replaced is the change. Otherwise
    the typical amount is the middle one of the latest few.
    """
    amounts = [row.amount for row in rows]
    now = amounts[-1]
    start = len(amounts) - 1
    while start and _near(amounts[start - 1], now, SAME):
        start -= 1
    held = len(amounts) - start
    settled = held >= (1 if cadence.per_year <= 2 else 2)
    if settled:
        if not start:
            return now, False, None
        was = amounts[start - 1]
        before = [amount for amount in amounts[:start] if _near(amount, was, SAME)]
        steady = len(before) * FIT[1] >= start * FIT[0]
        if steady:
            return now, False, PriceChange(was, Date.fromisoformat(rows[start].day))
    recent = amounts[-RECENT:]
    typical = median_low(recent)
    near = sum(1 for amount in recent if _near(amount, typical, 10))
    return typical, near * FIT[1] < len(recent) * FIT[0], None


def _after(day: Date, cadence: Cadence, usual_day: int) -> Date:
    if not cadence.months:
        return day + timedelta(days=cadence.days)
    months = day.year * 12 + day.month - 1 + cadence.months
    first = Date(months // 12, months % 12 + 1, 1)
    return first.replace(day=min(usual_day, month_end(first).day))


def expected(found: list[Stream], today: Date) -> list[Expected]:
    """What the payments still running would come to in the next 90 days."""
    out: list[Expected] = []
    for stream in found:
        if stream.stopped or stream.income:
            continue
        due = stream.next
        while due <= today + AHEAD:
            out.append(
                Expected(due, stream.key, stream.payee_name, stream.typical_minor, stream.currency)
            )
            due = _after(due, stream.cadence, stream.last.day)
    out.sort(key=lambda one: (one.date, one.payee_name))
    return out
