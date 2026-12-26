"""Saving reports and arranging the dashboard, through the API (#511).

Two households, and every write is read back: a 200 says the route ran.
"""

from __future__ import annotations

import pytest
from sqlalchemy import select
from sqlalchemy.orm import Session

from app.models import Batch, Change, ReportDefinition
from app.services import report_definitions
from tests.conftest import HEADERS, _setup_owner

SPEND = {"schema_version": 1, "measure": "spend"}
EATING = {"schema_version": 1, "measure": "spend", "by": "category", "view": "table"}


class Home:
    def __init__(self, client, house):
        self.client, self.id = client, house["id"]

    def call(self, method, path, **kw):
        return self.client.request(
            method, f"/api/households/{self.id}/reports{path}", headers=HEADERS, **kw
        )

    def save(self, name="Eating out", definition=EATING):
        made = self.call("POST", "/saved", json={"name": name, "definition": definition})
        assert made.status_code == 201, made.text
        return made.json()

    def undo_last(self):
        with Session(self.client.app_module.db_engine) as own:
            last = own.execute(
                select(Batch.id).where(Batch.household_id == self.id).order_by(Batch.started_at.desc())
            ).scalars().first()
        done = self.client.post(
            f"/api/households/{self.id}/batches/{last}/undo", json={}, headers=HEADERS
        )
        assert done.status_code == 200, done.text


@pytest.fixture()
def homes(client):
    _setup_owner(client)
    return [
        Home(client, client.post("/api/households", json={"name": name}, headers=HEADERS).json())
        for name in ("Home", "Away")
    ]


@pytest.fixture()
def home(homes):
    house = homes[0]
    account = house.client.post(
        f"/api/households/{house.id}/accounts",
        json={"name": "Everyday", "type": "checking", "currency": "EUR"},
        headers=HEADERS,
    ).json()
    house.account = account["id"]
    for day, amount in ((3, -1_250), (4, -750)):
        made = house.client.post(
            f"/api/households/{house.id}/transactions",
            json={
                "account_id": account["id"], "date": f"2026-01-{day:02d}", "amount": amount,
                "payee_name": "Cafe", "uncategorised": True,
            },
            headers=HEADERS,
        )
        assert made.status_code == 201, made.text
    return house


def _names(home) -> list[str]:
    return [one["name"] for one in home.call("GET", "/saved").json()]


def test_a_report_is_saved_renamed_and_saved_over(home):
    made = home.save()
    assert made["revision"] == 1
    assert made["definition"]["range"] == {"preset": "latest_12"}, "not kept in canonical form"

    done = home.call(
        "PUT", f"/saved/{made['id']}",
        json={"revision": 1, "name": "Eating out, by month", "definition": SPEND},
    ).json()
    assert (done["revision"], done["name"], done["definition"]["by"]) == (
        2, "Eating out, by month", "month",
    )
    assert home.call("GET", "/saved").json() == [done]
    same = home.call("PUT", f"/saved/{made['id']}", json={"revision": 1, "definition": SPEND})
    assert same.json()["revision"] == 2, "saving what it already says is not a change"


def test_a_stale_save_is_refused_and_changes_nothing(home):
    made = home.save()
    home.call("PUT", f"/saved/{made['id']}", json={"revision": 1, "name": "First"})
    late = home.call("PUT", f"/saved/{made['id']}", json={"revision": 1, "name": "Second"})
    assert late.status_code == 409
    assert late.json()["code"] == "report.changed_elsewhere"
    assert late.json()["code"] == "report.changed_elsewhere"
    assert _names(home) == ["First"]


def test_names_are_kept_apart_and_a_nameless_one_is_refused(home):
    home.save("Groceries")
    taken = home.call("POST", "/saved", json={"name": " groceries ", "definition": SPEND})
    assert (taken.status_code, taken.json()["code"]) == (409, "report.name_taken")
    empty = home.call("POST", "/saved", json={"name": "  ", "definition": SPEND})
    assert (empty.status_code, empty.json()["code"]) == (422, "report.needs_name")
    assert _names(home) == ["Groceries"]


