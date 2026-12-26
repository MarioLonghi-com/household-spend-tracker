"""Statements that are web pages, most of them named .xls (#518).

Every page here is made up. Two banks: one whose words the sniffer knows, and
one it does not, so a reader that only worked for the first is noticed.
"""

from __future__ import annotations

import contextlib
import time
from datetime import date
from decimal import Decimal

import pytest

from app.services import identifiers
from statements import UnreadableHtml, UnreadableStatement, html_table, parsing, sniffing, taught
from tests.conftest import HEADERS
from tests.test_api import _household_with_accounts

PAGE = """<!DOCTYPE html>
<html><head><meta charset="utf-8"><style>td {{ color: red }}</style></head><body>
<table>
<tr><td colspan="4">Example Bank</td></tr>
<tr><th>Date</th><th>Description</th><th>Amount</th><th>Balance</th></tr>
{rows}
</table></body></html>
"""
ROWS = (
    "<tr><td>2026-01-05</td><td>Corner Shop</td><td>-12.50</td><td>987.50</td></tr>\n"
    "<tr><td>2026-01-06</td><td>Books &amp; More</td><td>-20.00</td><td>967.50</td></tr>"
)
STATEMENT = PAGE.format(rows=ROWS).encode()
AS_CSV = (
    b"Example Bank,,,\nDate,Description,Amount,Balance\n"
    b"2026-01-05,Corner Shop,-12.50,987.50\n2026-01-06,Books & More,-20.00,967.50\n"
)


def table(raw: bytes | str) -> list[str]:
    raw = raw.encode() if isinstance(raw, str) else raw
    return sniffing.as_table_bytes(raw).decode().splitlines()


def test_a_web_page_reads_as_the_same_rows_written_as_csv():
    assert sniffing.as_table_bytes(STATEMENT) == AS_CSV
    (_, page), (_, plain) = parsing.read(STATEMENT), parsing.read(AS_CSV)
    assert page == plain
    assert [(r.when, r.payee, r.amount, r.balance, r.problem) for r in page] == [
        (date(2026, 1, 5), "Corner Shop", Decimal("-12.50"), Decimal("987.50"), None),
        (date(2026, 1, 6), "Books & More", Decimal("-20.00"), Decimal("967.50"), None),
    ]


def test_a_bank_whose_words_mean_nothing_here_can_still_be_taught():
    raw = (
        "<table><tr><td>Dzień operacji<td>Tytuł<td>Kwota"
        "<tr><td>13.02.2026<td>Piekarnia<td>-8,40"
        "<tr><td>14.02.2026<td>Wypłata<td>3000,00</table>"
    ).encode()
    spec = {
        "version": 1,
        "headers": ["Dzień operacji", "Tytuł", "Kwota"],
        "columns": {"date": "Dzień operacji", "payee": "Tytuł", "amount": "Kwota"},
        "date_format": "%d.%m.%Y",
        "decimal_separator": ",",
    }
    taught.lesson(raw, spec)
    _, rows = parsing.read(raw, taught=[taught.Taught.from_dict(spec)])
    assert [(r.when, r.payee, r.amount) for r in rows] == [
        (date(2026, 2, 13), "Piekarnia", Decimal("-8.40")),
        (date(2026, 2, 14), "Wypłata", Decimal("3000.00")),
    ]


@pytest.mark.parametrize(
    "raw",
    [
        b"\xef\xbb\xbf\r\n\t<!doctype HTML>",
        b"<!-- made by a bank --> <!-- twice -->\n<HTML lang='es'>",
        b'<?xml version="1.0"?>\n<html xmlns="http://www.w3.org/1999/xhtml">',
        b"<table border=1>",
        b'<meta http-equiv="Content-Type">',
        "<html>".encode("utf-16"),
    ],
)
def test_a_page_is_known_by_its_content(raw):
    assert html_table.looks_like_html(raw)


@pytest.mark.parametrize(
    "raw",
    [
        b"",
        b"OFXHEADER:100\n<OFX>",
        b'<?xml version="1.0"?><?OFX OFXHEADER="200"?><OFX><BANKMSGSRSV1/></OFX>',
        b"Date,Payee,Amount\n2026-01-05,<table>,1.00\n",
        b"<tablespoon>,1\n",
        b"%PDF-1.4",
        b"\xd0\xcf\x11\xe0\xa1\xb1\x1a\xe1",
        b"<!-- never closed <html>",
    ],
)
def test_everything_else_keeps_its_own_reader(raw):
    assert not html_table.looks_like_html(raw)


@pytest.mark.parametrize(
    ("declared", "written"),
    [
        ("utf-8", "utf-8"),
        ("iso-8859-1", "utf-8"),  # the declaration is wrong, and the bytes say so
        ("iso-8859-1", "cp1252"),  # where a browser finds the euro sign
        ("iso-8859-15", "iso-8859-15"),
        ("utf-16", "utf-16"),
        ("no-such-charset", "cp1252"),
        ("unicode_escape", "cp1252"),  # a codec, and no character set
    ],
)
def test_the_encoding_is_worked_out_not_believed(declared, written):
    page = f'<html><meta charset="{declared}"><table><tr><td>5 €<td>Peluquería 1</table>'
    assert table(page.encode(written)) == ["5 €,Peluquería 1"]


def test_cell_text_is_what_a_person_would_read():
    assert table(
        "<table><tr><td>1</td><td> Café&nbsp;&nbsp;<b>Sol</b><br>Calle\n 2<script>var a='<td>9'</script></td></tr>"
        "<tr><td/><td/><td>3</td><td />4</tr></table>"
    ) == ["1,Café Sol Calle 2,,", ",,3,4"]


