"""Taught statement formats (#79): teaching, recognising, versions, sharing.

Two of everything: two banks whose exports the sniffer cannot read, two
formats, two households, two accounts in two currencies. One bank in this
file is how a format that read the *other* bank's export would go unnoticed.
"""

from __future__ import annotations

import json
from datetime import date
from decimal import Decimal

import pytest
from sqlalchemy import select

from app.audit.batch import batch
from app.audit.undo import undo_batch
from app.errors import Conflict, NotFound, ValidationError
from app.models import Batch, BatchKind, BatchStatus, ImportOutcome, StatementFormat, Transaction
from app.services import importing
from app.services import statement_formats as formats
from statements import parsing, taught
from tests.conftest import HEADERS

# A Dutch-style export: unsigned amounts with a direction column, a status
# column in the bank's own words, a reference, and a title block above.
NOORD = (
    b"Rekening;NL00BANK0123456789\n"
    b";;\n"
    b"Boekdatum;Omschrijving;Bedrag;Af Bij;Kenmerk;Status\n"
    b"03-02-2026;Supermarkt Noord;12,50;Af;K001;Verwerkt\n"
    b"04-02-2026;Salaris;2.100,00;Bij;K002;Verwerkt\n"
    b"05-02-2026;Tankstation;40,00;Af;K003;Teruggeboekt\n"
    b"06-02-2026;Bakker;3,20;Af;K004;In behandeling\n"
    b"07-02-2026;Kiosk;1,00;Af;K005;Geblokkeerd\n"
)
NOORD_SPEC = {
    "version": 1,
    "headers": ["Boekdatum", "Omschrijving", "Bedrag", "Af Bij", "Kenmerk", "Status"],
    "columns": {
        "date": "Boekdatum", "payee": "Omschrijving", "amount": "Bedrag",
        "direction": "Af Bij", "reference": "Kenmerk", "state": "Status",
    },
    "date_format": "%d-%m-%Y",
    "decimal_separator": ",",
    "direction": {"out": ["Af"], "in": ["Bij"]},
    "states": {
        "happened": ["Verwerkt"],
        "did_not_happen": ["Teruggeboekt"],
        "not_yet": ["In behandeling"],
    },
}

# A Polish-style export: no header word the sniffer knows, signed amounts,
# a running balance.
WISLA = (
    "Dzień operacji,Tytuł,Kwota,Stan po operacji\n"
    '13.02.2026,Piekarnia,"-8,40","991,60"\n'
    '14.02.2026,Wypłata,"3000,00","3991,60"\n'
).encode()
WISLA_SPEC = {
    "version": 1,
    "headers": ["Dzień operacji", "Tytuł", "Kwota", "Stan po operacji"],
    "columns": {
        "date": "Dzień operacji", "payee": "Tytuł", "amount": "Kwota",
        "balance": "Stan po operacji",
    },
    "date_format": "%d.%m.%Y",
    "decimal_separator": ",",
}


def _read(rows):
    return [(row.when, row.amount, row.payee) for row in rows if not row.problem]


# --------------------------------------------------------------------------- #
# The library: reading with a taught format
# --------------------------------------------------------------------------- #


def test_the_sniffer_alone_cannot_read_either_bank():
    """What teaching is for. If this ever passes by guessing, the fixtures
    below have stopped proving anything."""
    sniffed, rows = parsing.read(WISLA)
    assert sniffed.format.date_column is None
    assert _read(rows) == []
    # The Dutch file has words the sniffer knows, and it still reads every
    # amount as money in: nothing tells it what "Af" means.
    _, rows = parsing.read(NOORD)
    assert all(row.amount > 0 for row in rows if not row.problem)


def test_each_file_is_read_by_its_own_format_whichever_is_tried_first():
    noord, wisla = taught.Taught.from_dict(NOORD_SPEC), taught.Taught.from_dict(WISLA_SPEC)
    for order in ([noord, wisla], [wisla, noord]):
        sniffed, rows = parsing.read(NOORD, taught=order)
        assert order[sniffed.taught] is noord
        assert _read(rows) == [
            (date(2026, 2, 3), Decimal("-12.50"), "Supermarkt Noord"),
            (date(2026, 2, 4), Decimal("2100.00"), "Salaris"),
        ]
        sniffed, rows = parsing.read(WISLA, taught=order)
        assert order[sniffed.taught] is wisla
        assert _read(rows) == [
            (date(2026, 2, 13), Decimal("-8.40"), "Piekarnia"),
            (date(2026, 2, 14), Decimal("3000.00"), "Wypłata"),
        ]
        assert [row.balance for row in rows] == [Decimal("991.60"), Decimal("3991.60")]