def test_a_definition_that_cannot_be_used_is_refused_with_every_problem(home):
    refused = home.call(
        "POST", "/saved", json={"name": "Bad", "definition": {**SPEND, "by": "colour", "view": 3}}
    )
    assert refused.status_code == 422
    assert refused.json()["code"] == "report.definition_invalid"
    assert refused.json()["params"] == {"path": "by", "problem": "not_one_of"}
    assert "payee" in refused.json()["problems"][0]["allowed"]
    assert _names(home) == []
    run = home.call("POST", "/run", json={"reports": [{"definition": {**SPEND, "by": "colour"}}]})
    assert run.status_code == 422, "an unsaved run is the way around the validator"


def test_another_households_report_is_not_there(homes, home):
    made = home.save()
    away = homes[1]
    for method, path, body in [
        ("PUT", f"/saved/{made['id']}", {"revision": 1, "name": "Mine"}),
        ("DELETE", f"/saved/{made['id']}", None),
        ("GET", f"/saved/{made['id']}/file", None),
    ]:
        assert away.call(method, path, json=body).status_code == 404
    ran = away.call("POST", "/run", json={"reports": [{"report": f"saved:{made['id']}"}]}).json()
    assert ran["results"][0]["error"] == "report.not_found"
    tile = away.call(
        "PUT", "/dashboard", json={"revision": 0, "tiles": [{"report": f"saved:{made['id']}", "span": 2}]}
    )
    assert tile.status_code == 422
    assert _names(home) == ["Eating out"]
    assert _names(away) == []


def test_saving_is_in_history_and_undone_there(home):
    made = home.save()
    home.undo_last()
    assert _names(home) == []
    home.save()
    with Session(home.client.app_module.db_engine) as own:
        logged = own.execute(
            select(Change)
            .where(Change.table_name == "report_definitions")
            .order_by(Change.seq)
        ).scalars().all()
        assert logged[0].after["name"] == "Eating out"
        assert logged[0].row_id == made["id"]


# --------------------------------------------------------------------------- #
# The dashboard
# --------------------------------------------------------------------------- #


def test_the_dashboard_is_the_default_until_it_is_arranged_and_can_go_back(home):
    default = home.call("GET", "/dashboard").json()
    assert default["revision"] == 0
    assert default["tiles"] == report_definitions.DEFAULT_DASHBOARD["tiles"]

    mine = [{"report": "builtin:cash-flow", "span": 3}, {"report": "builtin:category-mix", "span": 1}]
    saved = home.call("PUT", "/dashboard", json={"revision": 0, "tiles": mine}).json()
    assert saved == {"tiles": mine, "revision": 1}
    assert home.call("GET", "/dashboard").json() == saved
    assert _names(home) == [], "the dashboard is not one of the saved reports"

    again = home.call("PUT", "/dashboard", json={"revision": 0, "tiles": mine[:1]})
    assert again.status_code == 409, "a second session that saw the default overwrote the first"
    assert home.call("GET", "/dashboard").json() == saved

    assert home.call("DELETE", "/dashboard").json() == default
    with Session(home.client.app_module.db_engine) as own:
        assert own.execute(select(ReportDefinition)).scalars().all() == []
    assert home.call("DELETE", "/dashboard").json() == default


def test_deleting_a_report_takes_its_tile_and_one_undo_brings_both_back(home):
    made = home.save()
    tiles = [{"report": f"saved:{made['id']}", "span": 4}, {"report": "builtin:cash-flow", "span": 2}]
    home.call("PUT", "/dashboard", json={"revision": 0, "tiles": tiles})

    assert home.call("DELETE", f"/saved/{made['id']}").status_code == 204
    assert home.call("GET", "/dashboard").json()["tiles"] == tiles[1:]
    home.undo_last()
    assert _names(home) == ["Eating out"]
    assert home.call("GET", "/dashboard").json()["tiles"] == tiles


# --------------------------------------------------------------------------- #
# Running, and the rows behind
# --------------------------------------------------------------------------- #


