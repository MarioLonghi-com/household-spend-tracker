"""Reports a household builds, its dashboard, and the two that read the ledger
for themselves: recurring payments and ledger health (#511, #72, #83).

Beside `reporting.py` rather than in it, because that router's promise is that
it writes nothing: saving a report does, in a batch of its own, so it is in
History and one click to undo. Asking for figures still stores nothing.

**One engine.** A built-in report, a saved one, an unsaved one being edited
and an agent's all go through :func:`answer_out`, and the figures it returns
through `services/report_engine.py`; the agent's routes call the functions
here. An unsaved definition passes the validator a saved one passed.

Any member of the household may save and arrange. Another household's report
answers 404, like everything else that is somebody else's.
"""

from __future__ import annotations

from datetime import date as Date
from typing import Annotated, Literal

from fastapi import APIRouter, Query, Response
from pydantic import BaseModel, Field

from ...audit.batch import batch
from ...errors import NotFound, ValidationError
from ...models import BatchKind, Household, ReportDefinition
from ...money import format_amount
from ...schemas import (
    CoverageOut,
    ExcludedOut,
    NotConvertedOut,
    RateSourceOut,
    RatesStatusOut,
    RateUsedOut,
    ReportEntryOut,
)
from ...services import accounts as account_service
from ...services import ledger_health, recurring, report_definitions, report_engine, saved_reports
from ...services import reporting as report_service
from ..deps import CurrentHousehold, CurrentUser, SessionDep
from .reporting import _converted_fields, _entry_out

router = APIRouter(tags=["reports"])

BASE = "/households/{household_id}/reports"


# --------------------------------------------------------------------------- #
# Shapes
# --------------------------------------------------------------------------- #


class ReportShapeOut(BaseModel):
    """One question the engine answers, and the views it may be drawn as."""

    measure: str
    by: str
    split: str | None = None
    views: list[str]


class ReportLimitsOut(BaseModel):
    tiles: int
    span: int
    days: int


class BuiltInOut(BaseModel):
    #: What a tile refers to it by: `builtin:<key>`.
    key: str
    definition: dict


class ReportCatalogueOut(BaseModel):
    """What can be asked. The client words every key in here itself."""

    schema_version: int
    measures: list[str]
    dimensions: list[str]
    ranges: list[str]
    cleared: list[str]
    shapes: list[ReportShapeOut]
    limits: ReportLimitsOut
    built_in: list[BuiltInOut]


class ReportSchemaOut(BaseModel):
    #: JSON Schema, draft 2020-12.
    definition: dict


class SavedReportOut(BaseModel):
    id: str
    name: str
    definition: dict
    #: Send it back with a save; a stale one is refused.
    revision: int


class SaveReport(BaseModel):
    name: str = Field(max_length=200)
    definition: dict


class SaveOver(BaseModel):
    revision: int
    name: str | None = Field(default=None, max_length=200)
    definition: dict | None = None


class ReportFile(BaseModel):
    text: str = Field(max_length=report_definitions.MAX_FILE_BYTES)


class LoadedReportOut(BaseModel):
    """A report read from a file, and the filters it had to leave behind."""

    report: SavedReportOut
    #: Any of `accounts`, `payees`, `categories`: filters naming ids, which
    #: are the household's that made the file.
    removed_filters: list[str]


class ReportProblemOut(BaseModel):
    path: str
    problem: str
    #: The values it may be, when there is a list of them.
    allowed: list[str] = []
    line: int | None = None


class ReportCheckOut(BaseModel):
    valid: bool
    problems: list[ReportProblemOut] = []
    #: In canonical form, every default filled in. Null when not valid.
    definition: dict | None = None


class ReportAsk(BaseModel):
    """Which report: a tile's reference, or a definition nobody has saved."""

    report: str | None = Field(default=None, max_length=100)
    definition: dict | None = None


class RunReports(BaseModel):
    reports: list[ReportAsk] = Field(min_length=1, max_length=report_definitions.MAX_TILES)


class ReportSeriesOut(BaseModel):
    """One line, stack or table row.

    `key` is a category, group, payee or account id -- or one of `total`,
    `in`, `out`, `net`, `unset` (no category, group or payee),
    `line:transfers`, `line:reimbursement_surplus` and
    `line:reimbursement_shortfall`, which have no `name`.
    """

    key: str
    name: str | None = None
    #: One per column. Null where a balance has nothing to state.
    values: list[int | None] = []
    total_minor: int
    total: str
    count: int