def test_status_words_mean_what_the_format_was_told_and_an_unknown_one_is_held():
    _, rows = parsing.read(NOORD, taught=[taught.Taught.from_dict(NOORD_SPEC)])
    problems = {row.line_no: row.problem for row in rows if row.problem}
    assert "Teruggeboekt, so no money moved" in problems[5]
    assert "In behandeling: it has not settled" in problems[6]
    # "Geblokkeerd" is in none of the three lists. It must not import.
    assert "Geblokkeerd, and this format has not been told" in problems[7]
    assert all(row.amount is None for row in rows if row.problem)


def test_a_direction_word_the_format_was_never_told_is_a_problem_not_a_guess():
    spec = {**NOORD_SPEC, "direction": {"out": ["Af"], "in": []}}
    _, rows = parsing.read(NOORD, taught=[taught.Taught.from_dict(spec)])
    by_payee = {row.raw.split(";")[1]: row for row in rows}
    assert by_payee["Supermarkt Noord"].amount == Decimal("-12.50")
    assert by_payee["Salaris"].amount is None
    assert "'Bij'" in by_payee["Salaris"].problem


def test_inverting_the_signs_turns_a_bill_into_spending():
    """`Format.invert_amounts` was declared, read by `parse`, and set by
    nothing. A taught format is what sets it."""
    spec = {**WISLA_SPEC, "invert_amounts": True}
    _, rows = parsing.read(WISLA, taught=[taught.Taught.from_dict(spec)])
    assert [row.amount for row in rows] == [Decimal("8.40"), Decimal("-3000.00")]


def test_a_reference_becomes_the_import_id_hashed_in_full():
    _, rows = parsing.read(NOORD, taught=[taught.Taught.from_dict(NOORD_SPEC)])
    ids = [row.fitid for row in rows if not row.problem]
    assert ids == [parsing.reference_id("K001"), parsing.reference_id("K002")]
    assert len(set(ids)) == 2
    # 256 bits, in the 64 characters an import id may be.
    assert all(len(one) == len("SR:") + 43 for one in ids)


def test_the_header_is_found_wherever_the_title_block_puts_it_and_accents_aside():
    longer = b"Rekeninghouder;Somebody\n" + NOORD
    sniffed, rows = parsing.read(longer, taught=[taught.Taught.from_dict(NOORD_SPEC)])
    assert sniffed.taught == 0 and sniffed.format.skip_rows == 2
    assert len(_read(rows)) == 2
    folded = WISLA.replace("Dzień".encode(), b"DZIEN").replace("Tytuł".encode(), "TYTUŁ".encode())
    sniffed, rows = parsing.read(folded, taught=[taught.Taught.from_dict(WISLA_SPEC)])
    assert sniffed.taught == 0
    assert _read(rows)[0] == (date(2026, 2, 13), Decimal("-8.40"), "Piekarnia")


def test_a_changed_export_falls_back_to_the_guess_and_says_which_columns_went():
    changed = WISLA.replace(b"Kwota", b"Kwota PLN")
    sniffed, _ = parsing.read(
        changed,
        taught=[taught.Taught.from_dict(NOORD_SPEC), taught.Taught.from_dict(WISLA_SPEC)],
        expected=1,
    )
    assert sniffed.taught is None
    assert sniffed.unmatched == (1, ["Kwota"], ["Kwota PLN"])


def test_the_sniffer_still_runs_and_its_disagreement_is_reported():
    sniffed, _ = parsing.read(WISLA, taught=[taught.Taught.from_dict(WISLA_SPEC)])
    assert {"date_column", "amount_column", "date_format"} <= set(sniffed.differs)
    # A format that says what the sniffer would have said disagrees on nothing.
    plain = b"Date,Description,Amount\n2026-01-05,Coffee,-4.20\n"
    spec = taught.draft(parsing.read(plain)[0])
    sniffed, _ = parsing.read(plain, taught=[taught.Taught.from_dict(spec)])
    assert sniffed.taught == 0 and sniffed.differs == []


