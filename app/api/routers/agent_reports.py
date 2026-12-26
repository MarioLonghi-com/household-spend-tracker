"""Reports an agent may read, run, and write a definition for (#511).

**The engine computes every figure; an agent only ever supplies a question.**
A definition is a small JSON document whose every key is out of the catalogue,
so an agent asked for "eating out by month, both cards" writes one, runs it
and saves it for the household to open, without a figure of its own in it.

Each route is the person's route itself, called rather than re-assembled, so
the two cannot disagree. Create and update go through the validator a person's
save goes through and are one batch each, attributed to the person and the
key. **There is no delete** (§1.2), and the household's dashboard is
arranged by its members, not by a key.

**Endpoints join `agent.ENDPOINTS` at import**, like the other agent modules.
"""

from __future__ import annotations

from datetime import date as Date

from fastapi import APIRouter, Request
from pydantic import BaseModel, ConfigDict, Field

from ...models import BatchKind
from ...schemas import ManifestEndpoint
from ...services import report_definitions, saved_reports
from ..deps import AgentWriter, CurrentAgent
from . import agent as agent_api
from . import report_builder as human

router = APIRouter(prefix=f"/agent/v{agent_api.API_VERSION}", tags=["agent"])

_BASE = "/households/{household_id}/reports"
_PATH = f"/api/agent/v{agent_api.API_VERSION}{_BASE}"


class AgentReportCreate(BaseModel):
    model_config = ConfigDict(extra="forbid")

    name: str = Field(min_length=1, max_length=report_definitions.NAME_LENGTH)
    definition: dict


class AgentReportUpdate(BaseModel):
    """Either or both of the two, from the revision that was read."""

    model_config = ConfigDict(extra="forbid")

    revision: int
    name: str | None = Field(default=None, min_length=1, max_length=report_definitions.NAME_LENGTH)
    definition: dict | None = None


class AgentReportSaved(BaseModel):
    batch_id: str
    report: human.SavedReportOut


class AgentSavedReports(BaseModel):
    reports: list[human.SavedReportOut]


@router.get(f"{_BASE}/catalogue", response_model=human.ReportCatalogueOut)
def catalogue(household_id: str, agent: CurrentAgent) -> human.ReportCatalogueOut:
    agent_api._house(agent, household_id)
    return human.catalogue_out()


@router.get(f"{_BASE}/schema", response_model=human.ReportSchemaOut)
def schema(household_id: str, agent: CurrentAgent) -> human.ReportSchemaOut:
    return human.schema(agent_api._house(agent, household_id))


@router.get(f"{_BASE}/saved", response_model=AgentSavedReports)
def saved(household_id: str, agent: CurrentAgent, request: Request) -> AgentSavedReports:
    rows = human.saved(agent_api._house(agent, household_id), agent.session)
    request.state.agent_rows = len(rows)
    return AgentSavedReports(reports=rows)


@router.get(f"{_BASE}/saved/{{report_id}}", response_model=human.SavedReportOut)
def one(household_id: str, report_id: str, agent: CurrentAgent) -> human.SavedReportOut:
    house = agent_api._house(agent, household_id)
    return human.saved_out(saved_reports.get(agent.session, house.id, report_id))


@router.post(f"{_BASE}/validate", response_model=human.ReportCheckOut)
def validate(
    household_id: str, body: human.ReportFile, agent: CurrentAgent
) -> human.ReportCheckOut:
    agent_api._house(agent, household_id)
    return human.check_out(body.text)


@router.post(f"{_BASE}/run", response_model=human.ReportResultsOut)
def run(
    household_id: str, body: human.RunReports, agent: CurrentAgent, request: Request
) -> human.ReportResultsOut:
    house = agent_api._house(agent, household_id)
    answer = human.run_out(agent.session, house, body.reports)
    request.state.agent_rows = sum(
        panel.count for one in answer.results if one.answer for panel in one.answer.panels
    )
    return answer


@router.post(f"{_BASE}/behind", response_model=human.ReportRowsOut)
def behind(
    household_id: str, body: human.BehindReport, agent: CurrentAgent, request: Request
) -> human.ReportRowsOut:
    answer = human.behind(body, agent_api._house(agent, household_id), agent.session)
    request.state.agent_rows = len(answer.entries)
    return answer


@router.post(f"{_BASE}/saved", response_model=AgentReportSaved, status_code=201)
def create(
    household_id: str, body: AgentReportCreate, agent: AgentWriter, request: Request
) -> AgentReportSaved:
    """Save a report for the household to open. One batch, one undo."""
    house = agent_api._house(agent, household_id)
    with agent.batch(kind=BatchKind.manual) as acting:
        row = saved_reports.create(
            agent.session,
            house.id,
            actor_id=agent.user.id,
            name=body.name,
            definition=body.definition,
        )
        batch_id = acting.id
    request.state.agent_rows = 1
    request.state.agent_batch_id = batch_id
    return AgentReportSaved(batch_id=batch_id, report=human.saved_out(row))


@router.patch(f"{_BASE}/saved/{{report_id}}", response_model=AgentReportSaved)
def update(
    household_id: str,
    report_id: str,
    body: AgentReportUpdate,
    agent: AgentWriter,
    request: Request,
) -> AgentReportSaved:
    """Save over a report. A stale revision is refused (409), as a person's is."""
    house = agent_api._house(agent, household_id)
    row = saved_reports.get(agent.session, house.id, report_id)
    with agent.batch(kind=BatchKind.manual) as acting:
        saved_reports.update(
            agent.session, row, revision=body.revision, name=body.name, definition=body.definition
        )
        batch_id = acting.id
    request.state.agent_rows = 1
    request.state.agent_batch_id = batch_id
    return AgentReportSaved(batch_id=batch_id, report=human.saved_out(row))