class ReportPanelOut(BaseModel):
    """The answer in one currency. Panels are never added together."""

    currency: str
    series: list[ReportSeriesOut]
    #: Of every row, also when `capped` says the series were cut. For a
    #: balance it is the balance at the last column.
    total_minor: int
    total: str
    count: int
    #: Months nobody imported: a gap, not a month without spending.
    missing_months: list[str] = []
    capped: bool = False


class ReportAnswerOut(BaseModel):
    since: Date
    until: Date
    columns: list[str]
    panels: list[ReportPanelOut]
    #: Transfers counted because only one side is inside the account filter.
    transfers_counted: int = 0
    excluded: ExcludedOut
    coverage: CoverageOut
    #: Ids the definition names that are gone: `accounts`, `groups`,
    #: `categories`, `payees`.
    unresolved: dict[str, list[str]] = {}
    converted: bool = False
    rate_source: RateSourceOut | None = None
    rates_used: list[RateUsedOut] = []
    not_converted: list[NotConvertedOut] = []
    rates_status: RatesStatusOut | None = None


class ReportResultOut(BaseModel):
    report: str | None = None
    #: The saved report's own name; null for a built-in, which the client words.
    name: str | None = None
    definition: dict | None = None
    answer: ReportAnswerOut | None = None
    #: Why there is no answer: `report.not_found` for a tile whose report was
    #: deleted. One tile's refusal does not take the dashboard with it.
    error: str | None = None


class ReportResultsOut(BaseModel):
    results: list[ReportResultOut]


class RegisterFilterOut(BaseModel):
    """The Transactions filters nearest to one figure. Null is "no filter"."""

    since: Date | None = None
    until: Date | None = None
    accounts: list[str] | None = None
    categories: list[str] | None = None
    uncategorised: bool = True
    #: Names, for the search box, which has no payee filter beside it.
    payees: list[str] | None = None
    cleared: str | None = None
    currencies: list[str] | None = None


class BalancePartOut(BaseModel):
    account_id: str
    account_name: str
    currency: str
    opening_minor: int
    change_minor: int
    closing_minor: int
    #: In the base currency; null per currency, and when there is no rate.
    converted_minor: int | None = None


class BehindReport(ReportAsk):
    currency: str = Field(min_length=3, max_length=3)
    series: str | None = Field(default=None, max_length=100)
    column: str | None = Field(default=None, max_length=10)


class ReportRowsOut(BaseModel):
    """The rows behind one figure, and where to see them in Transactions."""

    #: The figure as the report shows it: spending is positive.
    figure_minor: int
    figure: str
    #: What the rows come to in the ledger's own signs. For a balance this is
    #: the balance, which `balances` adds up to; the rows are that month's.
    total_minor: int
    total: str
    currency: str
    converted: bool = False
    count: int
    capped: bool = False
    entries: list[ReportEntryOut] = []
    balances: list[BalancePartOut] = []
    register_filter: RegisterFilterOut


class TileOut(BaseModel):
    report: str
    span: int


class DashboardOut(BaseModel):
    tiles: list[TileOut]
    #: 0 for the default, which is not saved. Send it back with a save.
    revision: int


class SaveDashboard(BaseModel):
    revision: int
    tiles: list[dict]


class PriceChangeOut(BaseModel):
    from_minor: int
    since: Date


class RecurringOut(BaseModel):
    key: str
    payee_name: str
    category_name: str | None = None
    currency: str
    income: bool
    #: weekly, two_weekly, four_weekly, monthly, two_monthly, quarterly,
    #: half_yearly or yearly.
    cadence: str
    per_year: int
    #: Signed as the ledger signs it: a payment is negative.
    typical_minor: int
    year_minor: int
    last: Date
    next: Date
    stopped: bool
    varies: bool
    seen_twice: bool
    change: PriceChangeOut | None = None
    count: int


class ExpectedOut(BaseModel):
    date: Date
    key: str
    payee_name: str
    amount_minor: int
    currency: str


class RecurringYearOut(BaseModel):
    currency: str
    year_minor: int
    count: int