@pytest.mark.parametrize(
    ("change", "reason"),
    [
        ({"columns": {"payee": "Tytuł", "amount": "Kwota"}}, "no_date"),
        ({"columns": {"date": "Dzień operacji"}}, "money_shape"),
        ({"columns": {"date": "Dzień operacji", "amount": "Kwota", "inflow": "Tytuł"}}, "money_shape"),
        ({"columns": {"date": "Dzień operacji", "amount": "Nope"}}, "column_not_in_headers"),
        ({"columns": {"date": "Kwota", "amount": "Kwota"}}, "column_twice"),
        ({"date_format": "%d.%m.%Y; import os"}, "date_format"),
        ({"decimal_separator": ";"}, "decimal_separator"),
        ({"version": 2}, "newer_version"),
        ({"password": "hunter2"}, "unknown_field"),
        ({"rows": [["13.02.2026", "Piekarnia"]]}, "unknown_field"),
        ({"pattern": "(a+)+$"}, "unknown_field"),
        ({"headers": ["only one"]}, "headers"),
        ({"states": {"happened": ["x"]}}, "states"),
    ],
)
def test_a_format_that_is_not_one_is_refused_with_the_reason(change, reason):
    with pytest.raises(taught.InvalidFormat) as refused:
        taught.Taught.from_dict({**WISLA_SPEC, **change})
    assert refused.value.reason == reason


def test_a_format_holds_column_names_and_choices_and_nothing_else():
    """No credentials, no statement rows: the keys are these and only these,
    and every value is a header name, a word of the bank's, or a choice."""
    for spec, raw in ((NOORD_SPEC, NOORD), (WISLA_SPEC, WISLA)):
        said = taught.Taught.from_dict(spec).to_dict()
        assert set(said) <= {
            "version", "headers", "columns", "date_format", "decimal_separator",
            "invert_amounts", "direction", "states",
        }
        text = json.dumps(said, ensure_ascii=False)
        # No cell of any data row made it into the format.
        table = taught.table_of(raw, parsing.read(raw)[0].format)
        header = max(i for i, row in enumerate(table) if "Kwota" in row or "Bedrag" in row)
        words = {w for words in (said.get("states") or {}).values() for w in words}
        words |= set((said.get("direction") or {}).get("out", []))
        words |= set((said.get("direction") or {}).get("in", []))
        for row in table[header + 1 :]:
            for cell in row:
                if cell and cell not in words:
                    assert cell not in text, cell
        # And nothing from the title block above the header either.
        assert "NL00BANK0123456789" not in text


def test_a_format_survives_the_round_trip_it_is_stored_through():
    for spec in (NOORD_SPEC, WISLA_SPEC):
        once = taught.Taught.from_dict(spec)
        again = taught.Taught.from_dict(json.loads(json.dumps(once.to_dict())))
        assert again == once and again.shape == once.shape


def test_a_lesson_shows_the_file_and_the_guess_then_the_taught_reading():
    first = taught.lesson(WISLA)
    assert first.rows[0] == ["Dzień operacji", "Tytuł", "Kwota", "Stan po operacji"]
    assert first.invalid == ("no_date", "date") and first.readable == 0
    taught_now = taught.lesson(WISLA, WISLA_SPEC)
    assert taught_now.invalid is None
    assert (taught_now.readable, taught_now.problems) == (2, 0)
    assert taught_now.result[0]["amount"] == "-8.40"
    assert taught_now.result[0]["date"] == "2026-02-13"
    # 13.02.2026 reads one way only, so one way is all that is offered.
    assert [one["format"] for one in taught_now.date_formats] == ["%d.%m.%Y"]
    # 03-02-2026 reads two ways, and the lesson shows each as a date.
    two = {one["format"]: one["date"] for one in taught.lesson(NOORD, NOORD_SPEC).date_formats}
    assert two == {"%d-%m-%Y": "2026-02-03", "%m-%d-%Y": "2026-03-02"}


def test_a_lesson_lists_the_status_and_direction_words_with_their_counts():
    found = taught.lesson(NOORD, NOORD_SPEC)
    assert {one["value"]: one["rows"] for one in found.direction_values} == {"Af": 4, "Bij": 1}
    assert [one["value"] for one in found.state_values][0] == "Verwerkt"
    assert (found.readable, found.problems) == (2, 3)


def test_pointing_at_another_header_row_starts_from_its_names():
    found = taught.lesson(NOORD, header_row=0)
    assert found.header_row == 0
    assert found.spec["headers"] == ["Rekening", "NL00BANK0123456789"]
    assert found.spec["columns"] == {}


# --------------------------------------------------------------------------- #
# The service: keeping formats, per household
# --------------------------------------------------------------------------- #


@pytest.fixture()
def write(session, owner, household):
    def _open(house=None):
        return batch(
            session, kind=BatchKind.manual, actor_id=owner.id,
            household_id=(house or household).id,
        )

    return _open


@pytest.fixture()
def both(session, household, write):
    with write():
        noord = formats.teach(session, household.id, name="Noordbank, export", spec=NOORD_SPEC)
        wisla = formats.teach(session, household.id, name="Wisła, wyciąg", spec=WISLA_SPEC)
    return noord, wisla


