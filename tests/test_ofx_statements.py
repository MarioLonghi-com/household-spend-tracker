"""OFX files with a decimal comma, and with several accounts in one file.

Both read without a complaint and staged the wrong money: "-12,50" as 1,250,
and a second account's dollars as the first one's euros. So these assert the
staged minor units, the currency and the account of every row, in files that
have two of everything. Every number and name is made up.
"""

from __future__ import annotations

import time
from decimal import Decimal

import pytest

from app import money, notices
from app.audit.batch import batch
from app.errors import ValidationError
from app.models import BatchKind, BatchStatus, ImportOutcome
from app.services import identifiers, importing
from statements import ofx, parse, sniffing


def _txn(fitid: str, amount: str, name: str = "CORNER SHOP", extra: str = "") -> str:
    return (
        f"<STMTTRN><TRNTYPE>DEBIT<DTPOSTED>20260902<TRNAMT>{amount}<FITID>{fitid}"
        f"<NAME>{name}{extra}</STMTTRN>"
    )


def _statement(
    acct: str | None, currency: str | None, *txns: str, kind: str = "CHECKING", card: bool = False
) -> str:
    tag = "CCSTMTRS" if card else "STMTRS"
    source = "CCACCTFROM" if card else "BANKACCTFROM"
    said = f"<ACCTID>{acct}" + ("" if card else f"<ACCTTYPE>{kind}") if acct else ""
    return (
        f"<{tag}>" + (f"<CURDEF>{currency}" if currency else "")
        + f"<{source}>{said}</{source}><BANKTRANLIST>{''.join(txns)}</BANKTRANLIST></{tag}>"
    )


def _file(*statements: str) -> bytes:
    return ("OFXHEADER:100\n\n<OFX><BANKMSGSRSV1>" + "".join(statements) + "</BANKMSGSRSV1></OFX>").encode()


def _stage(session, owner, household, account, raw: bytes):
    with batch(
        session, kind=BatchKind.imported, actor_id=owner.id, household_id=household.id,
        source={"account_id": account.id},
    ) as staged:
        lines = importing.stage_file(
            session, account=account, raw=raw, fmt=sniffing.sniff(raw).format, batch_row=staged
        )
        staged.status = BatchStatus.preview
    return staged, lines


# --------------------------------------------------------------------------- #
# The decimal comma
# --------------------------------------------------------------------------- #


@pytest.mark.parametrize(
    ("written", "currency", "expected"),
    [
        ("-12,50", "EUR", "-12.50"),
        ("12,5", "EUR", "12.5"),
        ("+1250,00", "SEK", "1250.00"),
        # Both marks: the last one is the decimal.
        ("-1.234,56", "EUR", "-1234.56"),
        ("1,234.56", "GBP", "1234.56"),
        ("1.234.567,89", "EUR", "1234567.89"),
        ("1,234,567.89", "GBP", "1234567.89"),
        # Written more than once, so it groups.
        ("1,234,567", "GBP", "1234567"),
        # Three decimals are what these currencies have.
        ("1,234", "KWD", "1.234"),
        ("-12,500", "TND", "-12.500"),
        # No thousands are grouped like this.
        ("0,500", "EUR", "0.500"),
        ("1234,567", "EUR", "1234.567"),
        ("-12.50", "EUR", "-12.50"),
        ("1250", "EUR", "1250"),
    ],
)
def test_the_amount_a_bank_meant(written, currency, expected):
    raw = _file(_statement("111", currency, _txn("A1", written), _txn("A2", "-3.00")))
    sniffed = sniffing.sniff(raw)
    assert [row.amount for row in parse(raw, sniffed.format)] == [Decimal(expected), Decimal("-3.00")]
    assert sniffed.warnings == []


def test_a_comma_that_reads_either_way_is_read_as_thousands_and_said():
    raw = _file(
        _statement("111", "EUR", _txn("A1", "-1,234"), _txn("A2", "12,500"), _txn("A3", "-7,25"))
    )
    sniffed = sniffing.sniff(raw)
    assert [row.amount for row in parse(raw, sniffed.format)] == [
        Decimal("-1234"), Decimal("12500"), Decimal("-7.25"),
    ]
    assert len(sniffed.warnings) == 1
    assert notices.read(sniffed.warnings[0]) == {
        "code": "statement.read.ofx_comma_either_way",
        "params": {"example": "-1,234", "count": 2},
    }


def test_the_transactions_own_currency_decides_how_its_comma_reads():
    """A dinar purchase on a euro card has three decimals; the euro row does not."""
    dinars = "<CURRENCY><CURRATE>3.0<CURSYM>KWD</CURRENCY>"
    raw = _file(_statement("111", "EUR", _txn("A1", "1,234", extra=dinars), _txn("A2", "1,234")))
    rows = parse(raw, sniffing.sniff(raw).format)
    assert [(row.currency, row.amount) for row in rows] == [
        ("KWD", Decimal("1.234")), ("EUR", Decimal("1234")),
    ]


def test_the_three_decimal_currencies_are_the_ones_money_knows():
    assert {code for code, places in money._EXPONENTS.items() if places == 3} == ofx.THREE_DECIMALS


