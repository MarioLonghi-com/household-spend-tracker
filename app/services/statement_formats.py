"""The statement formats a household was taught (#79).

A person holding a statement the app reads wrongly says how to read it, in the
import preview, and that is kept here: a named format with a version for each
time it was taught. Reading a file with one is `statements.taught`'s job, which
knows no database; this module is the half that stores them, finds the ones an
upload should try, and moves them between households as files.

Writes happen inside the caller's batch, through loaded objects, like every
other audited table -- so teaching, renaming and deleting a format are each
one entry in History, and one click to undo.
"""

from __future__ import annotations

import json
from dataclasses import dataclass

from sqlalchemy import func, select
from sqlalchemy.orm import Session, selectinload

from statements.taught import InvalidFormat, Taught

from ..errors import Conflict, NotFound, ValidationError
from ..models import (
    Account,
    Batch,
    BatchKind,
    BatchStatus,
    StatementFormat,
    StatementFormatVersion,
)

#: What a format file says it is, and the version of the *file's* envelope --
#: the format inside carries its own (`statements.taught.VERSION`).
FILE_KEY = "spend_tracker_statement_format"
FILE_VERSION = 1
#: A format is a few hundred bytes. This is a guard against the wrong file.
MAX_FILE_BYTES = 64 * 1024
NAME_LENGTH = 120


def _taught(spec: object) -> Taught:
    try:
        return Taught.from_dict(spec)
    except InvalidFormat as exc:
        raise ValidationError(
            f"this format cannot be used ({exc.reason}"
            + (f", {exc.field})" if exc.field else ")"),
            code="statement_format.invalid",
            params={"reason": exc.reason, "field": exc.field},
        ) from None


def _name(name: str) -> str:
    name = " ".join((name or "").split())
    if not name:
        raise ValidationError("a format needs a name", code="statement_format.needs_name")
    return name[:NAME_LENGTH]


def _refuse_taken(session: Session, household_id: str, name: str, *, except_id: str | None = None) -> None:
    taken = session.execute(
        select(StatementFormat.id).where(
            StatementFormat.household_id == household_id,
            func.lower(StatementFormat.name) == name.lower(),
        )
    ).scalars()
    if any(one != except_id for one in taken):
        raise Conflict(
            f"there is already a format called {name}",
            code="statement_format.name_taken",
            params={"name": name},
        )


def listed(session: Session, household_id: str) -> list[StatementFormat]:
    """The household's formats, by name."""
    return list(
        session.execute(
            select(StatementFormat)
            .where(StatementFormat.household_id == household_id)
            .options(selectinload(StatementFormat.versions))
            .order_by(func.lower(StatementFormat.name), StatementFormat.id)
        ).scalars()
    )


def get(session: Session, household_id: str, format_id: str) -> StatementFormat:
    row = session.execute(
        select(StatementFormat).where(
            StatementFormat.id == format_id, StatementFormat.household_id == household_id
        )
    ).scalar_one_or_none()
    if row is None:
        # The same answer whether the id is another household's or nobody's.
        raise NotFound("no such statement format", code="statement_format.not_found")
    return row


def teach(session: Session, household_id: str, *, name: str, spec: object) -> StatementFormat:
    """Keep a new format, at version 1."""
    taught = _taught(spec)
    name = _name(name)
    _refuse_taken(session, household_id, name)
    row = StatementFormat(household_id=household_id, name=name)
    row.versions.append(
        StatementFormatVersion(version=1, shape=taught.shape, spec=taught.to_dict())
    )
    session.add(row)
    session.flush()
    return row


def teach_again(session: Session, row: StatementFormat, spec: object) -> StatementFormatVersion:
    """Add a version saying what `spec` says. The earlier ones are kept.

    Teaching a format what it already says adds nothing: a version is a
    change in how files are read, and there has been none.
    """
    taught = _taught(spec)
    current = row.current
    if current.spec == taught.to_dict():
        return current
    version = StatementFormatVersion(
        version=current.version + 1, shape=taught.shape, spec=taught.to_dict()
    )
    row.versions.append(version)
    session.flush()
    return version


def rename(session: Session, row: StatementFormat, name: str) -> StatementFormat:
    name = _name(name)
    _refuse_taken(session, row.household_id, name, except_id=row.id)
    row.name = name
    session.flush()
    return row


