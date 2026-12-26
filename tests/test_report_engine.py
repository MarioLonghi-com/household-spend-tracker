"""The figures a report definition asks for, and the rows behind them (#511).

Every test asserts figures worked out by hand from the fixture below, which
has two of everything: two currencies beside one with no rate, two EUR
accounts, two groups, two households. The other household's rows are the same
shape and wildly larger, so one leaking in would show in every figure.

Two things hold the engine to the rest of the app: income, spending and net
must be Income vs Expense's own, and a figure must be what its rows add up to.
"""

from __future__ import annotations

from datetime import date

import pytest

from app.audit.batch import batch
from app.models import BatchKind, Payee, ReimbursementState, Transaction
from app.services import accounts as account_service
from app.services import fx, report_definitions, report_engine
from app.services import payees as payee_service
from app.services import reporting as report_service
from tests import test_reporting as base
from tests import test_reporting_base_currency as converted
from tests.test_reporting import _add
from tests.test_reporting_base_currency import _rate

categorised = base.categorised
wallets = converted.wallets
rated = converted.rated

TODAY = date(2026, 3, 20)


def _transfer(session, household, owner, source, target, *, when, amount, arriving=None):
    with batch(session, kind=BatchKind.manual, actor_id=owner.id, household_id=household.id):
        out = Transaction(
            household_id=household.id, account_id=source.id, date=when, amount=-amount,
            transfer_account_id=target.id,
        )
        back = Transaction(
            household_id=household.id, account_id=target.id, date=when,
            amount=amount if arriving is None else arriving, transfer_account_id=source.id,
        )
        session.add_all([out, back])
        session.flush()
        out.transfer_transaction_id, back.transfer_transaction_id = back.id, out.id
    return out, back


def _payee(session, household, owner, name) -> Payee:
    with batch(session, kind=BatchKind.manual, actor_id=owner.id, household_id=household.id):
        return payee_service.get_or_create(session, household.id, name)


@pytest.fixture()
def ledger(session, household, owner, member, other_household, wallets, categorised, rated):
    """January to March 2026.

    EUR checking: opened with 1000.00 on 1 January. Groceries -30.00 in
    January and -50.00 in February, a +5.00 refund in February, an
    uncategorised -7.00 in February, a salary of 2000.00 in January, and
    400.00 moved to the card in January.
    EUR card: Groceries -20.00 in January.
    GBP: Groceries -80.00 in January and -70.00 in February, and 87.00 that
    came from EUR checking (100.00) in February.
    SEK, which has no rate: Groceries -100.00 in January.
    """
    checking, card, pounds = wallets["checking"], wallets["card"], wallets["pounds"]
    groceries, salary = categorised["groceries"], categorised["salary"]
    market = _payee(session, household, owner, "Market")
    grocer = _payee(session, household, owner, "Grocer")

    def add(account, month, day, amount, category=None, payee=None):
        return _add(
            session, household, owner, account, when=date(2026, month, day), amount=amount,
            category=category, payee=payee,
        )

    with batch(session, kind=BatchKind.admin, actor_id=owner.id, household_id=household.id):
        account_service._write_opening_balance(session, checking, 100_000, date(2026, 1, 1))
    made = {
        "jan": add(checking, 1, 5, -3_000, groceries, market),
        "feb": add(checking, 2, 5, -5_000, groceries, market),
        "refund": add(checking, 2, 9, 500, groceries, market),
        "loose": add(checking, 2, 10, -700, None, grocer),
        "salary": add(checking, 1, 28, 200_000, salary),
        "card": add(card, 1, 6, -2_000, groceries, grocer),
        "gbp_jan": add(pounds, 1, 7, -8_000, groceries, market),
        "gbp_feb": add(pounds, 2, 7, -7_000, groceries, market),
        "sek": add(wallets["kronor"], 1, 8, -10_000, groceries),
    }
    _transfer(session, household, owner, checking, card, when=date(2026, 1, 20), amount=40_000)
    _transfer(
        session, household, owner, checking, pounds, when=date(2026, 2, 20), amount=10_000,
        arriving=8_700,
    )
    with batch(session, kind=BatchKind.admin, actor_id=member.id, household_id=other_household.id):
        away = account_service.create_account(
            session, household=other_household, name="Away", type="checking", currency="EUR",
            opening_balance=9_999_999, opening_date=date(2026, 1, 1),
        )
    _add(session, other_household, member, away, when=date(2026, 1, 5), amount=-7_777_777)
    session.commit()
    return made