@router.get(f"{_BASE}/recurring", response_model=human.RecurringPaymentsOut)
def recurring(
    household_id: str, agent: CurrentAgent, request: Request
) -> human.RecurringPaymentsOut:
    answer = human.recurring_payments(agent_api._house(agent, household_id), agent.session)
    request.state.agent_rows = len(answer.streams)
    return answer


@router.get(f"{_BASE}/health", response_model=human.LedgerHealthOut)
def health(
    household_id: str,
    agent: CurrentAgent,
    request: Request,
    since: Date | None = None,
    until: Date | None = None,
) -> human.LedgerHealthOut:
    house = agent_api._house(agent, household_id)
    answer = human.health(house, agent.session, since=since, until=until)
    request.state.agent_rows = len(answer.accounts)
    return answer


ENDPOINTS: list[ManifestEndpoint] = [
    ManifestEndpoint(
        method="GET",
        path=f"{_PATH}/catalogue",
        says=(
            "What a report definition can ask: every (measure, by, split) this app answers "
            "with the views each may be drawn as, the date ranges, and the built-in reports "
            "with their definitions. Start from one of those and change it."
        ),
        returns=(
            "{schema_version, measures[], dimensions[], ranges[], cleared[], shapes[], limits, "
            "built_in[]}"
        ),
        scope="read",
    ),
    ManifestEndpoint(
        method="GET",
        path=f"{_PATH}/schema",
        says="The JSON Schema (draft 2020-12) a report definition is held to.",
        returns="{definition}",
        scope="read",
    ),
    ManifestEndpoint(
        method="GET",
        path=f"{_PATH}/saved",
        says="The reports this household saved: id, name, definition and revision of each.",
        returns="{reports[]}",
        scope="read",
    ),
    ManifestEndpoint(
        method="GET",
        path=f"{_PATH}/saved/{{report_id}}",
        says="One saved report. Its revision is what an update has to send back.",
        returns="{id, name, definition, revision}",
        scope="read",
    ),
    ManifestEndpoint(
        method="POST",
        path=f"{_PATH}/validate",
        says=(
            "Check a definition without running or saving it. Send {text}, the document as "
            "JSON text. Every problem comes back with its path, what is wrong, the values "
            "allowed there and its line; valid true returns the definition with every "
            "default filled in. Writes nothing."
        ),
        returns="{valid, problems[], definition}",
        scope="read",
    ),
    ManifestEndpoint(
        method="POST",
        path=f"{_PATH}/run",
        says=(
            "The figures for up to "
            f"{report_definitions.MAX_TILES} reports. Send {{reports: [...]}}, each either "
            "{report: \"builtin:<key>\" or \"saved:<id>\"} or {definition: {...}}, which need "
            "not be saved. Writes nothing. Each result is {report, name, definition, answer, "
            "error}; an answer has one panel PER CURRENCY -- never add panels together -- with "
            "series[] whose values line up with columns[]. spend is positive (a refund "
            "reduces it); amounts are integer minor units of the panel's currency. "
            "currency \"base\" converts every row on its own and says so (converted, "
            "rates_used, not_converted, rates_status). missing_months are months nobody "
            "imported, not months without spending. unresolved lists ids in the filters that "
            "were deleted; excluded counts the rows a flow report leaves out."
        ),
        returns="{results[]}",
        scope="read",
    ),
    ManifestEndpoint(
        method="POST",
        path=f"{_PATH}/behind",
        says=(
            "The rows behind one figure of a report: {report or definition, currency, series, "
            "column}, with the panel's currency, a series' key and one of the columns (leave "
            "either out for the total). figure is the figure as shown; total is what the rows "
            "add up to in the ledger's signs. For a balance, balances[] says what each "
            "account held and entries are that month's rows. Capped at 500 rows, and says so."
        ),
        returns=(
            "{figure_minor, figure, total_minor, total, currency, converted, count, capped, "
            "entries[], balances[], register_filter}"
        ),
        scope="read",
    ),
    ManifestEndpoint(
        method="POST",
        path=f"{_PATH}/saved",
        says=(
            "Save a report for the household to open: {name, definition}. One act, one undo. "
            "A definition that does not validate is refused (422) with every problem; a name "
            "already taken is refused (409)."
        ),
        returns="{batch_id, report}",
        scope="write",
    ),
    ManifestEndpoint(
        method="PATCH",
        path=f"{_PATH}/saved/{{report_id}}",
        says=(
            "Save over a report: {revision, name?, definition?}, with the revision you read. "
            "If somebody saved it since, it is refused (409): read it again. One act, one "
            "undo. No key deletes a report."
        ),
        returns="{batch_id, report}",
        scope="write",
    ),
    ManifestEndpoint(
        method="GET",
        path=f"{_PATH}/recurring",
        says=(
            "Payments that keep a rhythm, detected from the rows by payee and by the days "
            "between them. Nothing is stored and a guess can be wrong. typical_minor and "
            "year_minor are negative for a payment; years[] adds up a year of the running "
            "ones PER CURRENCY. expected[] is inferred from streams[] alone, with estimated "
            "dates and amounts: never call it scheduled."
        ),
        returns="{streams[], years[], expected[], until}",
        scope="read",
    ),
    ManifestEndpoint(
        method="GET",
        path=f"{_PATH}/health",
        says=(
            "How far the other reports can be trusted, per account: months with no rows "
            "(missing, which is not zero), the last import, the last reconciled statement, "
            "uncleared and cleared counts, the share of spending with a receipt between since "
            "and until (this year by default), and what has no category. imports[] is what "
            "became of each statement's lines."
        ),
        returns="{today, since, until, accounts[], imports[]}",
        scope="read",
    ),
]

agent_api.ENDPOINTS.extend(ENDPOINTS)