def test_a_taught_format_is_kept_at_version_one_with_its_shape(session, household, both):
    noord, wisla = both
    assert [row.name for row in formats.listed(session, household.id)] == [
        "Noordbank, export", "Wisła, wyciąg",
    ]
    assert (noord.current.version, wisla.current.version) == (1, 1)
    assert noord.current.shape == taught.shape_of(NOORD_SPEC["headers"])
    assert noord.current.shape != wisla.current.shape
    assert wisla.current.spec["columns"]["balance"] == "Stan po operacji"


def test_teaching_again_adds_a_version_and_keeps_the_earlier_one(session, both, write):
    _, wisla = both
    with write():
        formats.teach_again(session, wisla, {**WISLA_SPEC, "invert_amounts": True})
    assert [(v.version, v.spec["invert_amounts"]) for v in wisla.versions] == [(1, False), (2, True)]
    # Saying the same thing again is not a change in how files are read.
    with write():
        formats.teach_again(session, wisla, {**WISLA_SPEC, "invert_amounts": True})
    assert [v.version for v in wisla.versions] == [1, 2]


def test_a_name_is_needed_and_is_one_formats_only(session, household, both, write):
    with pytest.raises(ValidationError) as refused, write():
        formats.teach(session, household.id, name="  ", spec=WISLA_SPEC)
    assert refused.value.code == "statement_format.needs_name"
    with pytest.raises(Conflict) as refused, write():
        formats.teach(session, household.id, name="noordbank, EXPORT", spec=WISLA_SPEC)
    assert refused.value.code == "statement_format.name_taken"
    with pytest.raises(ValidationError) as refused, write():
        formats.teach(session, household.id, name="Broken", spec={**WISLA_SPEC, "extra": 1})
    assert refused.value.params == {"reason": "unknown_field", "field": "format.extra"}
    assert len(formats.listed(session, household.id)) == 2


def test_another_households_format_is_not_found(session, household, other_household, both):
    noord, _ = both
    assert formats.get(session, household.id, noord.id) is noord
    with pytest.raises(NotFound):
        formats.get(session, other_household.id, noord.id)
    assert formats.listed(session, other_household.id) == []


def test_teaching_is_in_history_and_undone_there(session, household, owner, both):
    noord, _ = both
    taught_in = session.execute(
        select(Batch).where(Batch.household_id == household.id).order_by(Batch.started_at.desc())
    ).scalars().first()
    undo_batch(session, taught_in.id, actor_id=owner.id)
    assert formats.listed(session, household.id) == []
    assert session.get(StatementFormat, noord.id) is None


def _stage(session, owner, household, account, raw):
    known, expected = formats.candidates(session, household.id, account)
    sniffed, rows = parsing.read(raw, taught=[one.taught for one in known], expected=expected)
    source = {
        "filename": "statement.csv", "sha256": importing.file_digest(raw), "bytes": len(raw),
        "account_id": account.id, "format": sniffed.format.describe(),
    }
    if sniffed.taught is not None:
        used = known[sniffed.taught]
        source["taught"] = {
            "format_id": used.row.id, "name": used.row.name, "version": used.version.version,
        }
    with batch(
        session, kind=BatchKind.imported, actor_id=owner.id, household_id=household.id,
        source=source,
    ) as staged:
        lines = importing.stage_parsed(session, account=account, rows=rows, batch_row=staged)
        staged.status = BatchStatus.preview
    return sniffed, staged, lines


def _commit(session, owner, household, account, staged):
    with batch(session, kind=BatchKind.imported, actor_id=owner.id, household_id=household.id):
        importing.commit(session, batch_row=staged, account=account)
        staged.status = BatchStatus.applied


def test_two_banks_into_two_accounts_each_read_by_its_own_format(
    session, owner, household, accounts, both
):
    noord, wisla = both
    sniffed, staged, _ = _stage(session, owner, household, accounts["checking"], NOORD)
    assert staged.source["taught"]["format_id"] == noord.id
    _commit(session, owner, household, accounts["checking"], staged)
    sniffed, staged, _ = _stage(session, owner, household, accounts["pounds"], WISLA)
    assert staged.source["taught"]["format_id"] == wisla.id
    _commit(session, owner, household, accounts["pounds"], staged)

    def landed(account):
        return sorted(
            session.execute(
                select(Transaction.amount, Transaction.date).where(
                    Transaction.account_id == account.id
                )
            ).all()
        )

    # Minor units, in each account's own currency, and neither file's rows in
    # the other's account.
    assert landed(accounts["checking"]) == [
        (-1250, date(2026, 2, 3)), (210000, date(2026, 2, 4)),
    ]
    assert landed(accounts["pounds"]) == [
        (-840, date(2026, 2, 13)), (300000, date(2026, 2, 14)),
    ]
    assert formats.imports_read(session, household.id) == {noord.id: 1, wisla.id: 1}


