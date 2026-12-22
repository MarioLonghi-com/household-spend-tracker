"""Links, codes and counters that outlived what they rested on.

Found by a review of the sign-in and agent code, each one reproduced over HTTP
before it was fixed.
"""

from __future__ import annotations

import sqlite3
import threading
from concurrent.futures import ThreadPoolExecutor
from datetime import timedelta

import pytest
from sqlalchemy import func, select
from sqlalchemy.orm import Session

from app.audit.batch import batch
from app.models import AccountReset, AgentRequest, BatchKind, Invitation, RecoveryCode, Role, User, utcnow
from app.services import invitations, users
from tests.conftest import HEADERS, PASSWORD, _setup_owner
from tests.test_agent_requests import _get, _lines, keyed  # noqa: F401
from tests.test_owner_resets import _as, _db, _issue, world  # noqa: F401


def _owner_link(user_id: str) -> str:
    with _db().session_scope() as session:
        sender = session.get(User, user_id)
        with batch(session, kind=BatchKind.admin, actor_id=user_id):
            _, token = invitations.create(session, invited_by=sender, role=Role.owner)
    return token


def _begin(client, token: str) -> int:
    client.cookies.clear()
    return client.post(
        "/api/invite/begin",
        json={"token": token, "email": "back@example.com", "display_name": "Back",
              "password": "a long enough passphrase 9"},
        headers=HEADERS,
    ).status_code


# --------------------------------------------------------------------------- #
# Owners
# --------------------------------------------------------------------------- #


@pytest.mark.parametrize(
    ("path", "body"), [("role", {"role": "member"}), ("disabled", {"disabled": True})]
)
def test_the_links_an_owner_sent_end_when_they_stop_being_one(client, world, path, body):  # noqa: F811
    ids = world["ids"]
    alexs, janes = _owner_link(ids["alex"]), _owner_link(ids["jane"])
    sams = _issue(client, world, by="alex", whom="sam").json()["link"].rsplit("/", 1)[1]
    robins = _issue(client, world, by="jane", whom="robin").json()["link"].rsplit("/", 1)[1]

    done = _as(client, world, "jane").post(
        f"/api/admin/users/{ids['alex']}/{path}", json=body, headers=HEADERS
    )
    assert done.status_code == 200, done.text

    assert _begin(client, alexs) == 404
    assert _begin(client, janes) == 200
    assert client.get(f"/api/reset/{sams}").status_code == 404
    assert client.get(f"/api/reset/{robins}").status_code == 200
    with _db().session_scope() as session:
        withdrawn = {
            one.invited_by_id: one.revoked_at is not None
            for one in session.execute(select(Invitation)).scalars()
        }
        assert withdrawn == {ids["alex"]: True, ids["jane"]: False}
        assert [one.user_id for one in session.execute(select(AccountReset)).scalars()] == [ids["robin"]]


def test_a_link_whose_sender_is_no_longer_an_owner_is_refused_even_unwithdrawn(client, world):  # noqa: F811
    """The second line: a row the demotion never saw, such as one restored."""
    ids = world["ids"]
    alexs, janes = _owner_link(ids["alex"]), _owner_link(ids["jane"])
    with _db().session_scope() as session, batch(session, kind=BatchKind.admin, actor_id=ids["jane"]):
        session.get(User, ids["alex"]).role = Role.member
        session.flush()
    assert _begin(client, alexs) == 404
    assert _begin(client, janes) == 200


def test_the_last_owner_who_can_sign_in_cannot_step_down(client, world):  # noqa: F811
    ids = world["ids"]
    jane = _as(client, world, "jane")
    assert jane.post(
        f"/api/admin/users/{ids['alex']}/disabled", json={"disabled": True}, headers=HEADERS
    ).status_code == 200
    refused = jane.post(
        f"/api/admin/users/{ids['jane']}/role", json={"role": "member"}, headers=HEADERS
    )
    assert (refused.status_code, refused.json()["code"]) == (409, "user.no_owner_left")
    with _db().session_scope() as session:
        assert session.get(User, ids["jane"]).role is Role.owner


