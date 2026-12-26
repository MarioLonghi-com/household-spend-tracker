"""Ledger health: how far the reports can be trusted (#83).

Two accounts in two currencies, each in a different state, and another
household whose rows and imports must not show.
"""

from __future__ import annotations

from datetime import date, datetime

import pytest

from app.audit.batch import batch
from app.models import (
    Batch,
    BatchKind,
    BatchStatus,
    ClearedState,
    ImportLine,
    ImportOutcome,
    Receipt,
    Reconciliation,
)
from app.services import ledger_health, report_engine
from tests import test_reporting as base
from tests.test_reporting import _add

categorised = base.categorised
TODAY = date(2026, 6, 20)
YEAR = dict(since=date(2026, 1, 1), until=TODAY)


@pytest.fixture()
def world(session, household, other_household, owner, member, accounts, categorised):
    checking, pounds = accounts["checking"], accounts["pounds"]
    groceries = categorised["groceries"]

    def add(account, when, amount, category=None, **fields):
        row = _add(session, household, owner, account, when=when, amount=amount, category=category)
        with batch(session, kind=BatchKind.manual, actor_id=owner.id, household_id=household.id):
            for name, value in fields.items():
                setattr(row, name, value)
        return row

    rows = {
        "feb": add(checking, date(2026, 2, 5), -3_000, groceries, import_id="a", cleared=ClearedState.reconciled),
        "apr": add(checking, date(2026, 4, 5), -1_000, groceries, cleared=ClearedState.cleared),
        "loose": add(checking, date(2026, 6, 5), -6_000, None),
        "salary": add(checking, date(2026, 6, 1), 200_000, categorised["salary"]),
        "gbp": add(pounds, date(2025, 12, 5), -8_000, groceries, import_id="b"),
    }
    with batch(session, kind=BatchKind.manual, actor_id=owner.id, household_id=household.id):
        session.add(
            Receipt(
                household_id=household.id, transaction_id=rows["feb"].id, content_sha256="a" * 64,
                blob_sha256="a" * 64, original_filename="r.jpg", media_type="image/jpeg", byte_size=1,
            )
        )
        session.add(
            Reconciliation(
                account_id=checking.id, statement_date=date(2026, 2, 28), statement_balance=-3_000
            )
        )
    for house, by, account, at, status in [
        (household, owner, checking, datetime(2026, 3, 2), BatchStatus.applied),
        (household, owner, checking, datetime(2026, 3, 1), BatchStatus.undone),
        (other_household, member, None, datetime(2026, 6, 1), BatchStatus.applied),
    ]:
        run = Batch(
            kind=BatchKind.imported, household_id=house.id, actor_id=by.id, status=status,
            started_at=at,
            source={"account_id": account.id if account else "away", "filename": "march.csv"},
        )
        session.add(run)
        session.flush()
        for n, outcome in enumerate(
            [ImportOutcome.created, ImportOutcome.created, ImportOutcome.matched_existing,
             ImportOutcome.duplicate_skipped, ImportOutcome.rejected]
        ):
            session.add(ImportLine(batch_id=run.id, line_no=n, raw="x", outcome=outcome))
    session.commit()
    return rows


def _health(session, household, **kw):
    ledger = report_engine.Ledger(session, household, today=TODAY)
    return {one.account_name: one for one in ledger_health.accounts(ledger, **(YEAR | kw))}


def test_a_month_with_no_rows_is_missing_and_never_a_zero(session, household, world):
    found = _health(session, household)
    states = {one.month: one.state for one in found["Checking"].months}
    assert len(states) == ledger_health.STRIP_MONTHS
    assert min(states) == "2025-01"
    assert [states[f"2026-{m:02d}"] for m in range(1, 7)] == [
        "before", "imported", "missing", "typed", "missing", "running",
    ]
    assert found["Checking"].missing == ["2026-03", "2026-05"]
    assert found["UK Savings"].missing == [f"2026-{m:02d}" for m in range(1, 6)]
    assert found["Visa"].missing == [], "an account with no rows has nothing missing from it"