def linked_accounts(session: Session, household_id: str) -> dict[str, list[Account]]:
    """format id -> the accounts that read their statements with it first."""
    out: dict[str, list[Account]] = {}
    for account in session.execute(
        select(Account)
        .where(Account.household_id == household_id, Account.statement_format_id.is_not(None))
        .order_by(Account.sort_order, Account.name)
    ).scalars():
        out.setdefault(account.statement_format_id or "", []).append(account)
    return out


def link(session: Session, account: Account, row: StatementFormat | None) -> None:
    """Say which format `account`'s statements are read with first, or none."""
    account.statement_format_id = row.id if row is not None else None
    session.flush()


def remove(session: Session, row: StatementFormat) -> None:
    """Delete a format and its versions. Imports already made keep their lines.

    Each account linked to it is unlinked through the loaded account, so the
    log has the link going as well as the format -- and undoing the delete
    puts both back.
    """
    for account in linked_accounts(session, row.household_id).get(row.id, []):
        account.statement_format_id = None
    session.flush()
    session.delete(row)
    session.flush()


def imports_read(session: Session, household_id: str) -> dict[str, int]:
    """format id -> how many committed imports were read with it."""
    used = Batch.source["taught"]["format_id"].as_string()
    return {
        format_id: count
        for format_id, count in session.execute(
            select(used, func.count())
            .where(
                Batch.household_id == household_id,
                Batch.kind == BatchKind.imported,
                Batch.status == BatchStatus.applied,
                used.is_not(None),
            )
            .group_by(used)
        ).all()
    }


@dataclass(frozen=True, slots=True)
class Candidate:
    """A saved format an upload may be read with."""

    row: StatementFormat
    version: StatementFormatVersion
    taught: Taught


def candidates(
    session: Session, household_id: str, account: Account
) -> tuple[list[Candidate], int | None]:
    """The formats to try on a file for `account`, in order, and which of them
    the account expects.

    The account's own format first, then the rest, most recently taught first:
    when two formats fit one file -- two banks can share their header names --
    the account's wins, and failing that the newer.
    """
    rows = listed(session, household_id)
    rows.sort(
        key=lambda row: (row.id != account.statement_format_id, -row.current.created_at.timestamp())
    )
    out: list[Candidate] = []
    expected: int | None = None
    for row in rows:
        version = row.current
        try:
            taught = Taught.from_dict(version.spec)
        except InvalidFormat:
            # Stored by a newer build than this one, after a downgrade. The
            # file is read by guessing instead; the format is not lost.
            continue
        if row.id == account.statement_format_id:
            expected = len(out)
        out.append(Candidate(row=row, version=version, taught=taught))
    return out, expected


def as_file(row: StatementFormat) -> str:
    """A format as a file another household can load: a name and a shape.

    Nothing of this household's is in it but the name it gave the format --
    not its id, not an account, not a row of any statement.
    """
    return json.dumps(
        {FILE_KEY: FILE_VERSION, "name": row.name, "format": row.current.spec},
        ensure_ascii=False,
        indent=2,
    ) + "\n"


def _not_a_format_file() -> ValidationError:
    return ValidationError(
        "this is not a statement format file",
        code="statement_format.not_a_format_file",
    )


def from_file(session: Session, household_id: str, raw: bytes) -> StatementFormat:
    """Keep the format in a file somebody shared.

    The file is data and is treated as hostile: bounded, parsed as JSON and
    nothing else, every key checked, and the format inside rebuilt by
    `Taught.from_dict`, which evaluates nothing. A name already in use gets a
    number after it rather than replacing the household's own.
    """
    if len(raw) > MAX_FILE_BYTES:
        raise _not_a_format_file()
    try:
        data = json.loads(raw.decode("utf-8-sig"))
    except (UnicodeDecodeError, ValueError, RecursionError):
        raise _not_a_format_file() from None
    if (
        not isinstance(data, dict)
        or set(data) != {FILE_KEY, "name", "format"}
        or data[FILE_KEY] != FILE_VERSION
        or not isinstance(data["name"], str)
    ):
        raise _not_a_format_file()
    name = base = _name(data["name"])
    taken = {row.name.lower() for row in listed(session, household_id)}
    number = 2
    while name.lower() in taken:
        suffix = f" ({number})"
        name = base[: NAME_LENGTH - len(suffix)] + suffix
        number += 1
    return teach(session, household_id, name=name, spec=data["format"])