@pytest.mark.parametrize("act", ["demote", "disable"])
def test_two_owners_removing_each_other_leave_one(client, world, act):  # noqa: F811
    """Each request read both owners as active before either wrote."""
    from app.errors import Conflict

    ids = world["ids"]

    def remove(session, by: User, whom: User):
        with batch(session, kind=BatchKind.admin, actor_id=by.id):
            if act == "demote":
                users.set_role(session, user=whom, role=Role.member, by=by)
            else:
                users.set_disabled(session, user=whom, disabled=True, by=by)

    make = _db().SessionLocal
    with make() as first, make() as second:
        pairs = [(one.get(User, ids["jane"]), one.get(User, ids["alex"])) for one in (first, second)]
        first.commit()
        second.commit()
        remove(first, *pairs[0])
        first.commit()
        with pytest.raises(Conflict) as refused:
            remove(second, pairs[1][1], pairs[1][0])
        second.rollback()
    assert refused.value.code == "user.no_owner_left"
    with _db().session_scope() as session:
        jane, alex = session.get(User, ids["jane"]), session.get(User, ids["alex"])
        assert (jane.role, jane.disabled_at) == (Role.owner, None)
        assert (alex.role is Role.member) if act == "demote" else (alex.disabled_at is not None)


# --------------------------------------------------------------------------- #
# Recovery codes
# --------------------------------------------------------------------------- #


def test_one_recovery_code_is_spent_once_by_two_requests_that_both_matched_it(client):
    from app.auth import service

    held = _setup_owner(client)
    user_id, code = held["user"]["id"], held["recovery_codes"][0]
    make = _db().SessionLocal
    with make() as first, make() as second:
        mine = service.match_recovery_code(first, first.get(User, user_id), code)
        theirs = service.match_recovery_code(second, second.get(User, user_id), code)
        assert mine is not None and theirs is not None, "both matched before either wrote"
        with batch(first, kind=BatchKind.admin, actor_id=user_id):
            won = service.spend_recovery_code(first, mine)
        first.commit()
        with batch(second, kind=BatchKind.admin, actor_id=user_id):
            again = service.spend_recovery_code(second, theirs)
        second.commit()
    assert (won, again) == (True, False)
    with _db().session_scope() as session:
        used = [one.used_at is not None for one in session.execute(select(RecoveryCode)).scalars()]
    assert sorted(used) == [False] * 9 + [True]


def test_two_browsers_with_one_recovery_code_get_one_session(client, monkeypatch):
    from starlette.testclient import TestClient

    from app.auth import service, sessions

    held = _setup_owner(client)
    browsers = [TestClient(client.app_module.app, base_url="https://testserver") for _ in range(2)]
    # Both are held at the match until both have made it. A member has one
    # half-finished sign-in at a time, so the second browser starts only once
    # the first has spent its own.
    gate = threading.Barrier(2, timeout=20)
    match = service.match_recovery_code

    def together(*args):
        found = match(*args)
        gate.wait()
        return found

    monkeypatch.setattr(service, "match_recovery_code", together)
    arrived = threading.Event()
    claim = sessions.claim_pending

    def claimed(*args, **kwargs):
        answer = claim(*args, **kwargs)
        arrived.set()
        return answer

    monkeypatch.setattr(sessions, "claim_pending", claimed)

    def sign_in(one):
        step = one.post(
            "/api/session", json={"email": held["user"]["email"], "password": PASSWORD}, headers=HEADERS
        )
        assert step.json()["needs_code"], step.text
        return one.post(
            "/api/session/recovery", json={"code": held["recovery_codes"][0]}, headers=HEADERS
        ).status_code

    with ThreadPoolExecutor(2) as pool:
        first = pool.submit(sign_in, browsers[0])
        assert arrived.wait(20)
        second = pool.submit(sign_in, browsers[1])
        assert sorted([first.result(30), second.result(30)]) == [200, 401]


# --------------------------------------------------------------------------- #
# What is written down
# --------------------------------------------------------------------------- #


