"""Taught statement formats: teaching one, keeping it, and passing it on (#79).

Any member of the household may teach: any member imports, a format changes
nothing in the register, and every route here that writes does it in a batch
of its own, so it is in History and one click to undo. Another household's
format answers 404, like everything else that is somebody else's.
"""

from __future__ import annotations

import json
from typing import Annotated

from fastapi import APIRouter, File, Form, Response, UploadFile

from statements import taught as taught_formats

from ... import notices
from ...audit.batch import batch
from ...errors import Conflict, TooLarge, ValidationError
from ...models import BatchKind, StatementFormat
from ...schemas import (
    StatementFormatOut,
    StatementFormatRename,
    StatementFormatTeach,
    StatementFormatVersionOut,
    StatementLessonOut,
)
from ...services import accounts as account_service
from ...services import importing
from ...services import statement_formats as format_service
from ..deps import CurrentHousehold, CurrentUser, SessionDep
from ..offload import run_cpu
from ..uploads import read_capped, refuse_declared_size
from .imports import MAX_UPLOAD_BYTES, TOO_BIG

router = APIRouter(tags=["import"])

BASE = "/households/{household_id}/statement-formats"


def _out(row: StatementFormat, imports: dict[str, int], linked: dict) -> StatementFormatOut:
    current = row.current
    return StatementFormatOut(
        id=row.id,
        name=row.name,
        version=current.version,
        spec=current.spec,
        versions=[
            StatementFormatVersionOut(version=one.version, taught_at=one.created_at)
            for one in row.versions
        ],
        imports=imports.get(row.id, 0),
        account_ids=[account.id for account in linked.get(row.id, [])],
    )


def _one(session, row: StatementFormat) -> StatementFormatOut:
    return _out(
        row,
        format_service.imports_read(session, row.household_id),
        format_service.linked_accounts(session, row.household_id),
    )


@router.get(BASE, response_model=list[StatementFormatOut])
def list_formats(household: CurrentHousehold, session: SessionDep) -> list[StatementFormatOut]:
    imports = format_service.imports_read(session, household.id)
    linked = format_service.linked_accounts(session, household.id)
    return [_out(row, imports, linked) for row in format_service.listed(session, household.id)]


@router.post(BASE, response_model=StatementFormatOut, status_code=201)
def teach(
    body: StatementFormatTeach, household: CurrentHousehold, session: SessionDep, user: CurrentUser
) -> StatementFormatOut:
    """Keep a new format, and optionally read one account's statements with it first."""
    account = (
        account_service.get_for_household(session, body.account_id, household.id)
        if body.account_id
        else None
    )
    with batch(session, kind=BatchKind.manual, actor_id=user.id, household_id=household.id):
        row = format_service.teach(session, household.id, name=body.name or "", spec=body.spec)
        if account is not None:
            format_service.link(session, account, row)
    return _one(session, row)


@router.post(f"{BASE}/{{format_id}}/versions", response_model=StatementFormatOut)
def teach_again(
    format_id: str,
    body: StatementFormatTeach,
    household: CurrentHousehold,
    session: SessionDep,
    user: CurrentUser,
) -> StatementFormatOut:
    """Teach a format again. The earlier version is kept."""
    row = format_service.get(session, household.id, format_id)
    account = (
        account_service.get_for_household(session, body.account_id, household.id)
        if body.account_id
        else None
    )
    with batch(session, kind=BatchKind.manual, actor_id=user.id, household_id=household.id):
        format_service.teach_again(session, row, body.spec)
        if account is not None:
            format_service.link(session, account, row)
    return _one(session, row)


@router.patch(f"{BASE}/{{format_id}}", response_model=StatementFormatOut)
def rename(
    format_id: str,
    body: StatementFormatRename,
    household: CurrentHousehold,
    session: SessionDep,
    user: CurrentUser,
) -> StatementFormatOut:
    row = format_service.get(session, household.id, format_id)
    with batch(session, kind=BatchKind.manual, actor_id=user.id, household_id=household.id):
        format_service.rename(session, row, body.name)
    return _one(session, row)


@router.delete(f"{BASE}/{{format_id}}", status_code=204)
def delete_format(
    format_id: str, household: CurrentHousehold, session: SessionDep, user: CurrentUser
) -> None:
    row = format_service.get(session, household.id, format_id)
    with batch(session, kind=BatchKind.manual, actor_id=user.id, household_id=household.id):
        format_service.remove(session, row)