def test_one_request_answers_every_tile_and_a_gone_report_only_blanks_its_own(home):
    made = home.save(definition={**EATING, "range": {"preset": "all"}})
    ran = home.call(
        "POST", "/run",
        json={
            "reports": [
                {"report": f"saved:{made['id']}"},
                {"report": "saved:nobody"},
                {"report": "builtin:uncategorised"},
                {"definition": {**SPEND, "range": {"since": "2026-01-01", "until": "2026-01-31"}}},
            ]
        },
    ).json()["results"]
    assert [one["error"] for one in ran] == [None, "report.not_found", None, None]
    assert ran[0]["name"] == "Eating out"
    (panel,) = ran[0]["answer"]["panels"]
    assert (panel["currency"], panel["total_minor"], panel["total"]) == ("EUR", 2_000, "20.00")
    assert ran[2]["answer"]["panels"][0]["count"] == 2
    assert ran[3]["answer"]["columns"] == ["2026-01"]

    rows = home.call(
        "POST", "/behind",
        json={"report": f"saved:{made['id']}", "currency": "EUR", "series": "unset"},
    ).json()
    assert (rows["figure_minor"], rows["total_minor"]) == (2_000, -2_000)
    assert [one["amount_minor"] for one in rows["entries"]] == [-750, -1_250]
    assert rows["register_filter"]["categories"] == []
    assert rows["register_filter"]["uncategorised"] is True

    for body, code in [
        ({"currency": "EUR"}, "report.name_or_definition"),
        ({"report": "builtin:cash-flow", "currency": "JPY"}, "report.no_such_currency"),
    ]:
        refused = home.call("POST", "/behind", json=body)
        assert (refused.status_code, refused.json()["code"]) == (422, code)


def test_a_dashboard_reads_the_ledger_once(home):
    """However many tiles it has: a query per tile is what would make a
    dashboard slow, and nothing else would say so."""
    from sqlalchemy import event

    engine = home.client.app_module.db_engine
    reads: list[str] = []

    def note(_conn, _cursor, statement, *_rest):
        if "likelihood" in statement or "transactions.transfer_account_id" in statement:
            reads.append(statement)

    event.listen(engine, "before_cursor_execute", note)
    try:
        tiles = [{"report": f"builtin:{key}"} for key in report_definitions.BUILT_IN]
        ran = home.call("POST", "/run", json={"reports": tiles})
    finally:
        event.remove(engine, "before_cursor_execute", note)
    assert len(ran.json()["results"]) == len(report_definitions.BUILT_IN)
    assert len(reads) == 1


# --------------------------------------------------------------------------- #
# Files
# --------------------------------------------------------------------------- #


def test_a_report_round_trips_through_a_file_into_another_household(homes, home):
    made = home.save(
        definition={**EATING, "range": {"preset": "all"}, "filters": {"accounts": [home.account]}}
    )
    text = home.call("GET", f"/saved/{made['id']}/file").text
    assert home.id not in text

    away = homes[1]
    loaded = away.call("POST", "/saved/file", json={"text": text}).json()
    assert loaded["removed_filters"] == ["accounts"]
    assert loaded["report"]["name"] == "Eating out"
    assert loaded["report"]["definition"]["filters"]["accounts"] is None
    assert _names(away) == ["Eating out"]

    # Back into its own household, under another name, with the same figures.
    copy = home.call(
        "POST", "/saved/file", json={"text": text.replace('"Eating out"', '"The copy"')}
    ).json()["report"]
    ran = home.call(
        "POST", "/run",
        json={"reports": [{"report": f"saved:{one['id']}"} for one in (made, copy)]},
    ).json()["results"]
    assert ran[0]["answer"]["panels"] == ran[1]["answer"]["panels"] != []


def test_a_file_is_checked_with_the_line_each_problem_is_on(home):
    text = '{\n  "schema_version": 1,\n  "measure": "spend",\n  "by": "colour"\n}'
    checked = home.call("POST", "/validate", json={"text": text}).json()
    assert checked["valid"] is False
    assert [(one["path"], one["problem"], one["line"]) for one in checked["problems"]] == [
        ("by", "not_one_of", 4)
    ]
    broken = home.call("POST", "/validate", json={"text": '{\n  "a": 1,\n}'}).json()
    assert broken["problems"][0]["problem"] == "not_json"
    assert broken["problems"][0]["line"] in (2, 3)
    good = home.call("POST", "/validate", json={"text": text.replace("colour", "payee")}).json()
    assert (good["valid"], good["definition"]["view"]) == (True, "bars")
    assert _names(home) == [], "checking a file saved it"


def test_the_catalogue_and_the_schema_are_readable(home):
    catalogue = home.call("GET", "/catalogue").json()
    assert {one["key"] for one in catalogue["built_in"]} == set(report_definitions.BUILT_IN)
    assert {"measure": "balance", "by": "month", "split": "account", "views": ["line", "table"]} in (
        catalogue["shapes"]
    )
    schema = home.call("GET", "/schema").json()["definition"]
    assert schema["oneOf"][0]["properties"]["measure"]["enum"] == catalogue["measures"]