def test_markup_a_browser_forgives_is_read_the_same():
    assert table(
        "<TABLE class=\"a>b\" title='x > y'><TR><TD title='colspan=9' data-colspan=7 COLSPAN='2'>1 < 2"
        "<TD title=it's>3<!-- <td>no --><![CDATA[ no ]]></TD></TR>"
        "<tr><td>&euro;4 &#8364;5 &#x20AC;6 AT&T<td>&#" + "9" * 5000 + ";</table>"
    ) == ["1 < 2,,3", "€4 €5 €6 AT&T,&#" + "9" * 5000 + ";,"]


def test_a_grouped_date_is_every_rows_date():
    assert table(
        "<table><tr><th rowspan=2>Date<th rowspan=2>Payee<th colspan=2>Amount<tr><th>Debit<th>Credit"
        "<tr><td rowspan=2>2026-01-05<td>Alpha<td>1.00<td><tr><td>Beta<td><td>2.00</table>"
    ) == [
        "Date,Payee,Amount,",
        "Date,Payee,Debit,Credit",
        "2026-01-05,Alpha,1.00,",
        "2026-01-05,Beta,,2.00",
    ]


def test_a_second_line_of_description_does_not_repeat_the_money():
    raw = (
        b"<table><tr><th>Date<th>Description<th>Amount"
        b"<tr><td rowspan=2>2026-01-05<td>Alpha<td rowspan=2>-9.00<tr><td>ref 12345"
        b"<tr><td>2026-01-06<td>Beta<td>-3.00</table>"
    )
    _, rows = parsing.read(raw)
    assert sum(r.amount for r in rows if r.amount and not r.problem) == Decimal("-12.00")


def test_the_statement_is_found_among_the_pages_other_tables():
    """Inside a layout table, after a menu and before a longer footer."""
    inner = STATEMENT.decode().split("<body>")[1].split("</body>")[0]
    footer = "<table>" + "<tr><td>Branch 1</td><td>Phone 2</td></tr>" * 9 + "</table>"
    page = f"<html><table><tr><td>Menu 1</td><td>{inner}</td><td>Ads 2</td></tr></table>{footer}</html>"
    assert sniffing.as_table_bytes(page.encode()) == AS_CSV


@pytest.mark.parametrize(
    "page",
    [
        "<html><body><h1>Session expired</h1></body></html>",
        "<html><table><tr><td>User<td><input><tr><td>Password<td><input></table>",
        "<html><table></table>",
        "<html><style>never closed <table><tr><td>1<td>2</table>",
    ],
)
def test_a_page_with_no_statement_is_refused(page):
    with pytest.raises(UnreadableHtml, match="no statement table in it"):
        parsing.read(page.encode())


def test_an_absurd_span_is_padding_and_costs_nothing():
    page = STATEMENT.replace(b'colspan="4"', b'colspan="999999999"')
    assert parsing.read(page)[1][0].amount == Decimal("-12.50")


@pytest.mark.parametrize(
    "page",
    [
        "<table><tr><td colspan=9999>1<td>2</table>",
        "<table>" + "<tr>" * 70_000 + "</table>",
        "<table>" + ("<tr>" + "<td>1" * 250) * 4_100 + "</table>",
        # A few hundred kilobytes that would be written out as gigabytes.
        "<table><tr><td rowspan=60000>" + "x" * 100_000 + "<td>1" + "<tr><td>1.00" * 60_000 + "</table>",
    ],
    ids=["wide", "rows", "cells", "carried"],
)
def test_far_more_than_a_statement_is_refused_and_quickly(page):
    started = time.monotonic()
    with pytest.raises(UnreadableHtml, match="far more than a statement"):
        parsing.read(page.encode())
    assert time.monotonic() - started < 10


@pytest.mark.parametrize(
    "piece",
    [
        "<!--", "<a ", "<a/", "<![", "<!", "<?", "</", "</a ", "<table>", "<td>", "&", "&#", "<",
        "<style>", "<style></", "<td a=", '<td a="', "<td a='", "<td a=\"'", "<td colspan", "<td colspan =  ",
    ],
)
def test_broken_markup_does_not_go_quadratic(piece):
    """Python's own HTML parser took minutes on some of these, or raised, until
    3.12.12: the Linux suite passed and the Mac and Windows ones never ended."""
    started = time.monotonic()
    with contextlib.suppress(UnreadableStatement):
        parsing.read(b"<html>" + piece.encode() * 100_000)
    assert time.monotonic() - started < 10


def test_the_account_is_found_past_a_long_stylesheet():
    page = STATEMENT.replace(b"color: red", b"color: red;" * 10_000).replace(
        b"Example Bank", b"Account NL00BANK0123456789"
    )
    assert "NL00BANK0123456789" in (identifiers.read_evidence(page).head or "")


def test_over_http_the_page_stages_its_rows_and_a_sign_in_page_says_why(client):
    world = _household_with_accounts(client)

    def send(raw: bytes):
        return client.post(
            f"/api/households/{world['household']['id']}/imports",
            data={"account_id": world["card"]["id"]},
            files={"file": ("movements.xls", raw, "application/vnd.ms-excel")},
            headers=HEADERS,
        )

    staged = send(STATEMENT)
    assert staged.status_code in (200, 201), staged.text
    assert [(one["parsed"]["payee"], one["parsed"]["amount"]) for one in staged.json()["lines"]] == [
        ("Corner Shop", -1250), ("Books & More", -2000),
    ]
    refused = send(b"<html><h1>Sign in</h1></html>")
    assert refused.status_code == 422
    assert refused.json()["code"] == "statement.unreadable.html_no_table"

    big = send(b"<table><tr><td colspan=9999>1<td>2</table>")
    assert big.json()["code"] == "statement.unreadable.html_too_large"