def test_a_busy_ledger_logs_the_path_and_never_a_links_token(client, world, monkeypatch):  # noqa: F811
    from app import logging_setup

    link = _issue(client, world, by="jane", whom="sam", authenticator=False).json()["link"]
    token = link.rsplit("/", 1)[1]
    holder = sqlite3.connect(_db().engine.url.database, isolation_level=None)
    holder.execute("BEGIN IMMEDIATE")
    try:
        refused = client.post(
            f"/api/reset/{token}", json={"password": "another fine passphrase 7"}, headers=HEADERS
        )
    finally:
        holder.execute("ROLLBACK")
        holder.close()
    assert refused.status_code == 409, refused.text
    # The app's own line: this suite's HTTP client logs the URLs it asks for.
    [written] = [
        line for line in (logging_setup.log_dir() / "app.log").read_text().splitlines()
        if "ledger busy" in line
    ]
    assert "ledger busy: POST /api/reset/<token> was refused" in written
    assert token not in written
    assert client.get(f"/api/reset/{token}").status_code == 200, "the link was still live"


def test_refusals_by_the_limiter_are_logged_once_a_minute_for_each_key(client, keyed, monkeypatch):  # noqa: F811
    from app.services import agent_requests as service

    monkeypatch.setattr(service, "PER_HOUR", 1)
    assert _get(client, keyed["token"]).status_code == 200
    key_id = _lines(client)[0].agent_key_id
    for _ in range(20):
        assert _get(client, keyed["token"]).status_code == 429
    engine = client.app_module.db_engine
    # No key at all stands in for a second one: its refusals are its own.
    service.record(engine, agent_key_id=None, method="GET", route="/x", status=200)

    def refusals() -> int:
        with Session(engine) as own:
            return own.execute(
                select(func.count()).select_from(AgentRequest).where(
                    AgentRequest.agent_key_id == key_id, AgentRequest.status == 429
                )
            ).scalar_one()

    assert refusals() == 1
    with Session(engine) as own:
        [old] = own.execute(select(AgentRequest).where(AgentRequest.status == 429)).scalars()
        old.at = utcnow() - timedelta(minutes=2)
        own.commit()
    assert _get(client, keyed["token"]).status_code == 429
    assert refusals() == 2, "a minute later the loop is still going, and that is worth a line"


def test_a_request_without_a_key_never_looks_one_up(client, keyed, monkeypatch):  # noqa: F811
    from app.auth import cookies

    asked: list[str] = []
    match = f"/api/agent/v1/households/{keyed['household']['id']}/transactions/match"
    real = client.app_module._key_behind
    monkeypatch.setattr(
        client.app_module, "_key_behind", lambda request: asked.append(request.url.path) or real(request)
    )
    assert client.get("/api/health").status_code == 200
    assert asked == []
    # A browser-shaped write, which the cross-origin check refuses.
    client.cookies.set(cookies.session_name("testserver"), "whatever")
    refused = client.post(
        match,
        json={"queries": [{"amount_minor": 1, "date": "2026-01-01"}]},
        headers={"authorization": f"Bearer {keyed['token']}", "origin": "https://elsewhere.example"},
    )
    assert refused.status_code == 403, refused.text
    assert asked == [match]


# --------------------------------------------------------------------------- #
# Numbers and dates at the edge
# --------------------------------------------------------------------------- #


def test_a_number_sqlite_cannot_hold_is_a_422(client, keyed):  # noqa: F811
    house = keyed["household"]["id"]
    headers = {"authorization": f"Bearer {keyed['token']}"}
    base = f"/api/agent/v1/households/{house}"
    for path in ("register?offset=", "transactions?since_seq="):
        assert client.get(f"{base}/{path}{2**63}", headers=headers).status_code == 422, path
        assert client.get(f"{base}/{path}{2**63 - 1}", headers=headers).status_code == 200, path


@pytest.mark.parametrize(
    ("day", "since", "until"),
    [("0001-01-02", "0001-01-01", "0001-01-05"), ("9999-12-30", "9999-12-27", "9999-12-31")],
)
def test_a_match_window_stops_where_the_calendar_does(client, keyed, day, since, until):  # noqa: F811
    answer = client.post(
        f"/api/agent/v1/households/{keyed['household']['id']}/transactions/match",
        json={"queries": [{"amount_minor": 100, "date": day, "window_days": 3}]},
        headers={"authorization": f"Bearer {keyed['token']}"},
    )
    assert answer.status_code == 200, answer.text
    [result] = answer.json()["results"]
    assert (result["since"], result["until"]) == (since, until)