def test_a_line_imported_before_its_reference_was_known_is_still_recognised(
    session, owner, household, accounts, write
):
    """The reference becomes the import id, ahead of the derived key -- and
    the derived key rides along, or teaching a format would import last
    month again."""
    account = accounts["checking"]
    without = {k: v for k, v in NOORD_SPEC.items()}
    without["columns"] = {k: v for k, v in NOORD_SPEC["columns"].items() if k != "reference"}
    with write():
        row = formats.teach(session, household.id, name="Noordbank", spec=without)
    _, staged, _ = _stage(session, owner, household, account, NOORD)
    _commit(session, owner, household, account, staged)
    before = session.execute(
        select(Transaction.import_id).where(Transaction.account_id == account.id)
    ).scalars().all()
    assert all(one.startswith("ST:") for one in before) and len(before) == 2

    with write():
        formats.teach_again(session, row, NOORD_SPEC)
    _, staged, lines = _stage(session, owner, household, account, NOORD + b"08-02-2026;Slager;9,00;Af;K006;Verwerkt\n")
    outcomes = {line.parsed["payee"]: line.outcome for line in lines if line.parsed}
    assert outcomes == {
        "Supermarkt Noord": ImportOutcome.duplicate_skipped,
        "Salaris": ImportOutcome.duplicate_skipped,
        "Slager": ImportOutcome.created,
    }
    new = next(line for line in lines if line.parsed and line.parsed["payee"] == "Slager")
    assert new.parsed["import_id"] == parsing.reference_id("K006")
    assert importing.read_before_with(
        session, account_id=account.id, format_id=row.id, version=2
    ) == 1


def test_the_accounts_own_format_wins_when_two_fit_one_file(
    session, household, accounts, both, write
):
    """Two banks can share their header names. Open question 3 of #79."""
    _, wisla = both
    with write():
        twin = formats.teach(
            session, household.id, name="Wisła, karta", spec={**WISLA_SPEC, "invert_amounts": True}
        )
    assert twin.current.shape == wisla.current.shape
    with write():
        formats.link(session, accounts["pounds"], wisla)
        formats.link(session, accounts["card"], twin)
    for account, wanted, first in (
        (accounts["pounds"], wisla, Decimal("-8.40")),
        (accounts["card"], twin, Decimal("8.40")),
    ):
        known, expected = formats.candidates(session, household.id, account)
        sniffed, rows = parsing.read(WISLA, taught=[one.taught for one in known], expected=expected)
        assert known[sniffed.taught].row is wanted
        assert rows[0].amount == first


def test_deleting_a_format_unlinks_its_accounts_and_undo_puts_both_back(
    session, owner, household, accounts, both, write
):
    noord, _ = both
    with write():
        formats.link(session, accounts["checking"], noord)
    with write() as deleting:
        formats.remove(session, noord)
    assert accounts["checking"].statement_format_id is None
    assert [row.name for row in formats.listed(session, household.id)] == ["Wisła, wyciąg"]
    undo_batch(session, deleting.id, actor_id=owner.id)
    session.expire_all()
    assert accounts["checking"].statement_format_id == noord.id
    back = formats.get(session, household.id, noord.id)
    assert back.current.spec["columns"]["direction"] == "Af Bij"


def test_a_format_file_carries_the_shape_to_another_household(
    session, household, other_household, both, write
):
    noord, _ = both
    text = formats.as_file(noord)
    said = json.loads(text)
    assert set(said) == {"spend_tracker_statement_format", "name", "format"}
    # Nothing of the household it came from but the name it gave the format.
    assert noord.id not in text and household.id not in text
    with write(other_household):
        theirs = formats.from_file(session, other_household.id, text.encode())
        again = formats.from_file(session, other_household.id, text.encode())
    assert theirs.household_id == other_household.id and theirs.id != noord.id
    assert theirs.current.spec == noord.current.spec
    assert (theirs.name, again.name) == ("Noordbank, export", "Noordbank, export (2)")
    _, rows = parsing.read(NOORD, taught=[taught.Taught.from_dict(theirs.current.spec)])
    assert _read(rows)[0] == (date(2026, 2, 3), Decimal("-12.50"), "Supermarkt Noord")