def _definition(**kw) -> dict:
    kw.setdefault("measure", "spend")
    kw.setdefault("range", {"since": "2026-01-01", "until": "2026-03-31"})
    return report_definitions.validate({"schema_version": 1, "kind": "report", **kw})


def _run(session, household, **kw):
    ledger = report_engine.Ledger(session, household, today=TODAY)
    return report_engine.run(ledger, _definition(**kw))


def _behind(session, household, panel, series=None, column=None, **kw):
    limit = kw.pop("limit", report_service.DRILL_CEILING)
    ledger = report_engine.Ledger(session, household, today=TODAY)
    return report_engine.behind(
        ledger, _definition(**kw), currency=panel, series=series, column=column, limit=limit
    )


def _by_currency(answer) -> dict[str, dict[str, list]]:
    return {panel.currency: {one.key: one.values for one in panel.series} for panel in answer.panels}


def _totals(answer) -> dict[str, dict[str, int]]:
    return {
        panel.currency: {one.key: one.total_minor for one in panel.series} for panel in answer.panels
    }


# --------------------------------------------------------------------------- #
# The measures
# --------------------------------------------------------------------------- #


def test_spending_is_positive_a_refund_reduces_it_and_currencies_stay_apart(
    session, household, ledger
):
    answer = _run(session, household, measure="spend")

    assert answer.columns == ["2026-01", "2026-02", "2026-03"]
    assert _by_currency(answer) == {
        "EUR": {"total": [5_000, 5_200, 0]},
        "GBP": {"total": [8_000, 7_000, 0]},
        "SEK": {"total": [10_000, 0, 0]},
    }
    assert [panel.count for panel in answer.panels] == [5, 2, 1]
    assert answer.excluded == {"transfers": 4, "opening_balances": 1, "reimbursements": 0}


def test_income_net_and_flow_agree_with_each_other(session, household, ledger):
    assert _by_currency(_run(session, household, measure="income")) == {
        "EUR": {"total": [200_000, 0, 0]}
    }
    assert _by_currency(_run(session, household, measure="net"))["EUR"] == {
        "total": [195_000, -5_200, 0]
    }
    flow = _run(session, household, measure="flow")
    assert _by_currency(flow)["EUR"] == {
        "in": [200_000, 0, 0],
        "out": [-5_000, -5_200, 0],
        "net": [195_000, -5_200, 0],
    }
    assert [one.key for one in flow.panels[1].series] == ["in", "out", "net"], (
        "a currency with nothing coming in still shows all three"
    )
    assert flow.panels[0].total_minor == 189_800
    assert flow.panels[0].count == 6, "net reads each row once, not once per line it is on"


@pytest.mark.parametrize("currency", ["EUR", "GBP"])
def test_every_measure_is_income_vs_expenses_own_figure(session, household, ledger, currency):
    """The same predicate, asserted rather than intended."""
    theirs = report_service.income_expense(
        session, household.id, currency=currency, since=date(2026, 1, 1), until=date(2026, 3, 31)
    )
    totals = {
        measure: _run(session, household, measure=measure, currency=currency)
        for measure in ("spend", "income", "net")
    }
    figure = {
        measure: answer.panels[0].total_minor if answer.panels else 0
        for measure, answer in totals.items()
    }
    assert figure["spend"] == -theirs["expense"].total_minor != 0
    assert figure["income"] == theirs["income"].total_minor
    assert figure["net"] == theirs["net_total_minor"] != 0