def test_decimal_commas_stage_as_the_right_minor_units(session, owner, household, accounts):
    raw = _file(_statement("111", "EUR", _txn("A1", "-12,50"), _txn("A2", "1.250,00")))
    _, lines = _stage(session, owner, household, accounts["checking"], raw)
    assert sorted(line.parsed["amount"] for line in lines) == [-1250, 125000]


# --------------------------------------------------------------------------- #
# Several accounts in one file
# --------------------------------------------------------------------------- #

#: Two bank accounts and a card, in two currencies. The first transfer names
#: the other account, and a FITID is used by two of them.
SEVERAL = _file(
    _statement(
        "11112222", "EUR",
        _txn("F1", "-12.50", extra="<BANKACCTTO><ACCTID>33334444</BANKACCTTO>"),
        _txn("F2", "-3.00"),
    ),
    _statement("33334444", "GBP", _txn("F1", "-40.00", "DINER"), _txn("F3", "-5.25", "MUSEUM")),
    _statement("55556666", "EUR", _txn("F4", "-9.99", "BOOKS"), _txn("F5", "-1.01"), card=True),
)


def test_each_transaction_carries_its_own_statements_account_and_currency():
    rows = parse(SEVERAL, sniffing.sniff(SEVERAL).format)
    assert [(row.product, row.currency, row.amount) for row in rows] == [
        ("11112222", "EUR", Decimal("-12.50")),
        ("11112222", "EUR", Decimal("-3.00")),
        ("33334444", "GBP", Decimal("-40.00")),
        ("33334444", "GBP", Decimal("-5.25")),
        ("55556666", "EUR", Decimal("-9.99")),
        ("55556666", "EUR", Decimal("-1.01")),
    ]


def test_an_account_that_has_not_said_which_it_is_is_asked(session, owner, household, accounts):
    with pytest.raises(ValidationError) as refused:
        _stage(session, owner, household, accounts["checking"], SEVERAL)
    assert refused.value.code == "import.choose_product"
    assert refused.value.params["products"] == "11112222, 33334444, 55556666"


@pytest.mark.parametrize(
    ("account", "number", "amounts"),
    [("pounds", "33334444", [-4000, -525]), ("card", "55556666", [-999, -101])],
)
def test_an_account_takes_its_own_rows_and_the_others_are_skipped(
    session, owner, household, accounts, account, number, amounts
):
    with batch(session, kind=BatchKind.admin, actor_id=owner.id, household_id=household.id):
        accounts[account].statement_product = number
    _, lines = _stage(session, owner, household, accounts[account], SEVERAL)
    created = [line for line in lines if line.outcome is ImportOutcome.created]
    assert sorted(line.parsed["amount"] for line in created) == amounts
    skipped = [line for line in lines if line.outcome is ImportOutcome.skipped]
    assert len(created) + len(skipped) == len(lines) == 6


@pytest.mark.parametrize(
    ("statements", "labels"),
    [
        # Checking and savings under one number, and one number in two currencies.
        (
            [("777", "USD", "CHECKING"), ("777", "USD", "SAVINGS")],
            ["777 CHECKING", "777 SAVINGS"],
        ),
        ([("777", "USD", "CHECKING"), ("777", "EUR", "CHECKING")], ["777 USD", "777 EUR"]),
        ([("777", "USD", "CHECKING"), (None, "EUR", "CHECKING")], ["777", "no account number"]),
        # One account in two parts is one account.
        ([("777", "USD", "CHECKING"), ("777", "USD", "CHECKING")], [None, None]),
        ([(None, "USD", "CHECKING"), (None, "USD", "CHECKING")], [None, None]),
    ],
)
def test_accounts_are_told_apart_by_what_differs(statements, labels):
    raw = _file(
        *(
            _statement(acct, currency, _txn(f"F{n}", "-1.00"), kind=kind)
            for n, (acct, currency, kind) in enumerate(statements)
        )
    )
    rows = parse(raw, sniffing.sniff(raw).format)
    assert [row.product for row in rows] == labels
    assert [row.currency for row in rows] == [currency for _, currency, _ in statements]


def test_an_account_with_nothing_in_the_period_is_not_a_second_account():
    raw = _file(_statement("111", "EUR"), _statement("222", "GBP", _txn("F1", "-1.00"), _txn("F2", "-2.00")))
    rows = parse(raw, sniffing.sniff(raw).format)
    assert [(row.product, row.currency) for row in rows] == [(None, "GBP"), (None, "GBP")]
    assert ofx.read(raw).account == "222"


def test_a_file_for_several_accounts_does_not_name_one_of_them():
    assert identifiers.read_evidence(SEVERAL).stated is None
    one = _file(_statement("11112222", "EUR", _txn("F1", "-1.00")))
    assert identifiers.read_evidence(one).stated == "11112222"


def test_a_file_of_nothing_but_statements_is_read_in_a_moment():
    """The cutting is one pass (#85): thirty thousand accounts, no waiting."""
    raw = _file(*(f"<STMTRS><ACCTID>{n}{_txn(str(n), '-1.00')}" for n in range(30_000)))
    began = time.perf_counter()
    statement = ofx.read(raw)
    assert len({one.account for one in statement.transactions}) == 30_000
    assert time.perf_counter() - began < 10