class RecurringPaymentsOut(BaseModel):
    """Detected from the rows. Nothing here is stored or scheduled."""

    streams: list[RecurringOut]
    #: A year of the payments still running, per currency. Never added up
    #: across them.
    years: list[RecurringYearOut]
    #: Inferred from `streams` alone: estimated dates and amounts.
    expected: list[ExpectedOut]
    until: Date


class HealthMonthOut(BaseModel):
    month: str
    #: imported, typed, missing, running, or before the account's first row.
    state: str
    rows: int


class AccountHealthOut(BaseModel):
    account_id: str
    account_name: str
    currency: str
    months: list[HealthMonthOut]
    missing: list[str]
    last_import: Date | None = None
    last_row: Date | None = None
    reconciled_to: Date | None = None
    uncleared: int
    cleared: int
    reconciled: int
    spend_count: int
    spend_minor: int
    receipt_count: int
    receipt_minor: int
    uncategorised_count: int
    uncategorised_minor: int


class ImportRunOut(BaseModel):
    batch_id: str
    at: Date
    account_id: str | None = None
    account_name: str | None = None
    filename: str | None = None
    created: int = 0
    matched: int = 0
    duplicates: int = 0
    needs_review: int = 0
    rejected: int = 0
    skipped: int = 0


class LedgerHealthOut(BaseModel):
    today: Date
    #: The period the receipt figures are of.
    since: Date
    until: Date
    accounts: list[AccountHealthOut]
    imports: list[ImportRunOut]


# --------------------------------------------------------------------------- #
# Asking
# --------------------------------------------------------------------------- #


def catalogue_out() -> ReportCatalogueOut:
    return ReportCatalogueOut(
        **report_definitions.catalogue(),
        built_in=[
            BuiltInOut(key=key, definition=definition)
            for key, definition in report_definitions.BUILT_IN.items()
        ],
    )


def _definition(session, household: Household, ask: ReportAsk) -> dict:
    """The one definition asked about, validated whichever way it came."""
    if (ask.report is None) == (ask.definition is None):
        raise ValidationError(
            "name a report, or send a definition -- one of the two",
            code="report.name_or_definition",
        )
    if ask.report is not None:
        return saved_reports.resolve(session, household.id, ask.report)
    clean = report_definitions.validate(ask.definition)
    if clean["kind"] != "report":
        raise ValidationError(
            "a dashboard is not a report; run its tiles", code="report.name_or_definition"
        )
    return clean


def answer_out(
    session, household: Household, ledger: report_engine.Ledger, definition: dict
) -> ReportAnswerOut:
    answer = report_engine.run(ledger, definition)
    return ReportAnswerOut(
        since=answer.since,
        until=answer.until,
        columns=answer.columns,
        panels=[
            ReportPanelOut(
                currency=panel.currency,
                series=[
                    ReportSeriesOut(
                        key=one.key,
                        name=one.name,
                        values=one.values,
                        total_minor=one.total_minor,
                        total=format_amount(one.total_minor, panel.currency, with_symbol=False),
                        count=one.count,
                    )
                    for one in panel.series
                ],
                total_minor=panel.total_minor,
                total=format_amount(panel.total_minor, panel.currency, with_symbol=False),
                count=panel.count,
                missing_months=panel.missing_months,
                capped=panel.capped,
            )
            for panel in answer.panels
        ],
        transfers_counted=answer.transfers_counted,
        excluded=ExcludedOut(**answer.excluded),
        coverage=CoverageOut(
            months_in_range=answer.months_in_range,
            months_with_activity=answer.months_with_activity,
        ),
        unresolved=answer.unresolved,
        **_converted_fields(session, household, answer.converting),
    )


def run_out(session, household: Household, asks: list[ReportAsk]) -> ReportResultsOut:
    """Every report asked for, off one reading of the ledger.

    A reference that no longer resolves is that result's own error: a tile
    whose report was deleted does not blank the dashboard. A definition that
    does not validate is the request's fault and refuses it.
    """
    wanted: list[tuple[ReportAsk, dict | None, str | None]] = []
    for ask in asks:
        try:
            wanted.append((ask, _definition(session, household, ask), None))
        except (NotFound, ValidationError) as exc:
            if ask.report is None:
                raise
            wanted.append((ask, None, exc.code))
    ledger = report_engine.Ledger(session, household)
    names = {f"saved:{row.id}": row.name for row in saved_reports.listed(session, household.id)}
    return ReportResultsOut(
        results=[
            ReportResultOut(
                report=ask.report,
                name=names.get(ask.report or ""),
                definition=definition,
                answer=answer_out(session, household, ledger, definition) if definition else None,
                error=error,
            )
            for ask, definition, error in wanted
        ]
    )