def test_a_balance_is_every_row_that_touched_the_account(session, household, wallets, ledger):
    answer = _run(session, household, measure="balance", split="account")
    checking, card, pounds = (wallets[name].id for name in ("checking", "card", "pounds"))

    # 1000.00 - 30.00 + 2000.00 - 400.00 = 2570.00, then -50 +5 -7 -100.
    assert _by_currency(answer)["EUR"] == {
        checking: [257_000, 241_800, 241_800],
        card: [38_000, 38_000, 38_000],
    }
    assert _by_currency(answer)["GBP"] == {pounds: [-8_000, -6_300, -6_300]}
    whole = _run(session, household, measure="balance")
    assert _by_currency(whole)["EUR"] == {"total": [295_000, 279_800, 279_800]}
    assert whole.panels[0].total_minor == 279_800


def test_a_balance_is_blank_before_the_first_row_and_after_today(session, household, ledger):
    answer = _run(
        session, household, measure="balance",
        range={"since": "2025-11-01", "until": "2026-04-30"},
    )
    assert _by_currency(answer)["EUR"]["total"] == [None, None, 295_000, 279_800, 279_800, None]


# --------------------------------------------------------------------------- #
# For each, and split by
# --------------------------------------------------------------------------- #


def test_by_category_group_payee_and_account(session, household, wallets, categorised, ledger):
    groceries, everyday = categorised["groceries"].id, categorised["group"].id
    checking, card = wallets["checking"].id, wallets["card"].id

    by_category = _run(session, household, by="category")
    assert _totals(by_category)["EUR"] == {groceries: 9_500, "unset": 700}
    assert [one.name for one in by_category.panels[0].series] == ["Groceries", None]
    assert by_category.columns == []
    assert _totals(_run(session, household, by="group"))["EUR"] == {everyday: 9_500, "unset": 700}
    assert _totals(_run(session, household, by="account"))["EUR"] == {checking: 8_200, card: 2_000}

    payees = _run(session, household, by="payee").panels[0]
    assert [(one.name, one.total_minor, one.count) for one in payees.series] == [
        ("Market", 7_500, 3),
        ("Grocer", 2_700, 2),
    ]


def test_split_by_group_category_and_account_over_months(
    session, household, wallets, categorised, ledger
):
    everyday = categorised["group"].id
    assert _by_currency(_run(session, household, split="group"))["EUR"] == {
        everyday: [5_000, 4_500, 0],
        "unset": [0, 700, 0],
    }
    assert _by_currency(_run(session, household, split="category"))["GBP"] == {
        categorised["groceries"].id: [8_000, 7_000, 0]
    }
    assert _by_currency(_run(session, household, split="account"))["EUR"] == {
        wallets["checking"].id: [3_000, 5_200, 0],
        wallets["card"].id: [2_000, 0, 0],
    }


def test_by_day_names_only_the_days_something_was_spent(session, household, ledger):
    answer = _run(session, household, by="day", currency="EUR")
    assert answer.columns == ["2026-01-05", "2026-01-06", "2026-02-05", "2026-02-09", "2026-02-10"]
    assert answer.panels[0].series[0].values == [3_000, 2_000, 5_000, -500, 700]


# --------------------------------------------------------------------------- #
# Filters
# --------------------------------------------------------------------------- #


def test_a_group_filter_takes_in_a_category_added_to_the_group_later(
    session, household, owner, wallets, categorised, ledger
):
    from app.models import Category

    chosen = {"categories": {"groups": [categorised["group"].id]}}
    assert _totals(_run(session, household, filters=chosen))["EUR"] == {"total": 9_500}
    with batch(session, kind=BatchKind.admin, actor_id=owner.id, household_id=household.id):
        bakery = Category(
            household_id=household.id, group_id=categorised["group"].id, name="Bakery"
        )
        session.add(bakery)
    _add(
        session, household, owner, wallets["card"], when=date(2026, 3, 2), amount=-1_100,
        category=bakery,
    )
    assert _totals(_run(session, household, filters=chosen))["EUR"] == {"total": 10_600}


