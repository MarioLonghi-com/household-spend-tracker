"""Going back one step from the browser (#173), against the simulated installation.

An apply A -> B succeeds, the ledger gains rows at B, and a `go_back`
request takes it back: the update's backup restored with A's image, A's
container made again with the reach B's has (C9), the pin at A. Each test asserts what it did to the ledger and the containers.
"""

from __future__ import annotations

import copy
import os

import pytest

from tests.updater_world import APP, UPD, A, B, World, digest, platform_digest, ref
from updater import engine as eng
from updater import journal, pin, volume
from updater.apply import previous_name


class Killed(BaseException):
    """The updater died after this journal write."""


@pytest.fixture
def world(tmp_path):
    with World(tmp_path) as w:
        yield w


def updated(w: World, service=None) -> tuple[object, dict]:
    """A -> B, succeeded, then three rows written at B."""
    service = service or w.service()
    service.startup()
    report = w.prepared(service)
    req = w.apply_request(report)
    w.write_request(req)
    service.tick()
    record = w.history(req["id"])
    assert record["state"] == "succeeded", record
    w.ledger.rows += 3
    return service, req


def go_back(w: World, service, uid: str, **over) -> tuple[dict, dict | None]:
    req = {**w.go_back_request(uid), **over}
    w.write_request(req)
    service.tick()
    return req, w.history(req["id"])


def the_app(w: World) -> dict:
    found = w.by_name(w.app_name)
    assert found is not None
    return found


def creates(w: World, name: str) -> list:
    return [c for c in w.fake.calls if c.bare == "/containers/create" and c.query.get("name") == name]


def test_going_back_restores_the_backup_with_a_and_makes_a_again_as_the_running_app_is(world):
    service, upd = updated(world)
    b_app = the_app(world)
    rows_before_update = world.ledger.backup_rows[next(iter(world.ledger.backups))]
    assert world.ledger.rows == rows_before_update + 3
    req, record = go_back(world, service, upd["id"])

    assert record["state"] == "succeeded" and record["sentence"] == f"Went back to {A}.", record
    assert (record["from_version"], record["to_version"], record["update_id"]) == (B, A, upd["id"])
    # The ledger: the update's backup, A's stamp; the three rows written at B are gone,
    # and the ledger they were in is kept aside.
    assert world.ledger.stamp == A and world.ledger.rows == rows_before_update
    assert world.ledger.aside == [B]
    # The app: A under the app's name, a new container set up as B's was; B's container gone, and no -previous left over.
    now = world.fake.inspect_of(the_app(world))
    assert now["Config"]["Image"] == ref(APP, A) and now["State"]["Running"]
    assert now["Id"] not in (world.app_id, b_app["Id"])
    assert b_app["Id"] not in world.fake.containers and world.app_id not in world.fake.containers
    assert world.by_name(previous_name(world.app_name)) is None
    assert len(creates(world, previous_name(world.app_name))) == 1
    assert world.running_apps() == [the_app(world)]
    # Its own restart policy, not the parked `no`.
    assert now["HostConfig"]["RestartPolicy"]["Name"] == "unless-stopped"
    # The pin names A again; the updater's line stays this updater's.
    pinned = pin.read(world.project_dir)
    assert pinned[pin.APP_KEY] == f"{APP}:{A}@{digest(APP, A)}"
    assert pinned[pin.UPDATER_KEY] == f"{UPD}:{A}@{digest(UPD, A)}"
    # The journal: every step, in order; the recovery code opens nothing now.
    j = world.journal(req["id"])
    assert j.kind == "go_back" and j.recovery_hash is None
    assert [s["step"] for s in j.started] == ["0", "G1", "G2", "G3", "R1", "R2", "R3", "R4", "G4"]
    # Nothing of the update's own was changed, and B's image is kept.
    assert world.history(upd["id"])["state"] == "succeeded"
    assert ref(APP, B) in world.fake.images
    world.no_running_app_at_a_mismatched_stamp()


def test_a_parked_container_compose_removed_does_not_matter(world):
    """C9: a later `compose up` may remove `-previous`. Going back does not need it."""
    service, upd = updated(world)
    parked = world.by_name(previous_name(world.app_name))
    del world.fake.containers[parked["Id"]]
    _, record = go_back(world, service, upd["id"])
    assert record["state"] == "succeeded", record
    assert world.version_of(the_app(world)) == A and world.ledger.stamp == A