@pytest.mark.parametrize(
    "raw",
    [
        b"not json",
        b"[]",
        json.dumps({"name": "x", "format": WISLA_SPEC}).encode(),
        json.dumps({"spend_tracker_statement_format": 9, "name": "x", "format": WISLA_SPEC}).encode(),
        json.dumps(
            {"spend_tracker_statement_format": 1, "name": "x", "format": WISLA_SPEC, "run": "rm"}
        ).encode(),
        b"{" + b" " * (70 * 1024) + b"}",
    ],
)
def test_a_file_that_is_not_a_format_is_refused_and_nothing_is_kept(session, household, write, raw):
    with pytest.raises(ValidationError) as refused, write():
        formats.from_file(session, household.id, raw)
    assert refused.value.code == "statement_format.not_a_format_file"
    assert formats.listed(session, household.id) == []


def test_a_format_file_with_a_bad_format_inside_says_what_is_wrong(session, household, write):
    raw = json.dumps(
        {"spend_tracker_statement_format": 1, "name": "x",
         "format": {**WISLA_SPEC, "date_format": "%s"}}
    ).encode()
    with pytest.raises(ValidationError) as refused, write():
        formats.from_file(session, household.id, raw)
    assert refused.value.params == {"reason": "date_format", "field": "date_format"}
    assert formats.listed(session, household.id) == []


# --------------------------------------------------------------------------- #
# Over HTTP: the lesson, the upload that recognises, and the file
# --------------------------------------------------------------------------- #


def _two_households(client):
    from tests.test_api import _household_with_accounts

    home = _household_with_accounts(client)
    other = client.post("/api/households", json={"name": "Theirs"}, headers=HEADERS).json()
    return home, other


def _lesson(client, house, account, raw, spec=None, **more):
    data = {"account_id": account, **more}
    if spec is not None:
        data["spec"] = json.dumps(spec)
    return client.post(
        f"/api/households/{house}/imports/lesson",
        data=data,
        files={"file": ("statement.csv", raw, "text/csv")},
        headers=HEADERS,
    )


def test_teaching_in_the_preview_then_the_same_file_reads_right(client):
    from tests.test_api import _upload

    home, _ = _two_households(client)
    house, checking, card = home["household"]["id"], home["checking"]["id"], home["card"]["id"]

    # Read by guessing: nothing lands, and the preview says why.
    guessed = _upload(client, house, checking, WISLA.decode()).json()
    assert guessed["reading"] is None
    assert guessed["counts"].get("created", 0) == 0
    client.delete(f"/api/households/{house}/imports/{guessed['batch_id']}", headers=HEADERS)

    shown = _lesson(client, house, checking, WISLA).json()
    assert shown["invalid"] == {"reason": "no_date", "field": "date"}
    assert shown["rows"][1] == ["13.02.2026", "Piekarnia", "-8,40", "991,60"]
    taught_now = _lesson(client, house, checking, WISLA, WISLA_SPEC).json()
    assert taught_now["invalid"] is None and taught_now["readable"] == 2
    assert [(one["date"], one["amount"]) for one in taught_now["result"]] == [
        ("2026-02-13", "-8.40"), ("2026-02-14", "3000.00"),
    ]
    # The lesson staged nothing.
    assert client.get(f"/api/households/{house}/imports", headers=HEADERS).json() == []

    saved = client.post(
        f"/api/households/{house}/statement-formats",
        json={"name": "Wisła, wyciąg", "spec": WISLA_SPEC, "account_id": checking},
        headers=HEADERS,
    )
    assert saved.status_code == 201, saved.text
    fmt = saved.json()
    assert (fmt["version"], fmt["account_ids"], fmt["imports"]) == (1, [checking], 0)

    preview = _upload(client, house, checking, WISLA.decode()).json()
    assert preview["reading"]["format_id"] == fmt["id"]
    assert preview["reading"]["version"] == 1
    assert "date_column" in preview["reading"]["differs"]
    assert preview["detected"]["date_column"] == "Dzień operacji"
    amounts = sorted(line["parsed"]["amount"] for line in preview["lines"] if line["parsed"])
    assert amounts == [-840, 300000]
    done = client.post(
        f"/api/households/{house}/imports/{preview['batch_id']}/commit", json={}, headers=HEADERS
    )
    assert done.status_code == 200, done.text
    assert done.json()["created"] == 2
    listed = client.get(f"/api/households/{house}/statement-formats", headers=HEADERS).json()
    assert [(one["name"], one["imports"]) for one in listed] == [("Wisła, wyciąg", 1)]

    # The second bank, into the second account, read by its own format.
    client.post(
        f"/api/households/{house}/statement-formats",
        json={"name": "Noordbank", "spec": NOORD_SPEC},
        headers=HEADERS,
    )
    second = _upload(client, house, card, NOORD.decode()).json()
    assert second["reading"]["name"] == "Noordbank"
    assert sorted(line["parsed"]["amount"] for line in second["lines"] if line["parsed"]) == [
        -1250, 210000,
    ]
    held = [line["reason_code"] for line in second["lines"] if "Geblokkeerd" in (line["reason"] or "")]
    assert held == ["statement.row.state_unknown"]