def test_uncategorised_a_payee_and_a_cleared_state_can_be_asked_for(
    session, household, owner, ledger
):
    loose = {"categories": {"uncategorised": True}}
    assert _totals(_run(session, household, filters=loose)) == {"EUR": {"total": 700}}
    market = {"payees": [ledger["jan"].payee_id]}
    assert _totals(_run(session, household, filters=market)) == {
        "EUR": {"total": 7_500},
        "GBP": {"total": 15_000},
    }
    with batch(session, kind=BatchKind.manual, actor_id=owner.id, household_id=household.id):
        ledger["jan"].cleared = "cleared"
    assert _totals(_run(session, household, filters={"cleared": "cleared"})) == {
        "EUR": {"total": 3_000}
    }


def test_a_transfer_counts_only_when_one_leg_is_inside_the_account_filter(
    session, household, wallets, ledger
):
    """Decided 2026-12-24. Asserted with no filter, one leg in, and both in."""
    checking, card = wallets["checking"].id, wallets["card"].id

    assert _totals(_run(session, household, by="category"))["EUR"].get("line:transfers") is None

    one = _run(session, household, by="category", filters={"accounts": [checking]})
    # 400.00 to the card and 100.00 to the pounds account left these accounts.
    assert _totals(one)["EUR"]["line:transfers"] == 50_000
    assert one.transfers_counted == 2
    assert one.excluded["transfers"] == 0

    both = _run(session, household, by="category", filters={"accounts": [checking, card]})
    assert _totals(both)["EUR"]["line:transfers"] == 10_000, "the one to the card stayed inside"
    assert (both.transfers_counted, both.excluded["transfers"]) == (1, 2)

    into = _run(session, household, measure="income", filters={"accounts": [card]})
    assert _totals(into) == {"EUR": {"total": 40_000}}

    named = _run(
        session, household,
        filters={"accounts": [checking], "categories": {"uncategorised": True}},
    )
    assert _totals(named) == {"EUR": {"total": 700}}, "a transfer is not an uncategorised row"


def test_a_filter_naming_what_was_deleted_matches_nothing_and_says_so(
    session, household, other_household, wallets, ledger
):
    gone = _run(session, household, filters={"accounts": ["0" * 32]})
    assert gone.panels == [], "an account filter with nothing left in it showed everything"
    assert gone.unresolved == {"accounts": ["0" * 32]}

    partly = _run(session, household, filters={"accounts": ["0" * 32, wallets["card"].id]})
    assert _totals(partly)["EUR"] == {"total": 2_000}
    assert partly.unresolved == {"accounts": ["0" * 32]}


# --------------------------------------------------------------------------- #
# Work reimbursements
# --------------------------------------------------------------------------- #


def test_a_repayment_counts_for_what_it_differs_by(
    session, household, owner, wallets, categorised, ledger
):
    """As Income vs Expense has it: 300 back for 200 of expenses is 100 of
    income; 150 back for 200 is 50 of spending. The rest is set apart."""
    checking = wallets["checking"]

    def expense(day, amount, payment):
        row = _add(session, household, owner, checking, when=date(2026, 3, day), amount=amount)
        with batch(session, kind=BatchKind.manual, actor_id=owner.id, household_id=household.id):
            row.reimbursement = ReimbursementState.expected
            row.reimbursed_by_id = payment.id
        return row

    back = categorised["reimbursement"]
    over = _add(session, household, owner, checking, when=date(2026, 3, 10), amount=30_000, category=back)
    expense(1, -12_000, over)
    expense(2, -8_000, over)
    short = _add(session, household, owner, checking, when=date(2026, 3, 12), amount=15_000, category=back)
    expense(3, -20_000, short)

    spend = _run(session, household, by="category", currency="EUR")
    assert _totals(spend)["EUR"]["line:reimbursement_shortfall"] == 5_000
    income = _run(session, household, measure="income", split="category", currency="EUR")
    assert _by_currency(income)["EUR"]["line:reimbursement_surplus"] == [0, 0, 10_000]
    assert spend.excluded["reimbursements"] == 5

    theirs = report_service.income_expense(
        session, household.id, currency="EUR", since=date(2026, 1, 1), until=date(2026, 3, 31)
    )
    assert spend.panels[0].total_minor == -theirs["expense"].total_minor
    assert income.panels[0].total_minor == theirs["income"].total_minor

    behind = _behind(
        session, household, "EUR", "line:reimbursement_shortfall", by="category"
    )
    assert sorted(one.amount_minor for one in behind.entries) == [-20_000, 15_000]
    assert (behind.figure_minor, behind.total_minor) == (5_000, -5_000)
    # The expenses it covered are in categories of their own, and in Transactions
    # a tick on the repayment's category alone would hide them.
    assert (behind.register["categories"], behind.register["uncategorised"]) == (None, True)

    # Asked about the repayment's day alone, the link still reaches back to them.
    day = {"since": "2026-03-12", "until": "2026-03-12"}
    late = _behind(
        session, household, "EUR", "line:reimbursement_shortfall", by="category", range=day
    )
    assert (late.register["since"], late.register["until"]) == (date(2026, 3, 3), date(2026, 3, 12))


