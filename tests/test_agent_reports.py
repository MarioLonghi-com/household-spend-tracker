"""Reports an agent reads, runs and writes the definition of (#511).

Two households, a read key and a write key. The figures an agent gets are
held to the ones the person's screen gets, and every write is read back.
"""

from __future__ import annotations

from sqlalchemy import select
from sqlalchemy.orm import Session

from app.models import Batch
from tests import test_agent_links as links
from tests.conftest import HEADERS
from tests.test_agent_links import _call, _row

world = links.world

ALL = {"schema_version": 1, "measure": "spend", "by": "payee", "range": {"preset": "all"}}


def _screen(world, method, path, where="house", **kw):
    return world["client"].request(
        method, f"/api/households/{world[where]['id']}/reports{path}", headers=HEADERS, **kw
    )


def _spend(world):
    _row(world, "santander", 3, -1_250, "Cafe")
    _row(world, "santander", 4, -750, "Cafe")
    _row(world, "monzo", 4, -900, "Pub")
    _row(world, "away", 4, -99_900, "Elsewhere", where="away")


def test_an_agents_definition_gives_the_figures_the_screen_gives(world):
    """The exit rule: written by an agent or saved from the builder, one answer."""
    _spend(world)
    made = _call(world, "POST", "/reports/saved", json={"name": "By payee", "definition": ALL})
    assert made.status_code == 201, made.text
    report = made.json()["report"]
    assert _screen(world, "GET", "/saved").json() == [report]

    ask = {"reports": [{"report": f"saved:{report['id']}"}]}
    theirs = _call(world, "POST", "/reports/run", key="read", json=ask).json()
    ours = _screen(world, "POST", "/run", json=ask).json()
    assert theirs == ours
    panels = theirs["results"][0]["answer"]["panels"]
    assert {
        panel["currency"]: {one["name"]: one["total_minor"] for one in panel["series"]}
        for panel in panels
    } == {"EUR": {"Cafe": 2_000}, "GBP": {"Pub": 900}}

    cafe = panels[0]["series"][0]["key"]
    behind = _call(
        world, "POST", "/reports/behind", key="read",
        json={"definition": ALL, "currency": "EUR", "series": cafe},
    ).json()
    assert [one["amount_minor"] for one in behind["entries"]] == [-750, -1_250]


def test_an_update_needs_the_revision_it_was_read_at_and_is_one_undo(world):
    made = _call(world, "POST", "/reports/saved", json={"name": "Mine", "definition": ALL}).json()
    at = f"/reports/saved/{made['report']['id']}"
    done = _call(world, "PATCH", at, json={"revision": 1, "name": "Ours"}).json()
    assert (done["report"]["name"], done["report"]["revision"]) == ("Ours", 2)
    late = _call(world, "PATCH", at, json={"revision": 1, "name": "Theirs"})
    assert late.status_code == 409
    assert _call(world, "GET", at, key="read").json()["name"] == "Ours"

    with Session(world["client"].app_module.db_engine) as own:
        batch = own.execute(select(Batch).where(Batch.id == done["batch_id"])).scalar_one()
        assert batch.agent_key_id is not None
        assert batch.actor_id == world["user_id"]
    undone = world["client"].post(
        f"/api/households/{world['house']['id']}/batches/{done['batch_id']}/undo",
        json={}, headers=HEADERS,
    )
    assert undone.status_code == 200, undone.text
    assert _screen(world, "GET", "/saved").json()[0]["name"] == "Mine"


def test_a_read_key_writes_nothing_and_no_key_deletes(world):
    refused = _call(world, "POST", "/reports/saved", key="read", json={"name": "No", "definition": ALL})
    assert refused.status_code == 403
    assert _screen(world, "GET", "/saved").json() == []
    made = _call(world, "POST", "/reports/saved", json={"name": "Yes", "definition": ALL}).json()
    assert _call(world, "DELETE", f"/reports/saved/{made['report']['id']}").status_code == 405
    assert len(_screen(world, "GET", "/saved").json()) == 1


def test_an_agent_corrects_itself_from_the_answer(world):
    wrong = {**ALL, "by": "shop", "view": "pie"}
    refused = _call(world, "POST", "/reports/saved", json={"name": "x", "definition": wrong})
    assert refused.status_code == 422
    (problem,) = refused.json()["problems"]
    assert problem["path"] == "by"
    fixed = {**ALL, "by": problem["allowed"][1]}
    assert _call(world, "POST", "/reports/saved", json={"name": "x", "definition": fixed}).status_code == 201

    checked = _call(world, "POST", "/reports/validate", key="read", json={"text": '{"measure": "x"}'})
    assert checked.json()["valid"] is False
    shapes = _call(world, "GET", "/reports/catalogue", key="read").json()["shapes"]
    assert {"measure": "flow", "by": "month", "split": None, "views": ["bars", "number", "table"]} in shapes
    schema = _call(world, "GET", "/reports/schema", key="read").json()["definition"]
    assert schema["title"] == "Report definition"


def test_another_households_report_is_not_there_for_a_key(world):
    made = _screen(world, "POST", "/saved", where="away", json={"name": "Away", "definition": ALL}).json()
    at = f"/reports/saved/{made['id']}"
    assert _call(world, "GET", at).status_code == 404
    assert _call(world, "PATCH", at, json={"revision": 1, "name": "Mine"}).status_code == 404
    assert _call(world, "GET", "/reports/saved").json() == {"reports": []}
    assert _screen(world, "GET", "/saved", where="away").json()[0]["name"] == "Away"


def test_recurring_payments_and_health_are_the_screens_own(world):
    for month in range(1, 7):
        world["client"].post(
            f"/api/households/{world['house']['id']}/transactions",
            json={
                "account_id": world["accounts"]["santander"], "date": f"2026-{month:02d}-01",
                "amount": -115_000, "payee_name": "Landlord", "uncategorised": True,
            },
            headers=HEADERS,
        )
    found = _call(world, "GET", "/reports/recurring", key="read").json()
    assert found == _screen(world, "GET", "/recurring").json()
    assert [(one["payee_name"], one["year_minor"]) for one in found["streams"]] == [("Landlord", -1_380_000)]
    health = _call(world, "GET", "/reports/health", key="read").json()
    assert health == _screen(world, "GET", "/health").json()
    assert {one["account_name"] for one in health["accounts"]} == {"Santander", "Revolut", "Monzo"}
