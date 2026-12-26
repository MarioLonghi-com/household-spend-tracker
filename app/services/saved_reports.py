"""The reports a household saved, and its dashboard (#511).

`report_definitions.py` says what a definition may be; this module keeps them.
Writes happen inside the caller's batch, through loaded objects, like every
other audited table, so saving, renaming and deleting a report are each one
entry in History and one click to undo.

**The dashboard is the one row with `pinned_as_home`.** A household without
one sees `report_definitions.DEFAULT_DASHBOARD`, and "Reset to default" is
deleting the row. A tile names its report -- `builtin:<key>` or
`saved:<id>` -- rather than holding a copy, so a report edited in the builder
is the same report on the dashboard.

**A save says which revision it was made from.** Two people arranging one
dashboard would otherwise each undo the other without knowing; the second to
save is refused (409) and loses nothing on screen.
"""

from __future__ import annotations

from sqlalchemy import func, select
from sqlalchemy.orm import Session

from ..errors import Conflict, NotFound, ValidationError
from ..models import ReportDefinition
from . import report_definitions as definitions

#: What History calls the dashboard's row. The screen words its own heading.
DASHBOARD_NAME = "Dashboard"

#: More saved reports than anybody arranges, and a bound on what an agent
#: that retries a create can leave behind.
MAX_SAVED = 200


def listed(session: Session, household_id: str) -> list[ReportDefinition]:
    """The household's saved reports, by name. The dashboard is not one."""
    return list(
        session.execute(
            select(ReportDefinition)
            .where(
                ReportDefinition.household_id == household_id,
                ReportDefinition.pinned_as_home.is_(False),
            )
            .order_by(func.lower(ReportDefinition.name), ReportDefinition.id)
        ).scalars()
    )


def get(session: Session, household_id: str, report_id: str) -> ReportDefinition:
    row = session.execute(
        select(ReportDefinition).where(
            ReportDefinition.id == report_id,
            ReportDefinition.household_id == household_id,
            ReportDefinition.pinned_as_home.is_(False),
        )
    ).scalar_one_or_none()
    if row is None:
        # The same answer whether the id is another household's or nobody's.
        raise NotFound("no such report", code="report.not_found")
    return row


def dashboard(session: Session, household_id: str) -> ReportDefinition | None:
    """The household's own arrangement, or None for the default."""
    return session.execute(
        select(ReportDefinition).where(
            ReportDefinition.household_id == household_id,
            ReportDefinition.pinned_as_home.is_(True),
        )
    ).scalar_one_or_none()


def definition_of(row: ReportDefinition) -> dict:
    """What a stored row asks, upgraded to this release and checked again."""
    return definitions.validate(row.definition)


def resolve(session: Session, household_id: str, reference: str) -> dict:
    """The definition a tile's reference means."""
    source, _, key = reference.partition(":")
    if source == "builtin" and key in definitions.BUILT_IN:
        return definitions.BUILT_IN[key]
    if source == "saved":
        return definition_of(get(session, household_id, key))
    raise NotFound("no such report", code="report.not_found")


def _name(name: str) -> str:
    name = " ".join((name or "").split())
    if not name:
        raise ValidationError("a report needs a name", code="report.needs_name")
    return name[: definitions.NAME_LENGTH]


def _refuse_taken(session: Session, household_id: str, name: str, *, except_id: str | None = None) -> None:
    if any(
        one.name.lower() == name.lower() and one.id != except_id
        for one in listed(session, household_id)
    ):
        raise Conflict(
            f"there is already a report called {name}",
            code="report.name_taken",
            params={"name": name},
        )


def _report_only(definition: object) -> dict:
    clean = definitions.validate(definition)
    if clean["kind"] != "report":
        raise definitions.invalid([definitions.Problem("kind", "not_one_of", ("report",))])
    return clean


