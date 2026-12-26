"""Recurring payments, detected from the rows (#72).

The cadence tests run on dates alone; the rest on a ledger with two
currencies and two households.
"""

from __future__ import annotations

from datetime import date, timedelta

import pytest

from app.audit.batch import batch
from app.models import BatchKind, ReimbursementState
from app.services import payees as payee_service
from app.services import recurring, report_engine
from tests import test_reporting as base
from tests.test_reporting import _add

categorised = base.categorised
TODAY = date(2026, 12, 20)


def _every(start: date, days: int, times: int) -> list[date]:
    return [start + timedelta(days=days * n) for n in range(times)]


def _monthly(day: int, months: range, year: int = 2026) -> list[date]:
    return [date(year, month, min(day, 28) if month == 2 else day) for month in months]


@pytest.mark.parametrize(
    ("days", "key", "per_year"),
    [
        (_every(date(2026, 1, 5), 7, 8), "weekly", 52),
        (_every(date(2026, 1, 5), 14, 6), "two_weekly", 26),
        # The one a monthly test gets wrong: 13 a year, not 12.
        (_every(date(2026, 1, 5), 28, 6), "four_weekly", 13),
        (_monthly(1, range(1, 7)), "monthly", 12),
        # 28 days apart in February, which four-weekly is too.
        ([date(2026, 2, 1), date(2026, 3, 1), date(2026, 4, 1)], "monthly", 12),
        # The last day of the month moves between the 28th and the 31st.
        ([date(2026, 1, 31), date(2026, 2, 28), date(2026, 3, 31), date(2026, 4, 30)], "monthly", 12),
        ([date(2026, m, 20) for m in (2, 4, 6, 8)], "two_monthly", 6),
        ([date(2026, m, 20) for m in (2, 5, 8, 11)], "quarterly", 4),
        ([date(2025, 3, 10), date(2025, 9, 10), date(2026, 3, 10)], "half_yearly", 2),
        ([date(2024, 3, 10), date(2025, 3, 12), date(2026, 3, 9)], "yearly", 1),
        # One month nobody imported does not end it.
        (_monthly(8, range(1, 6)) + _monthly(8, range(7, 12)), "monthly", 12),
    ],
)
def test_a_rhythm_is_found_by_days(days, key, per_year):
    found = recurring.cadence_of(days, [-1_000] * len(days))
    assert found is not None
    assert (found.key, found.per_year) == (key, per_year)


@pytest.mark.parametrize(
    ("days", "amounts"),
    [
        # A shop visited when there is a reason to.
        ([date(2026, 1, 3), date(2026, 1, 9), date(2026, 2, 2), date(2026, 2, 4)], [-1_000] * 4),
        # Every week, for whatever was in the basket: a habit.
        (_every(date(2026, 1, 3), 7, 6), [-1_000, -4_300, -2_500, -800, -6_100, -3_000]),
        # Twice, a month apart, at two prices.
        ([date(2026, 1, 3), date(2026, 2, 3)], [-1_000, -1_500]),
        ([date(2026, 1, 3)], [-1_000]),
        ([date(2026, 1, 3), date(2026, 1, 3)], [-1_000, -1_000]),
    ],
)
def test_no_rhythm_is_claimed_where_there_is_none(days, amounts):
    assert recurring.cadence_of(days, amounts) is None


@pytest.fixture()
def pay(session, household, owner):
    def add(account, name, rows, category=None, house=household, by=owner):
        with batch(session, kind=BatchKind.manual, actor_id=by.id, household_id=house.id):
            payee = payee_service.get_or_create(session, house.id, name)
        made = [
            _add(session, house, by, account, when=when, amount=amount, category=category, payee=payee)
            for when, amount in rows
        ]
        session.commit()
        return made

    return add


def _streams(session, household, today=TODAY):
    ledger = report_engine.Ledger(session, household, today=today)
    return {one.payee_name: one for one in recurring.streams(ledger)}