def test_teaching_again_is_a_version_and_the_preview_says_the_format_changed(client):
    from tests.test_api import _upload

    home, _ = _two_households(client)
    house, checking = home["household"]["id"], home["checking"]["id"]
    fmt = client.post(
        f"/api/households/{house}/statement-formats",
        json={"name": "Wisła", "spec": WISLA_SPEC},
        headers=HEADERS,
    ).json()
    first = _upload(client, house, checking, WISLA.decode()).json()
    client.post(f"/api/households/{house}/imports/{first['batch_id']}/commit", json={}, headers=HEADERS)

    again = client.post(
        f"/api/households/{house}/statement-formats/{fmt['id']}/versions",
        json={"spec": {**WISLA_SPEC, "columns": {**WISLA_SPEC["columns"], "memo": "Tytuł"}}},
        headers=HEADERS,
    )
    assert again.status_code == 200, again.text
    assert [one["version"] for one in again.json()["versions"]] == [1, 2]

    later = WISLA.decode() + '15.02.2026,Kiosk,"-2,00","3989,60"\n'
    preview = _upload(client, house, checking, later, name="marzec.csv").json()
    assert preview["reading"]["version"] == 2
    assert preview["reading"]["changed_since"] == 1


def test_an_accounts_format_that_no_longer_fits_is_named_with_what_changed(client):
    from tests.test_api import _upload

    home, _ = _two_households(client)
    house, checking = home["household"]["id"], home["checking"]["id"]
    fmt = client.post(
        f"/api/households/{house}/statement-formats",
        json={"name": "Wisła", "spec": WISLA_SPEC, "account_id": checking},
        headers=HEADERS,
    ).json()
    changed = WISLA.decode().replace("Kwota", "Kwota PLN")
    preview = _upload(client, house, checking, changed).json()
    assert preview["reading"] is None
    assert preview["unmatched"] == {
        "format_id": fmt["id"], "name": "Wisła", "gone": ["Kwota"], "new": ["Kwota PLN"],
    }


def test_another_households_format_answers_404_on_every_route(client):
    home, other = _two_households(client)
    house, checking = home["household"]["id"], home["checking"]["id"]
    fmt = client.post(
        f"/api/households/{house}/statement-formats",
        json={"name": "Wisła", "spec": WISLA_SPEC},
        headers=HEADERS,
    ).json()
    theirs = f"/api/households/{other['id']}/statement-formats"
    assert client.get(theirs, headers=HEADERS).json() == []
    for method, path, body in (
        ("patch", f"{theirs}/{fmt['id']}", {"name": "Mine now"}),
        ("delete", f"{theirs}/{fmt['id']}", None),
        ("post", f"{theirs}/{fmt['id']}/versions", {"spec": WISLA_SPEC}),
        ("get", f"{theirs}/{fmt['id']}/file", None),
        ("put", f"{theirs}/{fmt['id']}/accounts/{checking}", None),
    ):
        answer = client.request(method, path, json=body, headers=HEADERS)
        assert answer.status_code == 404, (method, path, answer.text)
    # And an account of one household cannot be linked to the other's format.
    ours = f"/api/households/{house}/statement-formats/{fmt['id']}"
    account_there = client.post(
        f"/api/households/{other['id']}/accounts",
        json={"name": "Elsewhere", "type": "checking"},
        headers=HEADERS,
    ).json()
    assert client.put(f"{ours}/accounts/{account_there['id']}", headers=HEADERS).status_code == 404
    still = client.get(f"/api/households/{house}/statement-formats", headers=HEADERS).json()
    assert [(one["name"], one["account_ids"]) for one in still] == [("Wisła", [])]