def _refuse_stale(row: ReportDefinition | None, revision: int) -> None:
    now = row.revision if row is not None else 0
    if now != revision:
        raise Conflict(
            "somebody else has saved this since you opened it",
            code="report.changed_elsewhere",
        )


def create(
    session: Session, household_id: str, *, actor_id: str, name: str, definition: object
) -> ReportDefinition:
    clean = _report_only(definition)
    name = _name(name)
    _refuse_taken(session, household_id, name)
    if len(listed(session, household_id)) >= MAX_SAVED:
        raise Conflict(
            f"a household keeps at most {MAX_SAVED} reports",
            code="report.too_many",
            params={"limit": MAX_SAVED},
        )
    row = ReportDefinition(
        household_id=household_id,
        created_by_id=actor_id,
        name=name,
        schema_version=definitions.SCHEMA_VERSION,
        definition=clean,
        revision=1,
        pinned_as_home=False,
    )
    session.add(row)
    session.flush()
    return row


def update(
    session: Session,
    row: ReportDefinition,
    *,
    revision: int,
    name: str | None = None,
    definition: object = None,
) -> ReportDefinition:
    """Save over a report. Saving what it already says changes nothing."""
    clean = _report_only(definition) if definition is not None else row.definition
    name = _name(name) if name is not None else row.name
    if (clean, name) == (row.definition, row.name):
        return row
    _refuse_stale(row, revision)
    _refuse_taken(session, row.household_id, name, except_id=row.id)
    row.name = name
    row.definition = clean
    row.schema_version = definitions.SCHEMA_VERSION
    row.revision += 1
    session.flush()
    return row


def remove(session: Session, row: ReportDefinition) -> None:
    """Delete a report, and its tile with it, so one undo brings both back."""
    home = dashboard(session, row.household_id)
    if home is not None:
        reference = f"saved:{row.id}"
        document = definition_of(home)
        kept = [tile for tile in document["tiles"] if tile["report"] != reference]
        if len(kept) != len(document["tiles"]):
            home.definition = {**document, "tiles": kept}
            home.schema_version = definitions.SCHEMA_VERSION
            home.revision += 1
    session.delete(row)
    session.flush()


def save_dashboard(
    session: Session, household_id: str, *, actor_id: str, revision: int, tiles: list[dict]
) -> ReportDefinition:
    """Keep an arrangement. ``revision`` 0 is "I was looking at the default"."""
    row = dashboard(session, household_id)
    _refuse_stale(row, revision)
    clean = definitions.validate(
        {"schema_version": definitions.SCHEMA_VERSION, "kind": "dashboard", "tiles": tiles}
    )
    known = {f"saved:{one.id}" for one in listed(session, household_id)}
    known |= {f"builtin:{key}" for key in definitions.BUILT_IN}
    unknown = [
        definitions.Problem(f"tiles[{n}].report", "not_a_report")
        for n, tile in enumerate(clean["tiles"])
        if tile["report"] not in known
    ]
    if unknown:
        raise definitions.invalid(unknown)
    if row is None:
        row = ReportDefinition(
            household_id=household_id,
            created_by_id=actor_id,
            name=DASHBOARD_NAME,
            schema_version=definitions.SCHEMA_VERSION,
            definition=clean,
            revision=1,
            pinned_as_home=True,
        )
        session.add(row)
    elif row.definition != clean:
        row.definition = clean
        row.schema_version = definitions.SCHEMA_VERSION
        row.revision += 1
    session.flush()
    return row


def reset_dashboard(session: Session, household_id: str) -> None:
    row = dashboard(session, household_id)
    if row is not None:
        session.delete(row)
        session.flush()


def tiles_of(session: Session, household_id: str) -> tuple[list[dict], int]:
    """The dashboard as it is now: its tiles, and the revision to save from."""
    row = dashboard(session, household_id)
    if row is None:
        return definitions.DEFAULT_DASHBOARD["tiles"], 0
    return definition_of(row)["tiles"], row.revision