def test_a_stream_says_what_a_year_costs_and_when_the_next_is_due(
    session, household, other_household, member, accounts, categorised, pay
):
    pay(accounts["checking"], "Landlord", [(d, -115_000) for d in _monthly(1, range(1, 13))],
        category=categorised["groceries"])
    pay(accounts["card"], "Gym", [(d, -3_400) for d in _every(date(2026, 1, 12), 28, 13)])
    pay(accounts["pounds"], "Storage", [(d, -8_500) for d in _monthly(15, range(1, 13))])
    pay(accounts["checking"], "Employer", [(d, 200_000) for d in _monthly(28, range(1, 12))],
        category=categorised["salary"])

    found = _streams(session, household)
    assert set(found) == {"Landlord", "Gym", "Storage", "Employer"}
    rent, gym, storage, salary = (found[n] for n in ("Landlord", "Gym", "Storage", "Employer"))
    assert (rent.typical_minor, rent.year_minor, rent.next) == (-115_000, -1_380_000, date(2027, 1, 1))
    assert (rent.category_name, rent.currency, rent.income) == ("Groceries", "EUR", False)
    assert (gym.cadence.key, gym.year_minor, gym.next) == ("four_weekly", -44_200, date(2027, 1, 11))
    assert (storage.currency, storage.year_minor) == ("GBP", -102_000)
    assert (salary.income, salary.year_minor) == (True, 2_400_000)
    assert not any(one.varies or one.stopped or one.change or one.seen_twice for one in found.values())

    ahead = recurring.expected(list(found.values()), TODAY)
    assert [(one.date, one.payee_name, one.amount_minor) for one in ahead] == [
        (date(2027, 1, 1), "Landlord", -115_000),
        (date(2027, 1, 11), "Gym", -3_400),
        (date(2027, 1, 15), "Storage", -8_500),
        (date(2027, 2, 1), "Landlord", -115_000),
        (date(2027, 2, 8), "Gym", -3_400),
        (date(2027, 2, 15), "Storage", -8_500),
        (date(2027, 3, 1), "Landlord", -115_000),
        (date(2027, 3, 8), "Gym", -3_400),
        (date(2027, 3, 15), "Storage", -8_500),
    ], "money in is not a commitment, and nothing past 90 days is listed"


def test_a_new_price_is_the_typical_one_and_says_what_it_was(session, household, accounts, pay):
    days = _monthly(12, range(1, 13))
    pay(accounts["card"], "Streambox", [(d, -1_299 if d.month < 6 else -1_599) for d in days])
    pay(accounts["checking"], "Energy", [
        (d, -amount) for d, amount in zip(
            _monthly(5, range(1, 13)),
            [13_800, 13_100, 11_000, 8_300, 9_200, 8_100, 9_500, 10_400, 7_800, 12_000, 11_700, 13_500],
            strict=True,
        )
    ])
    found = _streams(session, household)
    stream = found["Streambox"]
    assert (stream.typical_minor, stream.varies) == (-1_599, False)
    assert (stream.change.from_minor, stream.change.since) == (-1_299, date(2026, 6, 12))
    energy = found["Energy"]
    assert energy.varies
    assert energy.change is None
    # The middle one of the latest six: 95.00 104.00 78.00 120.00 117.00 135.00.
    assert energy.typical_minor in (-10_400, -11_700)


def test_a_payment_that_stopped_is_told_from_one_not_imported_yet(session, household, accounts, pay):
    pay(accounts["card"], "Paperboy", [(d, -1_200) for d in _monthly(14, range(1, 7))])
    pay(accounts["card"], "Grocer", [(date(2026, 12, 10), -900)])
    # The pounds account's last row is June's: nothing is known since.
    pay(accounts["pounds"], "Storage", [(d, -8_500) for d in _monthly(15, range(1, 7))])
    found = _streams(session, household)
    assert (found["Paperboy"].stopped, found["Paperboy"].next) == (True, date(2026, 7, 14))
    assert found["Storage"].stopped is False
    assert found["Storage"].next == date(2027, 1, 15), "an expected date in the past helps nobody"
    assert {one.payee_name for one in recurring.expected(list(found.values()), TODAY)} == {"Storage"}


def test_two_subscriptions_from_one_company_are_two_streams(session, household, accounts, pay):
    pay(accounts["card"], "Bigcorp", [
        *[(d, -999) for d in _monthly(3, range(1, 13))],
        *[(d, -299) for d in _monthly(17, range(1, 13))],
        (date(2026, 5, 9), -12_345),
    ])
    ledger = report_engine.Ledger(session, household, today=TODAY)
    found = recurring.streams(ledger)
    assert sorted((one.typical_minor, one.cadence.key, len(one.rows)) for one in found) == [
        (-999, "monthly", 12), (-299, "monthly", 12),
    ]
    assert len({one.key for one in found}) == 2


def test_transfers_refunds_and_work_expenses_are_not_payments(
    session, household, owner, accounts, pay
):
    from tests.test_report_engine import _transfer

    for day in _monthly(28, range(1, 12)):
        _transfer(session, household, owner, accounts["checking"], accounts["card"], when=day, amount=30_000)
    hotel = pay(accounts["card"], "Hotel", [(d, -9_000) for d in _monthly(6, range(1, 12))])
    with batch(session, kind=BatchKind.manual, actor_id=owner.id, household_id=household.id):
        for row in hotel:
            row.reimbursement = ReimbursementState.expected
    pay(accounts["card"], "Shop", [(d, 500) for d in _monthly(9, range(1, 12))])
    session.commit()
    assert _streams(session, household) == {}


def test_seen_only_twice_is_said(session, household, accounts, pay):
    pay(accounts["checking"], "Insurer", [(date(2025, 3, 10), -28_600), (date(2026, 3, 10), -29_900)])
    pay(accounts["checking"], "Other", [(date(2026, 12, 1), -100)])
    one = _streams(session, household)["Insurer"]
    assert (one.seen_twice, one.cadence.key, one.next) == (True, "yearly", date(2027, 3, 10))
    assert (one.typical_minor, one.change.from_minor) == (-29_900, -28_600)