def test_a_previous_image_recorded_by_its_platform_digest_is_verified_by_the_index_one(world):
    """Podman lists the platform manifest's digest beside the index digest a
    release attests (#287). The update recorded the one the app ran by; going
    back verifies, runs and pins by a digest that verifies."""
    service, upd = updated(world)
    platform = f"{APP}@{platform_digest(APP, A)}"
    world.fake.images[ref(APP, A)]["RepoDigests"] = [platform, ref(APP, A)]
    world.fake.images[platform] = world.fake.images[ref(APP, A)]
    path = world.volume.journal(upd["id"])
    doc = volume.read_own_json(path)
    doc["context"]["old_ref"] = platform
    volume.write_json(path, doc)
    _, record = go_back(world, service, upd["id"])
    assert record["state"] == "succeeded", record
    assert world.fake.inspect_of(the_app(world))["Config"]["Image"] == ref(APP, A)
    assert pin.read(world.project_dir)[pin.APP_KEY] == f"{APP}:{A}@{digest(APP, A)}"


def test_going_back_twice_is_refused_one_step_only(world):
    service, upd = updated(world)
    _, record = go_back(world, service, upd["id"])
    assert record["state"] == "succeeded"
    stamp_rows = (world.ledger.stamp, world.ledger.rows)
    _, again = go_back(world, service, upd["id"], from_version=A, to_version="0.6.0")
    assert again["state"] == "refused" and again["code"] in ("from_mismatch", "not_last", "cannot_go_back"), again
    assert (world.ledger.stamp, world.ledger.rows) == stamp_rows


@pytest.mark.parametrize(
    "change,code",
    [
        (dict(protocol=1), "protocol"),
        (dict(to_version="0.9.9"), "not_older"),
        (dict(update_id="6d1b8bb0-4f6c-4a1e-9c33-2f8d7c6b5a41"), "not_last"),
        (dict(from_version=A), "from_mismatch"),
        (dict(to_version="0.6.0"), "not_last"),
        (dict(recovery_hash="scrypt$nope"), "recovery_hash"),
    ],
)
def test_a_go_back_that_is_not_one_step_back_from_the_last_update_is_refused(world, change, code):
    service, upd = updated(world)
    calls = len(world.fake.calls)
    _, record = go_back(world, service, upd["id"], **change)
    assert record["state"] == "refused" and record["code"] == code, record
    # Nothing but detection's reads on a refusal (5.4).
    assert [c for c in world.fake.calls[calls:] if c.method != "GET"] == []
    assert world.version_of(the_app(world)) == B and world.ledger.stamp == B


def test_after_a_rollback_there_is_nothing_to_go_back_from(world):
    world.drill = "migration-fails"
    service = world.service()
    service.startup()
    report = world.prepared(service)
    req = world.apply_request(report)
    world.write_request(req)
    service.tick()
    assert world.history(req["id"])["state"] == "rolled_back"
    _, record = go_back(world, service, req["id"], from_version=A, to_version="0.6.0")
    assert record["state"] == "refused" and record["code"] in ("cannot_go_back", "not_last"), record


def test_without_the_saved_configuration_going_back_is_refused(world):
    service, upd = updated(world)
    os.unlink(world.volume.root / "history" / f"{upd['id']}.previous.json")
    _, record = go_back(world, service, upd["id"])
    assert record["state"] == "refused" and record["code"] == "cannot_go_back"
    assert "configuration" in record["sentence"]
    assert world.version_of(the_app(world)) == B


@pytest.mark.parametrize("what", ["image gone", "image forged", "backup corrupt", "backup gone"])
def test_before_anything_stops_a_missing_or_doubtful_part_is_not_started(world, what):
    service, upd = updated(world)
    stamp = next(iter(world.ledger.backups))
    if what == "image gone":
        del world.fake.images[ref(APP, A)]
    elif what == "image forged":
        world.forged.add((APP, A))
    elif what == "backup corrupt":
        world.corrupt_backups.add(stamp)
    else:
        del world.ledger.backups[stamp]
    b_app = the_app(world)
    _, record = go_back(world, service, upd["id"])
    assert record["state"] == "not_started" and record["failed_step"] == "G1", record
    # B serves on, never stopped, its ledger as it was.
    assert the_app(world)["Id"] == b_app["Id"] and the_app(world)["State"] == "running"
    stops = [c for c in world.fake.calls if c.bare == f"/containers/{b_app['Id']}/stop"]
    assert stops == [] and world.ledger.stamp == B and world.ledger.aside == []