@router.put(f"{BASE}/{{format_id}}/accounts/{{account_id}}", response_model=StatementFormatOut)
def link_account(
    format_id: str,
    account_id: str,
    household: CurrentHousehold,
    session: SessionDep,
    user: CurrentUser,
) -> StatementFormatOut:
    """Read this account's statements with this format first."""
    row = format_service.get(session, household.id, format_id)
    account = account_service.get_for_household(session, account_id, household.id)
    with batch(session, kind=BatchKind.manual, actor_id=user.id, household_id=household.id):
        format_service.link(session, account, row)
    return _one(session, row)


@router.delete(f"{BASE}/{{format_id}}/accounts/{{account_id}}", response_model=StatementFormatOut)
def unlink_account(
    format_id: str,
    account_id: str,
    household: CurrentHousehold,
    session: SessionDep,
    user: CurrentUser,
) -> StatementFormatOut:
    row = format_service.get(session, household.id, format_id)
    account = account_service.get_for_household(session, account_id, household.id)
    if account.statement_format_id == row.id:
        with batch(session, kind=BatchKind.manual, actor_id=user.id, household_id=household.id):
            format_service.link(session, account, None)
    return _one(session, row)


@router.get(f"{BASE}/{{format_id}}/file")
def download(format_id: str, household: CurrentHousehold, session: SessionDep) -> Response:
    """The format as a file another household can load. No statement rows are in it."""
    row = format_service.get(session, household.id, format_id)
    return Response(
        content=format_service.as_file(row),
        media_type="application/json",
        headers={"Content-Disposition": 'attachment; filename="statement-format.json"'},
    )


@router.post(f"{BASE}/file", response_model=StatementFormatOut, status_code=201)
async def load_file(
    household: CurrentHousehold,
    session: SessionDep,
    user: CurrentUser,
    file: Annotated[UploadFile, File()],
) -> StatementFormatOut:
    """Keep the format in a file somebody shared."""
    refuse_declared_size(file, format_service.MAX_FILE_BYTES, TOO_BIG)
    raw = await read_capped(file, format_service.MAX_FILE_BYTES, TOO_BIG)
    with batch(session, kind=BatchKind.manual, actor_id=user.id, household_id=household.id):
        row = format_service.from_file(session, household.id, raw)
    return _one(session, row)


@router.post("/households/{household_id}/imports/lesson", response_model=StatementLessonOut)
async def lesson(
    household: CurrentHousehold,
    session: SessionDep,
    account_id: Annotated[str, Form()],
    file: Annotated[UploadFile | None, File()] = None,
    pasted: Annotated[str | None, Form()] = None,
    spec: Annotated[str | None, Form()] = None,
    header_row: Annotated[int | None, Form(ge=0, le=10_000)] = None,
) -> StatementLessonOut:
    """Lay a file open for teaching. Nothing is staged and nothing is written.

    Returns the file's first rows as the reader sees them, and what `spec` --
    or, without one, the app's own guess -- makes of the whole file. The
    teaching screen calls this each time the person points at something.
    """
    account = account_service.get_for_household(session, account_id, household.id)
    refuse_declared_size(file, MAX_UPLOAD_BYTES, TOO_BIG)
    if file is not None:
        raw = await read_capped(file, MAX_UPLOAD_BYTES, TOO_BIG)
    elif pasted:
        raw = pasted.encode()
    else:
        raise Conflict("send a file or some pasted text", code="import.send_something")
    if len(raw) > MAX_UPLOAD_BYTES:
        raise TooLarge(TOO_BIG, code="import.file_too_large", params={"max_bytes": MAX_UPLOAD_BYTES})

    said: object = None
    if spec is not None:
        if len(spec) > format_service.MAX_FILE_BYTES:
            raise ValidationError(
                "this format cannot be used (too_large)",
                code="statement_format.invalid",
                params={"reason": "too_large", "field": ""},
            )
        try:
            said = json.loads(spec)
        except (ValueError, RecursionError):
            raise ValidationError(
                "this format cannot be used (not_a_format)",
                code="statement_format.invalid",
                params={"reason": "not_a_format", "field": ""},
            ) from None

    found = await run_cpu(
        taught_formats.lesson,
        raw,
        said,
        header_row=header_row,
        decimal_preference=importing.decimal_preference_for(account),
    )
    return StatementLessonOut(
        rows=found.rows,
        row_count=found.row_count,
        header_row=found.header_row,
        spec=found.spec,
        invalid={"reason": found.invalid[0], "field": found.invalid[1]} if found.invalid else None,
        date_formats=found.date_formats,
        suggested=found.suggested,
        state_values=found.state_values,
        direction_values=found.direction_values,
        result=found.result,
        readable=found.readable,
        problems=found.problems,
        warnings=found.warnings,
        problem_codes={
            one["line_no"]: notices.read(one["problem"], currency=account.currency)
            for one in found.result
            if one["problem"]
        },
    )