# --------------------------------------------------------------------------- #
# In the base currency
# --------------------------------------------------------------------------- #


def test_the_base_currency_converts_each_row_and_lists_what_it_cannot(session, household, ledger):
    answer = _run(session, household, currency="base")
    # January: 50.00 + 80.00 / 0.8. February: 52.00 + 70.00 / 0.875.
    assert _by_currency(answer) == {"EUR": {"total": [15_000, 13_200, 0]}}
    assert answer.converting.not_converted() == [
        {"currency": "SEK", "count": 1, "months": ["2026-01"]}
    ]


def test_a_converted_balance_uses_the_rate_on_its_own_date(
    session, household, owner, wallets, ledger
):
    _rate(session, household, owner, "GBP", date(2026, 3, 1), "0.9")
    answer = _run(session, household, measure="balance", currency="base", split="account")
    ledger_rates = fx.rates(session, household)
    pounds = _by_currency(answer)["EUR"][wallets["pounds"].id]
    from app.models import FxPolicy

    expected = [
        ledger_rates.convert(minor, "GBP", on, policy=FxPolicy.spot)
        for minor, on in [
            (-8_000, date(2026, 1, 31)), (-6_300, date(2026, 2, 28)), (-6_300, TODAY),
        ]
    ]
    assert pounds == [one.amount_minor for one in expected]
    assert len(set(pounds)) == 3, "one rate was used for three different dates"
    assert "SEK" in {one["currency"] for one in answer.converting.not_converted()}


# --------------------------------------------------------------------------- #
# The rows behind a figure
# --------------------------------------------------------------------------- #


@pytest.mark.parametrize("currency", ["split", "base"])
@pytest.mark.parametrize("shape", [k for k in report_definitions.SHAPES if k[0] != "balance"], ids=str)
def test_every_figure_of_every_shape_is_what_its_rows_add_up_to(
    session, household, wallets, ledger, shape, currency
):
    """The exit rule of #511, over the whole catalogue and with a filter that
    brings transfers in, rather than over an example of it."""
    measure, by, split = shape
    asked = dict(measure=measure, by=by, split=split, currency=currency)
    checked = 0
    for filters in ({}, {"accounts": [wallets["checking"].id, wallets["pounds"].id]}):
        answer = _run(session, household, **asked, filters=filters)
        for panel in answer.panels:
            for series in panel.series:
                cells = [(None, series.total_minor), *zip(answer.columns, series.values, strict=False)]
                for column, figure in cells:
                    behind = _behind(
                        session, household, panel.currency, series.key, column, **asked, filters=filters
                    )
                    rows = sum(
                        one.amount_minor if one.converted_minor is None else one.converted_minor
                        for one in behind.entries
                    )
                    assert behind.figure_minor == figure, (panel.currency, series.key, column)
                    assert rows == behind.total_minor == (-figure if measure == "spend" else figure)
                    checked += bool(figure)
            assert _behind(session, household, panel.currency, **asked, filters=filters).figure_minor == (
                panel.total_minor
            )
    assert checked > 1, "nothing was checked"