def test_a_previous_running_by_hand_is_not_stopped_and_nothing_changes(world):
    service, upd = updated(world)
    parked = world.by_name(previous_name(world.app_name))
    world.fake.set_state(world.fake.containers[parked["Id"]], "running")
    b_app = the_app(world)
    _, record = go_back(world, service, upd["id"])
    assert record["state"] == "not_started" and record["failed_step"] == "G2", record
    assert "will not stop it" in record["sentence"]
    assert the_app(world)["Id"] == b_app["Id"] and the_app(world)["State"] == "running"
    assert world.ledger.stamp == B


def test_a_stop_refused_as_state_improper_is_asked_once_more_at_g3(world):
    """#344's rule holds for going back's stop too."""
    service, upd = updated(world)
    b_id = the_app(world)["Id"]
    world.fake.improper_stops[b_id] = 1
    _, record = go_back(world, service, upd["id"])
    assert record["state"] == "succeeded", record
    stops = [c for c in world.fake.calls if c.bare == f"/containers/{b_id}/stop"]
    assert len(stops) == 2 and world.version_of(the_app(world)) == A


def test_a_restore_that_keeps_failing_needs_recovery_and_keeps_the_code(world):
    service, upd = updated(world)
    world.restore_fails = 3
    req, record = go_back(world, service, upd["id"])
    assert record["state"] == "needs_recovery", record
    assert record["sentence"].startswith(f"Going back to {A} failed:")
    j = world.journal(req["id"])
    assert j.recovery_hash is not None and j.rollback_attempts == journal.MAX_ROLLBACK_ATTEMPTS
    # Nothing serves the ledger: the recovery page runs instead, from A's image.
    assert world.running_apps() == []
    pages = [
        c for c in world.fake.containers.values() if c["Labels"].get(eng.ROLE_LABEL) == "placard"
    ]
    assert len(pages) == 1 and pages[0]["State"] == "running"
    assert volume.read_own_json(world.volume.recovery_mode)["id"] == req["id"]


def test_a_restore_that_fails_once_is_retried_and_goes_back(world):
    service, upd = updated(world)
    world.restore_fails = 1
    _, record = go_back(world, service, upd["id"])
    assert record["state"] == "succeeded", record
    assert world.ledger.stamp == A and world.version_of(the_app(world)) == A


def _writes(w: World, update_id: str, service) -> int:
    real = journal.save
    seen: list[str] = []
    journal.save = lambda vol, j: (real(vol, j), seen.append(j.step))  # type: ignore[assignment]
    try:
        go_back(w, service, update_id)
    finally:
        journal.save = real  # type: ignore[assignment]
    return len(seen)


def test_killed_after_every_journal_write_it_ends_not_started_or_gone_back(tmp_path, monkeypatch):
    """5.6 for a go-back: before R1 nothing is lost, so B is put back and it is
    *not started*; from R1 on it carries on, and ends at A."""
    with World(tmp_path / "count") as w:
        service, upd = updated(w)
        total = _writes(w, upd["id"], service)
    assert total >= 10
    seen = set()
    for n in range(1, total + 1):
        with World(tmp_path / f"run-{n}") as w:
            service, upd = updated(w)
            req = w.go_back_request(upd["id"])
            w.write_request(req)
            writes: list[str] = []
            real = journal.save

            def save(vol, j, writes=writes, real=real, n=n):
                real(vol, j)
                if j.kind == "go_back":
                    writes.append(j.step)
                    if len(writes) == n:
                        raise Killed(j.step)

            monkeypatch.setattr(journal, "save", save)
            with pytest.raises(Killed) as killed:
                service.tick()
            monkeypatch.undo()
            step = str(killed.value)
            seen.add(step)
            again = w.service()
            again.startup()
            record = w.history(req["id"])
            assert record is not None, (n, step)
            if step in ("0", "G1", "G2", "G3"):
                assert record["state"] == "not_started", (n, step, record)
                assert w.ledger.stamp == B and w.version_of(the_app(w)) == B
            else:
                assert record["state"] == "succeeded", (n, step, record)
                assert w.ledger.stamp == A and w.version_of(the_app(w)) == A
            assert len(w.running_apps()) == 1, (n, step)
            w.no_running_app_at_a_mismatched_stamp()
            assert w.journal(req["id"]).recovery_hash is None
    assert {"0", "G1", "G2", "G3", "R1", "R2", "R3", "R4", "G4"} <= seen, sorted(seen)


