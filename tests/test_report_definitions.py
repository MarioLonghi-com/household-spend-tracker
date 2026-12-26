"""What a report definition may say, and what a wrong one is told (#511).

No ledger here: `test_report_engine.py` holds the figures, and
`test_saved_reports.py` the saving.
"""

from __future__ import annotations

import json

import pytest

from app.errors import ValidationError
from app.services import report_definitions as definitions


def _report(**kw) -> dict:
    return {"schema_version": 1, "measure": "spend", **kw}


def _problems(document) -> list[tuple[str, str]]:
    with pytest.raises(ValidationError) as refused:
        definitions.validate(document)
    return [(one["path"], one["problem"]) for one in refused.value.fields["problems"]]


def test_defaults_are_filled_in_and_two_spellings_of_one_question_are_equal():
    short = definitions.validate(_report())
    assert short == {
        "schema_version": 1,
        "kind": "report",
        "measure": "spend",
        "by": "month",
        "split": None,
        "range": {"preset": "latest_12"},
        "currency": "split",
        "view": "bars",
        "filters": {"accounts": None, "categories": None, "payees": None, "cleared": None},
    }
    one = definitions.validate(_report(filters={"accounts": ["b", "a", "b"]}))
    two = definitions.validate(_report(by="month", filters={"accounts": ["a", "b"]}, view="bars"))
    assert one == two
    assert definitions.validate(one) == one, "the canonical form is not stable"


@pytest.mark.parametrize(
    ("document", "problems"),
    [
        ([], [("", "not_an_object")]),
        ({"measure": "spend"}, [("schema_version", "not_a_version")]),
        ({"schema_version": True, "measure": "spend"}, [("schema_version", "not_a_version")]),
        ({"schema_version": 99, "measure": "spend"}, [("schema_version", "from_a_newer_release")]),
        ({"schema_version": 1}, [("measure", "not_one_of")]),
        (_report(measure="SELECT 1"), [("measure", "not_one_of")]),
        (_report(sql="x"), [("sql", "unknown_key")]),
        (_report(by="category", split="group"), [("split", "not_with_this_measure")]),
        (_report(measure="net", by="payee"), [("by", "not_with_this_measure")]),
        (_report(view="calendar"), [("view", "not_one_of")]),
        (_report(currency="euros"), [("currency", "not_a_currency")]),
        (_report(range={"since": "2026-01-01"}), [("range", "needs_two_dates")]),
        (_report(range={"since": "2026-13-01", "until": "2026-01-01"}), [("range.since", "not_a_date")]),
        (
            _report(range={"since": "2026-02-01", "until": "2026-01-01"}),
            [("range", "ends_before_it_starts")],
        ),
        (
            _report(range={"preset": "all", "since": "2026-01-01"}),
            [("range", "preset_or_dates")],
        ),
        (_report(by="day", range={"preset": "all"}), [("range.preset", "too_long_by_day")]),
        (
            _report(by="day", range={"since": "2020-01-01", "until": "2026-01-01"}),
            [("range", "too_long_by_day")],
        ),
        (_report(filters={"accounts": "a"}), [("filters.accounts", "not_a_list_of_ids")]),
        (_report(filters={"accounts": ["a b"]}), [("filters.accounts", "not_a_list_of_ids")]),
        (
            _report(filters={"categories": {"uncategorised": "yes"}}),
            [("filters.categories.uncategorised", "not_true_or_false")],
        ),
        (
            _report(measure="balance", filters={"cleared": "cleared"}),
            [("filters.cleared", "not_for_a_balance")],
        ),
        # Every problem at once, so a program corrects them in one go.
        (
            _report(currency="euros", filters={"colour": 1, "payees": 3}),
            [
                ("currency", "not_a_currency"),
                ("filters.colour", "unknown_key"),
                ("filters.payees", "not_a_list_of_ids"),
            ],
        ),
    ],
)
def test_what_is_wrong_is_said_with_its_path(document, problems):
    assert _problems(document) == problems