@router.get(f"{BASE}/catalogue", response_model=ReportCatalogueOut)
def catalogue(household: CurrentHousehold) -> ReportCatalogueOut:
    """What a report can ask, and the ones built in."""
    return catalogue_out()


@router.get(f"{BASE}/schema", response_model=ReportSchemaOut)
def schema(household: CurrentHousehold) -> ReportSchemaOut:
    return ReportSchemaOut(definition=report_definitions.json_schema())


@router.post(f"{BASE}/run", response_model=ReportResultsOut)
def run(body: RunReports, household: CurrentHousehold, session: SessionDep) -> ReportResultsOut:
    """The figures. A POST because the question is a document; nothing is kept."""
    return run_out(session, household, body.reports)


@router.post(f"{BASE}/behind", response_model=ReportRowsOut)
def behind(body: BehindReport, household: CurrentHousehold, session: SessionDep) -> ReportRowsOut:
    """The rows behind one figure of a report, which add up to it."""
    definition = _definition(session, household, body)
    ledger = report_engine.Ledger(session, household)
    currency = report_engine.known_currency(ledger, body.currency)
    found = report_engine.behind(
        ledger, definition, currency=currency, series=body.series, column=body.column
    )
    return ReportRowsOut(
        figure_minor=found.figure_minor,
        figure=format_amount(found.figure_minor, currency, with_symbol=False),
        total_minor=found.total_minor,
        total=format_amount(found.total_minor, currency, with_symbol=False),
        currency=currency,
        converted=found.converted,
        count=found.count,
        capped=found.capped,
        entries=[_entry_out(entry, currency) for entry in found.entries],
        balances=[BalancePartOut.model_validate(one, from_attributes=True) for one in found.balances],
        register_filter=RegisterFilterOut(**found.register),
    )


# --------------------------------------------------------------------------- #
# Saving
# --------------------------------------------------------------------------- #


def saved_out(row: ReportDefinition) -> SavedReportOut:
    return SavedReportOut(
        id=row.id,
        name=row.name,
        definition=saved_reports.definition_of(row),
        revision=row.revision,
    )


@router.get(f"{BASE}/saved", response_model=list[SavedReportOut])
def saved(household: CurrentHousehold, session: SessionDep) -> list[SavedReportOut]:
    return [saved_out(row) for row in saved_reports.listed(session, household.id)]


@router.post(f"{BASE}/saved", response_model=SavedReportOut, status_code=201)
def save(
    body: SaveReport, household: CurrentHousehold, session: SessionDep, user: CurrentUser
) -> SavedReportOut:
    with batch(session, kind=BatchKind.manual, actor_id=user.id, household_id=household.id):
        row = saved_reports.create(
            session, household.id, actor_id=user.id, name=body.name, definition=body.definition
        )
    return saved_out(row)


@router.put(f"{BASE}/saved/{{report_id}}", response_model=SavedReportOut)
def save_over(
    report_id: str,
    body: SaveOver,
    household: CurrentHousehold,
    session: SessionDep,
    user: CurrentUser,
) -> SavedReportOut:
    """Save over a report, or rename it. Refused (409) from a stale revision."""
    row = saved_reports.get(session, household.id, report_id)
    with batch(session, kind=BatchKind.manual, actor_id=user.id, household_id=household.id):
        saved_reports.update(
            session, row, revision=body.revision, name=body.name, definition=body.definition
        )
    return saved_out(row)


@router.delete(f"{BASE}/saved/{{report_id}}", status_code=204)
def delete(
    report_id: str, household: CurrentHousehold, session: SessionDep, user: CurrentUser
) -> None:
    row = saved_reports.get(session, household.id, report_id)
    with batch(session, kind=BatchKind.manual, actor_id=user.id, household_id=household.id):
        saved_reports.remove(session, row)


@router.get(f"{BASE}/saved/{{report_id}}/file")
def download(report_id: str, household: CurrentHousehold, session: SessionDep) -> Response:
    """The report as a file another household can load. No figure is in it."""
    row = saved_reports.get(session, household.id, report_id)
    return Response(
        content=report_definitions.as_file(row.name, saved_reports.definition_of(row)),
        media_type="application/json",
        headers={"Content-Disposition": 'attachment; filename="report.json"'},
    )