# --------------------------------------------------------------------------- #
# A container is remade with the reach the running one has
# --------------------------------------------------------------------------- #

REACH_HOST = (
    "Binds",
    "NetworkMode",
    "PortBindings",
    "SecurityOpt",
    "CapDrop",
    "ReadonlyRootfs",
    "Tmpfs",
    "Memory",
)
REACH_CONFIG = ("User", "Entrypoint", "Cmd", "WorkingDir")


def reach(w: World) -> dict:
    seen = w.fake.inspect_of(the_app(w))
    return copy.deepcopy(
        {
            **{k: seen["HostConfig"].get(k) for k in REACH_HOST},
            **{k: seen["Config"].get(k) for k in REACH_CONFIG},
            "env": sorted(e for e in seen["Config"]["Env"] if not e.startswith("HOSTNAME=")),
            "networks": sorted(seen["NetworkSettings"]["Networks"]),
        }
    )


def edit_saved(w: World, update_id: str, change) -> None:
    path = w.volume.root / "history" / f"{update_id}.previous.json"
    doc = volume.read_own_json(path)
    change(doc)
    volume.write_json(path, doc)


SAVED_EDITS = {
    "binds": lambda d: d["HostConfig"].update(Binds=["spend-tracker_other:/other:rw", "/srv/data:/data:rw"]),
    "mounts": lambda d: d["Mounts"].append(
        {"Type": "bind", "Source": "/srv/data", "Destination": "/data", "RW": True}
    ),
    "network": lambda d: (
        d["HostConfig"].update(NetworkMode="elsewhere_default"),
        d["NetworkSettings"].update(Networks={"elsewhere_default": {"Aliases": ["app"]}}),
    ),
    "ports": lambda d: d["HostConfig"].update(
        PortBindings={"8848/tcp": [{"HostIp": "0.0.0.0", "HostPort": "9999"}]}
    ),
    "security options": lambda d: d["HostConfig"].update(SecurityOpt=["seccomp={}"]),
    "capabilities": lambda d: d["HostConfig"].update(CapDrop=[], CapAdd=["CHOWN"]),
    "namespaces": lambda d: d["HostConfig"].update(PidMode="host", IpcMode="host"),
    "user": lambda d: d["Config"].update(User="0:0"),
    "command": lambda d: d["Config"].update(Entrypoint=["sleep"], Cmd=["1"]),
    "environment": lambda d: d["Config"].update(Env=["SPENDTRACKER_PUBLIC_URL=http://elsewhere.example"]),
    "read-only root": lambda d: d["HostConfig"].update(ReadonlyRootfs=False),
}


@pytest.mark.parametrize("what", sorted(SAVED_EDITS))
def test_the_saved_file_does_not_decide_what_the_remade_container_reaches_or_runs(world, what):
    service, upd = updated(world)
    was = reach(world)
    edit_saved(world, upd["id"], SAVED_EDITS[what])
    _, record = go_back(world, service, upd["id"])
    assert record["state"] == "succeeded", record
    assert world.version_of(the_app(world)) == A
    assert reach(world) == was


def _external_network(seen: dict) -> None:
    seen["NetworkSettings"]["Networks"]["proxy"] = {"Aliases": ["ledger"], "IPAMConfig": None}


def _port(host_ip: str, port: str):
    def change(seen: dict) -> None:
        seen["HostConfig"]["PortBindings"] = {"8848/tcp": [{"HostIp": host_ip, "HostPort": port}]}

    return change


OWNER_SETUPS = {
    "as shipped": (dict(layout="loopback"), None),
    "another port on this machine": (dict(layout="loopback"), _port("127.0.0.1", "9001")),
    "published to the network": (dict(layout="loopback"), _port("0.0.0.0", "8080")),
    "a reverse proxy's network": (dict(layout="loopback"), _external_network),
    "the tailnet sidecar": (dict(layout="sidecar"), None),
    "podman": (dict(layout="loopback", multiarch="platform_first", engine="podman", fixture="podman-6-in-container"), None),
    "podman with the sidecar": (dict(layout="sidecar", multiarch="index_first", engine="podman", fixture="podman-6-in-container"), None),
}