@pytest.mark.parametrize(
    ("tiles", "problems"),
    [
        ("none", [("tiles", "not_a_list")]),
        ([{"report": "builtin:cash-flow", "span": 5}], [("tiles[0].span", "not_a_width")]),
        ([{"report": "cash-flow"}], [("tiles[0].report", "not_a_report")]),
        (
            [{"report": "builtin:cash-flow"}, {"report": "builtin:cash-flow"}],
            [("tiles[1].report", "twice")],
        ),
        ([{"report": f"saved:{n}"} for n in range(25)], [("tiles", "too_many")]),
    ],
)
def test_a_dashboard_is_checked_too(tiles, problems):
    assert _problems({"schema_version": 1, "kind": "dashboard", "tiles": tiles}) == problems


def test_a_document_from_an_older_release_is_upgraded_when_read(monkeypatch):
    """The exit rule: a version 1 document still opens once version 2 exists,
    and the changed value is asserted rather than that something ran."""

    def rename_measure(document):
        document["measure"] = {"spending": "spend"}.get(document["measure"], document["measure"])
        return document

    monkeypatch.setattr(definitions, "SCHEMA_VERSION", 2)
    monkeypatch.setattr(definitions, "UPGRADES", {1: rename_measure})
    old = {"schema_version": 1, "measure": "spending"}
    now = definitions.validate(old)
    assert (now["schema_version"], now["measure"]) == (2, "spend")
    assert old == {"schema_version": 1, "measure": "spending"}, "the stored document was changed"


def test_every_shape_validates_with_each_of_its_views_and_the_schema_agrees():
    schema = definitions.json_schema()["oneOf"][0]
    listed = {
        (
            one["properties"]["measure"]["const"],
            one["properties"]["by"]["const"],
            one["properties"]["split"]["const"],
        ): tuple(one["properties"]["view"]["enum"])
        for one in schema["anyOf"]
    }
    assert listed == definitions.SHAPES
    for (measure, by, split), views in definitions.SHAPES.items():
        for view in views:
            clean = definitions.validate(_report(measure=measure, by=by, split=split, view=view))
            assert (clean["measure"], clean["by"], clean["split"], clean["view"]) == (
                measure, by, split, view,
            )
    properties = set(definitions.validate(_report()))
    assert properties == set(schema["properties"])


def test_a_file_round_trips_and_says_where_it_is_broken():
    definition = definitions.BUILT_IN["category-mix"]
    text = definitions.as_file("Mine, ünïcode", definition).decode()
    assert definitions.parse_text(text) == ("Mine, ünïcode", definition)
    assert definitions.parse_text(json.dumps(definition)) == (None, definition)

    broken = text.replace('"measure": "spend",', '"measure": "spend"')
    with pytest.raises(ValidationError) as refused:
        definitions.parse_text(broken)
    line = refused.value.fields["problems"][0]["line"]
    assert '"by"' in broken.splitlines()[line - 1], "the error does not name the line it is on"

    wrong = text.replace('"cleared": null', '"cleared": "maybe"')
    line = definitions.line_of(wrong, "filters.cleared")
    assert "maybe" in wrong.splitlines()[line - 1]
    assert definitions.line_of(wrong, "filters.nothing") is None


def test_an_import_leaves_ids_behind_and_names_the_filters():
    definition = definitions.validate(
        _report(
            filters={
                "accounts": ["a"],
                "payees": ["p"],
                "categories": {"groups": ["g"], "uncategorised": True},
                "cleared": "cleared",
            }
        )
    )
    kept, removed = definitions.without_ids(definition)
    assert removed == ["accounts", "payees", "categories"]
    assert kept["filters"] == {
        "accounts": None, "categories": None, "payees": None, "cleared": "cleared",
    }
    loose, removed = definitions.without_ids(definitions.BUILT_IN["uncategorised"])
    assert removed == []
    assert loose["filters"]["categories"]["uncategorised"] is True