def test_how_old_the_last_statement_and_the_last_import_are(session, household, world):
    found = _health(session, household)
    checking = found["Checking"]
    assert (checking.reconciled_to, checking.last_import) == (date(2026, 2, 28), date(2026, 3, 2))
    assert (checking.uncleared, checking.cleared, checking.reconciled) == (2, 1, 1)
    pounds = found["UK Savings"]
    assert (pounds.reconciled_to, pounds.last_import, pounds.last_row) == (None, None, date(2025, 12, 5))


def test_receipts_are_counted_by_row_and_by_amount_in_the_period(session, household, world):
    checking = _health(session, household)["Checking"]
    assert (checking.spend_count, checking.spend_minor) == (3, 10_000), "a salary needs no receipt"
    assert (checking.receipt_count, checking.receipt_minor) == (1, 3_000)
    spring = _health(session, household, since=date(2026, 3, 1), until=date(2026, 5, 31))["Checking"]
    assert (spring.spend_count, spring.receipt_count) == (1, 0)
    assert (checking.uncategorised_count, checking.uncategorised_minor) == (1, -6_000)


def test_each_figure_opens_the_rows_it_counts(session, household, accounts, world):
    ledger = report_engine.Ledger(session, household, today=TODAY)

    def behind(check):
        return [
            row.id
            for row in ledger_health.behind(
                ledger, account_id=accounts["checking"].id, check=check, **YEAR
            )
        ]

    assert behind("cleared") == [world["apr"].id]
    assert behind("uncleared") == [world["loose"].id, world["salary"].id]
    assert behind("no_receipt") == [world["loose"].id, world["apr"].id]
    assert behind("uncategorised") == [world["loose"].id]


def test_an_import_says_what_became_of_its_lines(session, household, world):
    ledger = report_engine.Ledger(session, household, today=TODAY)
    (run,) = ledger_health.imports(ledger)
    assert (run.at, run.account_name, run.filename) == (date(2026, 3, 2), "Checking", "march.csv")
    assert {name: count for name, count in run.outcomes.items() if count} == {
        "created": 2, "matched_existing": 1, "duplicate_skipped": 1, "rejected": 1,
    }


def test_a_closed_account_is_not_a_chore(session, household, owner, accounts, world):
    with batch(session, kind=BatchKind.admin, actor_id=owner.id, household_id=household.id):
        accounts["pounds"].closed = True
    session.commit()
    assert "UK Savings" not in _health(session, household)


def test_the_route_answers_for_one_household_and_refuses_anothers_account(client):
    from tests.conftest import HEADERS, _setup_owner

    _setup_owner(client)
    houses = [
        client.post("/api/households", json={"name": name}, headers=HEADERS).json()["id"]
        for name in ("Home", "Away")
    ]
    made = [
        client.post(
            f"/api/households/{house}/accounts",
            json={"name": "Everyday", "type": "checking", "currency": "EUR"}, headers=HEADERS,
        ).json()["id"]
        for house in houses
    ]
    for house, account, amount in zip(houses, made, (-500, -70_000), strict=True):
        client.post(
            f"/api/households/{house}/transactions",
            json={
                "account_id": account, "date": "2026-01-05", "amount": amount,
                "payee_name": "Cafe", "uncategorised": True,
            },
            headers=HEADERS,
        )
    at = f"/api/households/{houses[0]}/reports"
    period = {"since": "2026-01-01", "until": "2026-12-31"}
    (mine,) = client.get(f"{at}/health", params=period).json()["accounts"]
    assert (mine["spend_count"], mine["spend_minor"]) == (1, 500)
    ask = {"check": "no_receipt", **period}
    rows = client.get(f"{at}/health/behind", params={"account_id": made[0], **ask}).json()
    assert (rows["total_minor"], rows["count"]) == (-500, 1)
    assert rows["register_filter"]["accounts"] == [made[0]]
    assert client.get(f"{at}/health/behind", params={"account_id": made[1], **ask}).status_code == 404
    backwards = client.get(f"{at}/health", params={"since": "2026-02-01", "until": "2026-01-01"})
    assert backwards.json()["code"] == "report.range_backwards"
    empty = client.get(f"{at}/recurring").json()
    assert (empty["streams"], empty["years"], empty["expected"]) == ([], [], [])
    assert client.get(f"{at}/recurring/behind", params={"stream": "nope"}).status_code == 404