@pytest.mark.parametrize("setup", sorted(OWNER_SETUPS))
def test_an_owners_own_setup_goes_back_with_the_same_reach(tmp_path, setup):
    settings, change = OWNER_SETUPS[setup]
    with World(tmp_path, **settings) as w:
        if change is not None:
            change(w.fake.inspect_of(w.by_name(w.app_name)))
        service, upd = updated(w)
        was = reach(w)
        _, record = go_back(w, service, upd["id"])
        assert record["state"] == "succeeded", record
        assert w.version_of(the_app(w)) == A and w.ledger.stamp == A
        assert reach(w) == was
        if setup == "a reverse proxy's network":
            assert was["networks"] == ["proxy", "spend-tracker_default"]


def test_a_setup_changed_since_the_update_is_the_one_gone_back_to(world):
    """The compose file of today, not the one the update saved."""
    service, upd = updated(world)
    seen = world.fake.inspect_of(the_app(world))
    seen["Config"]["Env"] = [
        "SPENDTRACKER_PUBLIC_URL=http://new.example" if e.startswith("SPENDTRACKER_PUBLIC_URL=") else e
        for e in seen["Config"]["Env"]
    ]
    seen["HostConfig"]["Memory"] = 1610612736
    _, record = go_back(world, service, upd["id"])
    assert record["state"] == "succeeded", record
    now = world.fake.inspect_of(the_app(world))
    assert "SPENDTRACKER_PUBLIC_URL=http://new.example" in now["Config"]["Env"]
    assert now["HostConfig"]["Memory"] == 1610612736


def test_an_app_the_updater_will_not_copy_is_not_stopped(world):
    service, upd = updated(world)
    app = the_app(world)
    world.fake.inspect_of(app)["HostConfig"]["SecurityOpt"] = ["seccomp={}"]
    _, record = go_back(world, service, upd["id"])
    assert record["state"] == "not_started" and "will not copy" in record["sentence"], record
    assert the_app(world)["Id"] == app["Id"] and app["State"] == "running"


# --------------------------------------------------------------------------- #
# A journal that names a container that is not the app's
# --------------------------------------------------------------------------- #


def stopped_at(w: World, monkeypatch, step: str) -> tuple[dict, dict]:
    """A go-back whose updater died as it wrote `step`; the update's request and its own."""
    service, upd = updated(w)
    real = journal.start_step

    def start_step(vol, j, name, *a, **kw):
        real(vol, j, name, *a, **kw)
        if j.kind == "go_back" and name == step:
            raise Killed

    monkeypatch.setattr(journal, "start_step", start_step)
    req = w.go_back_request(upd["id"])
    w.write_request(req)
    with pytest.raises(Killed):
        service.tick()
    monkeypatch.setattr(journal, "start_step", real)
    return upd, req


def rename_in_journal(w: World, rid: str, **context) -> None:
    path = w.volume.journal(rid)
    doc = volume.read_own_json(path)
    doc["context"].update(context)
    volume.write_json(path, doc)


@pytest.mark.parametrize("step", ["R1", "R3"])
def test_a_journal_naming_the_updater_as_the_previous_app_is_left_alone(world, monkeypatch, step):
    _, req = stopped_at(world, monkeypatch, step)
    updater = world.fake.containers[world.updater_id]
    name = list(updater["Names"])
    rename_in_journal(world, req["id"], previous_id=world.updater_id)
    before = len(world.fake.calls)
    world.service().startup()
    record = world.history(req["id"])
    assert record["state"] == "left_for_operator" and "not the app's" in record["sentence"], record
    assert updater["Names"] == name and updater["State"] == "running"
    assert [c for c in world.fake.calls[before:] if c.bare == "/containers/create"] == []


def test_the_same_journal_unchanged_still_goes_back(world, monkeypatch):
    """The other half: an interrupted go-back is still carried to its end."""
    _, req = stopped_at(world, monkeypatch, "R3")
    world.service().startup()
    assert world.history(req["id"])["state"] == "succeeded"
    assert world.version_of(the_app(world)) == A