def test_behind_a_balance_is_what_each_account_held_and_that_months_rows(
    session, household, wallets, ledger
):
    behind = _behind(session, household, "EUR", "total", "2026-02", measure="balance")
    assert behind.figure_minor == 279_800
    held = {one.account_id: one for one in behind.balances}
    checking = held[wallets["checking"].id]
    assert (checking.opening_minor, checking.change_minor, checking.closing_minor) == (
        257_000, -15_200, 241_800,
    )
    assert sum(one.closing_minor for one in behind.balances) == behind.figure_minor
    mine = [one for one in behind.entries if one.account_name == "Checking"]
    assert sum(one.amount_minor for one in mine) == checking.change_minor
    latest = _behind(session, household, "GBP", measure="balance")
    assert latest.figure_minor == -6_300, "one number is the balance at the last month"


def test_a_capped_list_still_says_the_whole_figure(session, household, ledger):
    behind = _behind(session, household, "EUR", limit=2)
    assert (len(behind.entries), behind.count, behind.capped) == (2, 5, True)
    assert behind.figure_minor == 10_200


def test_open_in_transactions_shows_the_rows_of_the_figure(
    session, household, categorised, wallets, ledger
):
    """The filters handed to the register, run through the register's own query."""
    from app.services import transactions as txn_service

    def through(register):
        stmt = txn_service.filtered(
            household.id, since=register["since"], until=register["until"],
            account_ids=register["accounts"], category_ids=register["categories"],
            uncategorised=register["uncategorised"] and register["categories"] is not None,
            currencies=register["currencies"],
        )
        return {row.id for row in session.execute(stmt).scalars()}

    for series, column in [(categorised["groceries"].id, "2026-02"), ("unset", None)]:
        behind = _behind(session, household, "EUR", series, column, split="category")
        shown = through(behind.register)
        opening = {
            row.id for row in session.query(Transaction)
            if row.payee and row.payee.system is not None
        }
        assert shown - opening == {one.id for one in behind.entries}
    by_payee = _behind(session, household, "EUR", ledger["jan"].payee_id, by="payee")
    assert by_payee.register["payees"] == ["Market"]
    by_account = _behind(session, household, "EUR", wallets["card"].id, by="account")
    assert by_account.register["accounts"] == [wallets["card"].id]


# --------------------------------------------------------------------------- #
# Dates and gaps
# --------------------------------------------------------------------------- #


@pytest.mark.parametrize(
    ("preset", "since", "until"),
    [
        ("latest_3", date(2025, 12, 1), date(2026, 2, 28)),
        ("latest_12", date(2025, 3, 1), date(2026, 2, 28)),
        ("latest_24", date(2024, 3, 1), date(2026, 2, 28)),
        ("this_year", date(2026, 1, 1), TODAY),
        ("last_year", date(2025, 1, 1), date(2025, 12, 31)),
        ("all", date(2026, 1, 5), date(2026, 2, 10)),
    ],
)
def test_a_relative_range_is_resolved_and_said(session, household, ledger, preset, since, until):
    answer = _run(session, household, range={"preset": preset})
    assert (answer.since, answer.until) == (since, until)


def test_a_month_nobody_imported_is_missing_and_not_a_zero(
    session, household, owner, wallets, categorised, ledger
):
    _add(
        session, household, owner, wallets["checking"], when=date(2025, 10, 5), amount=-900,
        category=categorised["groceries"],
    )
    answer = _run(session, household, range={"preset": "latest_12"}, currency="EUR")
    assert answer.panels[0].missing_months == ["2025-11", "2025-12"], (
        "months before the first row, and this one, are not gaps"
    )
    assert (answer.months_in_range, answer.months_with_activity) == (12, 3)


def test_a_household_with_no_rows_gets_an_empty_answer(session, household, accounts):
    for measure in report_definitions.MEASURES:
        answer = _run(session, household, measure=measure, range={"preset": "all"})
        assert answer.panels == []
    nothing = _behind(session, household, "EUR", measure="balance")
    assert (nothing.figure_minor, nothing.entries) == (0, [])


def test_a_long_list_is_cut_and_its_total_is_not(session, household, ledger, monkeypatch):
    monkeypatch.setattr(report_engine, "MAX_SERIES", 1)
    panel = _run(session, household, by="payee").panels[0]
    assert [one.name for one in panel.series] == ["Market"]
    assert panel.capped
    assert panel.total_minor == 10_200