@router.post(f"{BASE}/saved/file", response_model=LoadedReportOut, status_code=201)
def load_file(
    body: ReportFile, household: CurrentHousehold, session: SessionDep, user: CurrentUser
) -> LoadedReportOut:
    """Keep the report in a file somebody shared, without the ids in it."""
    name, document = report_definitions.parse_text(body.text)
    definition, removed = report_definitions.without_ids(report_definitions.validate(document))
    with batch(session, kind=BatchKind.manual, actor_id=user.id, household_id=household.id):
        row = saved_reports.create(
            session,
            household.id,
            actor_id=user.id,
            name=name or "",
            definition=definition,
        )
    return LoadedReportOut(report=saved_out(row), removed_filters=removed)


def check_out(text: str) -> ReportCheckOut:
    """Whether a definition's text can be used, and everything wrong with it."""
    try:
        _, document = report_definitions.parse_text(text)
        return ReportCheckOut(valid=True, definition=report_definitions.validate(document))
    except ValidationError as exc:
        problems = [ReportProblemOut(**one) for one in exc.fields["problems"]]
        for one in problems:
            one.line = one.line or report_definitions.line_of(text, one.path)
        return ReportCheckOut(valid=False, problems=problems)


@router.post(f"{BASE}/validate", response_model=ReportCheckOut)
def validate(body: ReportFile, household: CurrentHousehold) -> ReportCheckOut:
    """Check a definition without saving it or running it."""
    return check_out(body.text)


@router.get(f"{BASE}/dashboard", response_model=DashboardOut)
def dashboard(household: CurrentHousehold, session: SessionDep) -> DashboardOut:
    tiles, revision = saved_reports.tiles_of(session, household.id)
    return DashboardOut(tiles=[TileOut(**tile) for tile in tiles], revision=revision)


@router.put(f"{BASE}/dashboard", response_model=DashboardOut)
def save_dashboard(
    body: SaveDashboard, household: CurrentHousehold, session: SessionDep, user: CurrentUser
) -> DashboardOut:
    """Keep an arrangement, in one batch however many tiles moved."""
    with batch(session, kind=BatchKind.manual, actor_id=user.id, household_id=household.id):
        saved_reports.save_dashboard(
            session, household.id, actor_id=user.id, revision=body.revision, tiles=body.tiles
        )
    return dashboard(household, session)


@router.delete(f"{BASE}/dashboard", response_model=DashboardOut)
def reset_dashboard(
    household: CurrentHousehold, session: SessionDep, user: CurrentUser
) -> DashboardOut:
    """Back to the default, which is what a household with no row sees."""
    if saved_reports.dashboard(session, household.id) is not None:
        with batch(session, kind=BatchKind.manual, actor_id=user.id, household_id=household.id):
            saved_reports.reset_dashboard(session, household.id)
    return dashboard(household, session)


# --------------------------------------------------------------------------- #
# Recurring payments
# --------------------------------------------------------------------------- #


def _facts_out(
    ledger: report_engine.Ledger, facts: list, currency: str, register: dict
) -> ReportRowsOut:
    total = sum(fact.amount for fact in facts)
    entries = report_engine.entries_of(ledger, facts[: report_service.DRILL_CEILING])
    return ReportRowsOut(
        figure_minor=total,
        figure=format_amount(total, currency, with_symbol=False),
        total_minor=total,
        total=format_amount(total, currency, with_symbol=False),
        currency=currency,
        count=len(facts),
        capped=len(facts) > len(entries),
        entries=[_entry_out(entry, currency) for entry in entries],
        register_filter=RegisterFilterOut(currencies=[currency], **register),
    )