def test_renaming_linking_and_deleting_change_what_is_listed(client):
    home, _ = _two_households(client)
    house, checking, card = home["household"]["id"], home["checking"]["id"], home["card"]["id"]
    base = f"/api/households/{house}/statement-formats"
    one = client.post(base, json={"name": "Wisła", "spec": WISLA_SPEC}, headers=HEADERS).json()
    two = client.post(base, json={"name": "Noordbank", "spec": NOORD_SPEC}, headers=HEADERS).json()

    taken = client.patch(f"{base}/{one['id']}", json={"name": "noordbank"}, headers=HEADERS)
    assert (taken.status_code, taken.json()["code"]) == (409, "statement_format.name_taken")
    renamed = client.patch(f"{base}/{one['id']}", json={"name": "Wisła, wyciąg"}, headers=HEADERS)
    assert renamed.json()["name"] == "Wisła, wyciąg"

    client.put(f"{base}/{one['id']}/accounts/{checking}", headers=HEADERS)
    client.put(f"{base}/{two['id']}/accounts/{card}", headers=HEADERS)
    # Linking an account to another format moves it; it has one.
    moved = client.put(f"{base}/{two['id']}/accounts/{checking}", headers=HEADERS).json()
    assert sorted(moved["account_ids"]) == sorted([checking, card])
    listed = {f["name"]: f["account_ids"] for f in client.get(base, headers=HEADERS).json()}
    assert listed["Wisła, wyciąg"] == []
    unlinked = client.delete(f"{base}/{two['id']}/accounts/{card}", headers=HEADERS).json()
    assert unlinked["account_ids"] == [checking]

    assert client.delete(f"{base}/{two['id']}", headers=HEADERS).status_code == 204
    assert [f["name"] for f in client.get(base, headers=HEADERS).json()] == ["Wisła, wyciąg"]
    accounts = client.get(f"/api/households/{house}/accounts", headers=HEADERS).json()
    assert {a["name"]: a["statement_format_id"] for a in accounts} == {"Checking": None, "Visa": None}


def test_a_format_file_downloads_and_loads_into_the_other_household(client):
    home, other = _two_households(client)
    house = home["household"]["id"]
    fmt = client.post(
        f"/api/households/{house}/statement-formats",
        json={"name": "Noordbank", "spec": NOORD_SPEC},
        headers=HEADERS,
    ).json()
    file = client.get(f"/api/households/{house}/statement-formats/{fmt['id']}/file", headers=HEADERS)
    assert file.headers["content-disposition"].startswith("attachment")
    assert fmt["id"] not in file.text and house not in file.text

    loaded = client.post(
        f"/api/households/{other['id']}/statement-formats/file",
        files={"file": ("statement-format.json", file.content, "application/json")},
        headers=HEADERS,
    )
    assert loaded.status_code == 201, loaded.text
    assert loaded.json()["spec"] == fmt["spec"] and loaded.json()["id"] != fmt["id"]

    bad = client.post(
        f"/api/households/{other['id']}/statement-formats/file",
        files={"file": ("statement.csv", NOORD, "text/csv")},
        headers=HEADERS,
    )
    assert (bad.status_code, bad.json()["code"]) == (422, "statement_format.not_a_format_file")
    theirs = client.get(f"/api/households/{other['id']}/statement-formats", headers=HEADERS).json()
    assert [one["name"] for one in theirs] == ["Noordbank"]


def test_a_file_that_states_its_own_meaning_has_nothing_to_teach(client):
    from pathlib import Path

    home, _ = _two_households(client)
    raw = (Path(__file__).parent / "statement_files" / "bank_sgml.ofx").read_bytes()
    answer = _lesson(client, home["household"]["id"], home["checking"]["id"], raw)
    assert answer.status_code == 422
    assert answer.json()["code"] == "statement.read.nothing_to_teach"


def test_a_lesson_refuses_a_spec_that_is_not_json_and_says_so(client):
    home, _ = _two_households(client)
    answer = client.post(
        f"/api/households/{home['household']['id']}/imports/lesson",
        data={"account_id": home["checking"]["id"], "spec": "{not json"},
        files={"file": ("statement.csv", WISLA, "text/csv")},
        headers=HEADERS,
    )
    assert (answer.status_code, answer.json()["code"]) == (422, "statement_format.invalid")


def test_a_lesson_says_how_the_chosen_columns_are_written():
    """The sniffer's separator was worked out for the column it picked. Point
    at another and the question is asked again: carried over, "." read
    -8,40 as -840 with every row looking well-formed."""
    guess = taught.lesson(WISLA)
    assert guess.suggested == {"date_format": None, "decimal_separator": None}
    pointed = {
        **guess.spec,
        "columns": {"date": "Dzień operacji", "payee": "Tytuł", "amount": "Kwota"},
    }
    assert (pointed["date_format"], pointed["decimal_separator"]) == ("%Y-%m-%d", ".")
    found = taught.lesson(WISLA, pointed)
    assert found.suggested == {"date_format": "%d.%m.%Y", "decimal_separator": ","}
    # Read as sent, it is a hundred times too large -- which is why it is said.
    assert found.result[0]["amount"] == "-840"
    right = taught.lesson(WISLA, {**pointed, **found.suggested})
    assert right.result[0]["amount"] == "-8.40"