@router.get(f"{BASE}/recurring", response_model=RecurringPaymentsOut)
def recurring_payments(household: CurrentHousehold, session: SessionDep) -> RecurringPaymentsOut:
    ledger = report_engine.Ledger(session, household)
    found = recurring.streams(ledger)
    years: dict[str, RecurringYearOut] = {}
    for one in found:
        if one.income or one.stopped:
            continue
        year = years.setdefault(
            one.currency, RecurringYearOut(currency=one.currency, year_minor=0, count=0)
        )
        year.year_minor += one.year_minor
        year.count += 1
    return RecurringPaymentsOut(
        streams=[
            RecurringOut(
                key=one.key,
                payee_name=one.payee_name,
                category_name=one.category_name,
                currency=one.currency,
                income=one.income,
                cadence=one.cadence.key,
                per_year=one.cadence.per_year,
                typical_minor=one.typical_minor,
                year_minor=one.year_minor,
                last=one.last,
                next=one.next,
                stopped=one.stopped,
                varies=one.varies,
                seen_twice=one.seen_twice,
                change=(
                    PriceChangeOut(from_minor=one.change.from_minor, since=one.change.since)
                    if one.change
                    else None
                ),
                count=len(one.rows),
            )
            for one in found
        ],
        years=[years[code] for code in ledger.currencies if code in years],
        expected=[
            ExpectedOut(
                date=one.date,
                key=one.stream,
                payee_name=one.payee_name,
                amount_minor=one.amount_minor,
                currency=one.currency,
            )
            for one in recurring.expected(found, ledger.today)
        ],
        until=ledger.today + recurring.AHEAD,
    )


@router.get(f"{BASE}/recurring/behind", response_model=ReportRowsOut)
def recurring_behind(
    household: CurrentHousehold,
    session: SessionDep,
    stream: Annotated[str, Query(max_length=120)],
) -> ReportRowsOut:
    """The payments a stream was read from."""
    ledger = report_engine.Ledger(session, household)
    for one in recurring.streams(ledger):
        if one.key == stream:
            return _facts_out(
                ledger,
                list(reversed(one.rows)),
                one.currency,
                {"since": one.first, "until": one.last, "payees": [one.payee_name]},
            )
    raise NotFound("no such recurring payment", code="report.no_such_stream")


# --------------------------------------------------------------------------- #
# Ledger health
# --------------------------------------------------------------------------- #


def _period(ledger: report_engine.Ledger, since: Date | None, until: Date | None) -> tuple[Date, Date]:
    """The receipts' period: this year, unless told."""
    since, until = since or ledger.today.replace(month=1, day=1), until or ledger.today
    if since > until:
        raise ValidationError(
            f"The range ends on {until}, before it starts on {since}",
            code="report.range_backwards",
            params={"since": since, "until": until},
        )
    return since, until


@router.get(f"{BASE}/health", response_model=LedgerHealthOut)
def health(
    household: CurrentHousehold,
    session: SessionDep,
    since: Date | None = None,
    until: Date | None = None,
) -> LedgerHealthOut:
    """How far the other reports can be trusted, per account."""
    ledger = report_engine.Ledger(session, household)
    since, until = _period(ledger, since, until)
    return LedgerHealthOut(
        today=ledger.today,
        since=since,
        until=until,
        accounts=[
            AccountHealthOut.model_validate(one, from_attributes=True)
            for one in ledger_health.accounts(ledger, since=since, until=until)
        ],
        imports=[
            ImportRunOut(
                batch_id=one.batch_id,
                at=one.at,
                account_id=one.account_id,
                account_name=one.account_name,
                filename=one.filename,
                created=one.outcomes["created"],
                matched=one.outcomes["matched_existing"],
                duplicates=one.outcomes["duplicate_skipped"],
                needs_review=one.outcomes["needs_review"],
                rejected=one.outcomes["rejected"],
                skipped=one.outcomes["skipped"],
            )
            for one in ledger_health.imports(ledger)
        ],
    )


@router.get(f"{BASE}/health/behind", response_model=ReportRowsOut)
def health_behind(
    household: CurrentHousehold,
    session: SessionDep,
    account_id: Annotated[str, Query(max_length=64)],
    check: Literal["uncleared", "cleared", "no_receipt", "uncategorised"],
    since: Date | None = None,
    until: Date | None = None,
) -> ReportRowsOut:
    ledger = report_engine.Ledger(session, household)
    account_service.get_for_household(session, account_id, household.id)
    since, until = _period(ledger, since, until)
    register: dict = {"accounts": [account_id]}
    if check in ("uncleared", "cleared"):
        register["cleared"] = check
    elif check == "uncategorised":
        register["categories"] = []
    else:
        register |= {"since": since, "until": until}
    return _facts_out(
        ledger,
        ledger_health.behind(ledger, account_id=account_id, check=check, since=since, until=until),
        ledger.accounts[account_id][1],
        register,
    )
