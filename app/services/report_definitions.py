"""What a report may ask, as one small validated document (#511).

A saved report is a **question, never figures**: what to measure, for each
what, split by what, over which dates, in which currency, filtered how, drawn
as what. A dashboard is an ordered list of reports with a width each. Both are
JSON documents with a ``schema_version``, and this module is everything that
is true of them without looking at a ledger row:

- **The catalogue** (:data:`SHAPES`): every combination the engine answers and
  the views each may be drawn as. It is an allow-list. A definition names keys
  out of it and literal values, so no column name, expression or SQL ever
  comes from a client -- a person's browser, a file or an agent.
- **Validation** (:func:`validate`), the one gate for a saved report, an
  unsaved run, an import and an agent alike. A problem is a list of
  ``(path, code, values)``, so a program can correct itself from the answer.
- **Upgrades** (:data:`UPGRADES`), applied when a stored document is read, so
  a report saved by an old release still opens on a new one.
- **The built-in reports and the default dashboard**, as templates in code.
  There is no seeded row: "Reset to default" deletes the household's copy.

What the figures are is `report_engine.py`'s job.
"""

from __future__ import annotations

import copy
import json
import re
from collections.abc import Callable
from dataclasses import dataclass
from datetime import date as Date

from ..errors import ValidationError

#: The version this release writes. A stored document with an older one is
#: brought up to it by :func:`upgrade`; a newer one is refused.
SCHEMA_VERSION = 1

#: A version-n document in, a version-n+1 document out, for every n below
#: :data:`SCHEMA_VERSION`. Empty at version 1. An entry is never edited once
#: released: it is how a report somebody saved years ago is read.
UPGRADES: dict[int, Callable[[dict], dict]] = {}

MEASURES = ("spend", "income", "net", "flow", "balance")
DIMENSIONS = ("month", "category", "group", "payee", "account", "day")
SPLITS = ("group", "category", "account")
VIEWS = ("bars", "stacked", "line", "number", "count", "table", "sparklines", "calendar")
PRESETS = ("latest_3", "latest_6", "latest_12", "latest_24", "this_year", "last_year", "all")
CLEARED = ("uncleared", "cleared", "reconciled")

#: Every question the engine answers: ``(measure, by, split) -> views``, the
#: first view being the one a definition that names none gets.
#:
#: Written out rather than generated, because the gaps are the point: a
#: balance has no category, income less spending has no payee worth a bar,
#: and each entry here has a test that asserts its figures.
SHAPES: dict[tuple[str, str, str | None], tuple[str, ...]] = {
    ("flow", "month", None): ("bars", "number", "table"),
    ("net", "month", None): ("bars", "line", "number", "table"),
    ("net", "account", None): ("table",),
    ("balance", "month", None): ("line", "number", "table"),
    ("balance", "month", "account"): ("line", "table"),
    **{
        (measure, *shape): views
        for measure in ("spend", "income")
        for shape, views in {
            ("month", None): ("bars", "line", "number", "count", "table"),
            ("month", "group"): ("stacked", "line", "sparklines", "table"),
            ("month", "category"): ("stacked", "line", "sparklines", "table"),
            ("month", "account"): ("stacked", "line", "table"),
            ("category", None): ("bars", "table"),
            ("group", None): ("bars", "table"),
            ("payee", None): ("bars", "table"),
            ("account", None): ("bars", "table"),
            ("day", None): ("calendar", "table"),
        }.items()
    },
}

#: Filters a balance cannot carry: it is the sum of everything that ever
#: touched the account, and a balance of some of it is not a balance.
FLOW_ONLY_FILTERS = ("categories", "payees", "cleared")

#: A calendar draws one cell per day and a day report one row per day.
MAX_DAYS = 731
MAX_TILES = 24
MAX_SPAN = 4
#: More ids than any household has accounts, categories or payees to tick.
MAX_IDS = 2000
#: A definition is a few hundred bytes. This is a guard against the wrong file.
MAX_FILE_BYTES = 64 * 1024
NAME_LENGTH = 120

_ID = re.compile(r"^[\w-]{1,64}$")
_CURRENCY = re.compile(r"^[A-Z]{3}$")
_DAY = re.compile(r"^\d{4}-\d{2}-\d{2}$")
TILE_REF = re.compile(r"^(builtin:[a-z0-9-]{1,40}|saved:[\w-]{1,64})$")


@dataclass(frozen=True, slots=True)
class Problem:
    """One thing wrong with a document, where, and the values it may be."""

    path: str
    code: str
    allowed: tuple[str, ...] = ()
    line: int | None = None


def invalid(problems: list[Problem]) -> ValidationError:
    """The refusal of a definition that cannot be used, with every problem.

    ``fields`` is sent beside ``detail``: a program that wrote the definition
    corrects itself from the whole list in one go, and the sentence names only
    the first.
    """
    first = problems[0]
    refusal = ValidationError(
        f"this report definition cannot be used ({first.path or 'the document'}: {first.code})",
        code="report.definition_invalid",
        params={"path": first.path, "problem": first.code},
    )
    refusal.fields = {
        "problems": [
            {"path": one.path, "problem": one.code, "allowed": list(one.allowed), "line": one.line}
            for one in problems
        ]
    }
    return refusal


# --------------------------------------------------------------------------- #
# Reading a document
# --------------------------------------------------------------------------- #


def upgrade(document: dict) -> dict:
    """A stored document, brought up to this release's version."""
    document = copy.deepcopy(document)
    version = document.get("schema_version")
    while isinstance(version, int) and version in UPGRADES:
        document = UPGRADES[version](document)
        version += 1
        document["schema_version"] = version
    return document


class _Reader:
    """Walks a document, noting problems rather than stopping at the first."""

    def __init__(self) -> None:
        self.problems: list[Problem] = []

    def wrong(self, path: str, code: str, allowed: tuple[str, ...] = ()) -> None:
        self.problems.append(Problem(path, code, allowed))

    def mapping(self, value: object, path: str, known: tuple[str, ...]) -> dict:
        if not isinstance(value, dict):
            self.wrong(path, "not_an_object")
            return {}
        for key in value:
            if key not in known:
                self.wrong(f"{path}.{key}" if path else str(key), "unknown_key", known)
        return value

    def choice(self, value: object, path: str, allowed: tuple[str, ...], default: str | None = None):
        if value is None and default is not None:
            return default
        if not isinstance(value, str) or value not in allowed:
            self.wrong(path, "not_one_of", allowed)
            return default
        return value

    def ids(self, value: object, path: str) -> list[str] | None:
        """A list of ids, or None for no filter. Order and repeats carry nothing."""
        if value is None:
            return None
        if not isinstance(value, list) or not all(
            isinstance(one, str) and _ID.match(one) for one in value
        ):
            self.wrong(path, "not_a_list_of_ids")
            return None
        if len(value) > MAX_IDS:
            self.wrong(path, "too_many")
            return None
        return sorted(set(value))

    def day(self, value: object, path: str) -> str | None:
        if value is None:
            return None
        if isinstance(value, str) and _DAY.match(value):
            try:
                Date.fromisoformat(value)
                return value
            except ValueError:
                pass
        self.wrong(path, "not_a_date")
        return None


def validate(document: object) -> dict:
    """The document in its one canonical form, or the refusal
    :func:`invalid` builds.

    Canonical -- every key present, defaults filled, ids sorted -- so that two
    documents asking the same question are equal, which is what "Not saved"
    in the builder and "no change" on a save are decided by.
    """
    if not isinstance(document, dict):
        raise invalid([Problem("", "not_an_object")])
    version = document.get("schema_version")
    if not isinstance(version, int) or isinstance(version, bool) or version < 1:
        raise invalid([Problem("schema_version", "not_a_version")])
    document = upgrade(document)
    if document["schema_version"] != SCHEMA_VERSION:
        raise invalid([Problem("schema_version", "from_a_newer_release")])
    read = _Reader()
    kind = read.choice(document.get("kind"), "kind", ("report", "dashboard"), "report")
    clean = _report(read, document) if kind == "report" else _dashboard(read, document)
    if read.problems:
        raise invalid(read.problems)
    return clean


def _report(read: _Reader, document: dict) -> dict:
    read.mapping(
        document,
        "",
        ("schema_version", "kind", "measure", "by", "split", "range", "currency", "view", "filters"),
    )
    measure = read.choice(document.get("measure"), "measure", MEASURES)
    by = read.choice(document.get("by"), "by", DIMENSIONS, "month")
    split = document.get("split")
    if split is not None:
        split = read.choice(split, "split", SPLITS)
    views: tuple[str, ...] = ()
    if not read.problems:
        dimensions = tuple(dict.fromkeys(b for m, b, _ in SHAPES if m == measure))
        if by not in dimensions:
            read.wrong("by", "not_with_this_measure", dimensions)
        elif (measure, by, split) not in SHAPES:
            read.wrong(
                "split",
                "not_with_this_measure",
                tuple(s for m, b, s in SHAPES if (m, b) == (measure, by) and s),
            )
        else:
            views = SHAPES[(measure, by, split)]
    view = document.get("view")
    if views:
        view = read.choice(view, "view", views, views[0])

    window = _range(read, document.get("range"), by)

    currency = document.get("currency", "split")
    if currency not in ("split", "base") and not (
        isinstance(currency, str) and _CURRENCY.match(currency)
    ):
        read.wrong("currency", "not_a_currency", ("split", "base"))

    asked = document.get("filters") or {}
    asked = read.mapping(asked, "filters", ("accounts", "categories", "payees", "cleared"))
    filters = {
        "accounts": read.ids(asked.get("accounts"), "filters.accounts"),
        "categories": _categories(read, asked.get("categories")),
        "payees": read.ids(asked.get("payees"), "filters.payees"),
        "cleared": (
            None
            if asked.get("cleared") is None
            else read.choice(asked.get("cleared"), "filters.cleared", CLEARED)
        ),
    }
    if measure == "balance":
        for name in FLOW_ONLY_FILTERS:
            if filters[name] is not None:
                read.wrong(f"filters.{name}", "not_for_a_balance")
    return {
        "schema_version": SCHEMA_VERSION,
        "kind": "report",
        "measure": measure,
        "by": by,
        "split": split,
        "range": window,
        "currency": currency,
        "view": view,
        "filters": filters,
    }


def _range(read: _Reader, value: object, by: str) -> dict:
    if value is None:
        value = {"preset": "latest_12"}
    value = read.mapping(value, "range", ("preset", "since", "until"))
    preset = value.get("preset")
    if preset is not None:
        if value.get("since") or value.get("until"):
            read.wrong("range", "preset_or_dates")
        preset = read.choice(preset, "range.preset", PRESETS)
        if by == "day" and preset == "all":
            read.wrong("range.preset", "too_long_by_day")
        return {"preset": preset}
    since = read.day(value.get("since"), "range.since")
    until = read.day(value.get("until"), "range.until")
    if since is None or until is None:
        if not any(one.path.startswith("range") for one in read.problems):
            read.wrong("range", "needs_two_dates", PRESETS)
    elif since > until:
        read.wrong("range", "ends_before_it_starts")
    elif by == "day" and (Date.fromisoformat(until) - Date.fromisoformat(since)).days >= MAX_DAYS:
        read.wrong("range", "too_long_by_day")
    return {"since": since, "until": until}


def _categories(read: _Reader, value: object) -> dict | None:
    """Which categories: whole groups, single ones, and the rows with none.

    A group is kept as the group rather than as the categories in it, so a
    category added to it next month is in the report without anybody editing
    the report. "Uncategorised" is a slice like any other but not an id, so it
    is its own key.
    """
    if value is None:
        return None
    value = read.mapping(value, "filters.categories", ("groups", "ids", "uncategorised"))
    uncategorised = value.get("uncategorised", False)
    if not isinstance(uncategorised, bool):
        read.wrong("filters.categories.uncategorised", "not_true_or_false")
    return {
        "groups": read.ids(value.get("groups"), "filters.categories.groups") or [],
        "ids": read.ids(value.get("ids"), "filters.categories.ids") or [],
        "uncategorised": uncategorised,
    }


def _dashboard(read: _Reader, document: dict) -> dict:
    read.mapping(document, "", ("schema_version", "kind", "tiles"))
    tiles = document.get("tiles")
    clean: list[dict] = []
    if not isinstance(tiles, list):
        read.wrong("tiles", "not_a_list")
        tiles = []
    if len(tiles) > MAX_TILES:
        read.wrong("tiles", "too_many")
        tiles = []
    for n, tile in enumerate(tiles):
        path = f"tiles[{n}]"
        tile = read.mapping(tile, path, ("report", "span"))
        report, span = tile.get("report"), tile.get("span", 2)
        if not isinstance(report, str) or not TILE_REF.match(report):
            read.wrong(f"{path}.report", "not_a_report")
        elif any(one["report"] == report for one in clean):
            read.wrong(f"{path}.report", "twice")
        if isinstance(span, bool) or not isinstance(span, int) or not 1 <= span <= MAX_SPAN:
            read.wrong(f"{path}.span", "not_a_width", tuple(str(n) for n in range(1, MAX_SPAN + 1)))
        clean.append({"report": report, "span": span})
    return {"schema_version": SCHEMA_VERSION, "kind": "dashboard", "tiles": clean}


# --------------------------------------------------------------------------- #
# Files
# --------------------------------------------------------------------------- #

#: What an exported file says it is, and the version of the file's envelope.
FILE_KEY = "spend_tracker_report"
FILE_VERSION = 1


def as_file(name: str, definition: dict) -> bytes:
    """A report as a file. The question only: no figure, and no household."""
    return (
        json.dumps(
            {FILE_KEY: FILE_VERSION, "name": name, "definition": definition},
            indent=2,
            ensure_ascii=False,
        )
        + "\n"
    ).encode()


def parse_text(text: str) -> tuple[str | None, object]:
    """``(name, document)`` out of a file's text, or a bare definition's.

    A syntax error names its line, which is what a person who edited the file
    by hand needs; everything past the syntax is :func:`validate`'s.
    """
    try:
        loaded = json.loads(text)
    except json.JSONDecodeError as exc:
        raise invalid([Problem("", "not_json", line=exc.lineno)]) from None
    except RecursionError:
        raise invalid([Problem("", "not_json", line=1)]) from None
    if isinstance(loaded, dict) and FILE_KEY in loaded:
        if loaded[FILE_KEY] != FILE_VERSION:
            raise invalid([Problem(FILE_KEY, "from_a_newer_release")])
        name = loaded.get("name")
        return (name if isinstance(name, str) else None), loaded.get("definition")
    return None, loaded


def line_of(text: str, path: str) -> int | None:
    """The line a problem's key is written on, for a file somebody is editing.

    Found by the keys' own order in the text, so it is right for a document
    laid out as people lay them out and at worst points at an earlier key of
    the same name. ``None`` for a key that is missing, which is on no line.
    """
    at = 0
    for part in re.findall(r"[^.\[\]]+", path):
        if part.isdigit():
            continue
        found = re.compile(rf'"{re.escape(part)}"\s*:').search(text, at)
        if found is None:
            return None
        at = found.start()
    return text.count("\n", 0, at) + 1 if path else None


def without_ids(definition: dict) -> tuple[dict, list[str]]:
    """A definition with no ids in it, and which filters that removed.

    Ids are one household's. Carried into another they would match nothing,
    and an account filter that matches nothing is an empty report -- so an
    import drops the filter, says so, and shows everything (decided
    2026-12-24). "Uncategorised" on its own names no id and is kept.
    """
    definition = copy.deepcopy(definition)
    removed = []
    if definition.get("kind") != "report":
        return definition, removed
    filters = definition["filters"]
    for name in ("accounts", "payees"):
        if filters[name] is not None:
            filters[name] = None
            removed.append(name)
    chosen = filters["categories"]
    if chosen and (chosen["groups"] or chosen["ids"]):
        filters["categories"] = None
        removed.append("categories")
    return definition, removed


# --------------------------------------------------------------------------- #
# Built in
# --------------------------------------------------------------------------- #


def _built(measure: str, view: str, **rest) -> dict:
    return validate(
        {"schema_version": SCHEMA_VERSION, "kind": "report", "measure": measure, "view": view, **rest}
    )


#: The reports every household has. The client owns their names, in every
#: language; the keys are what a dashboard tile and an agent refer to.
BUILT_IN: dict[str, dict] = {
    "net-position": _built("balance", "number", range={"preset": "this_year"}),
    "uncategorised": _built(
        "spend",
        "count",
        range={"preset": "all"},
        filters={"categories": {"uncategorised": True}},
    ),
    "cash-flow": _built("flow", "bars"),
    "spending-by-category": _built("spend", "bars", by="category"),
    "balance-over-time": _built("balance", "line", split="account"),
    "category-mix": _built("spend", "stacked", split="group"),
    "spending-by-payee": _built("spend", "table", by="payee"),
    "group-trends": _built("spend", "sparklines", split="group"),
    "spend-calendar": _built("spend", "calendar", by="day", range={"preset": "latest_6"}),
}

#: What the dashboard shows until a household arranges its own.
DEFAULT_DASHBOARD = validate(
    {
        "schema_version": SCHEMA_VERSION,
        "kind": "dashboard",
        "tiles": [
            {"report": "builtin:net-position", "span": 2},
            {"report": "builtin:uncategorised", "span": 2},
            {"report": "builtin:cash-flow", "span": 4},
            {"report": "builtin:spending-by-category", "span": 2},
            {"report": "builtin:balance-over-time", "span": 2},
            {"report": "builtin:group-trends", "span": 4},
            {"report": "builtin:spend-calendar", "span": 4},
        ],
    }
)


# --------------------------------------------------------------------------- #
# Describing itself
# --------------------------------------------------------------------------- #


def catalogue() -> dict:
    """What can be asked, for a screen building menus and for an agent."""
    return {
        "schema_version": SCHEMA_VERSION,
        "measures": list(MEASURES),
        "dimensions": list(DIMENSIONS),
        "ranges": list(PRESETS),
        "cleared": list(CLEARED),
        "shapes": [
            {"measure": measure, "by": by, "split": split, "views": list(views)}
            for (measure, by, split), views in SHAPES.items()
        ],
        "limits": {
            "tiles": MAX_TILES,
            "span": MAX_SPAN,
            "days": MAX_DAYS,
        },
    }


def json_schema() -> dict:
    """The document's JSON Schema. The shapes are in it, so a writer that
    honours the schema cannot name a combination the engine does not answer."""
    ids = {
        "type": ["array", "null"],
        "items": {"type": "string", "pattern": _ID.pattern},
        "maxItems": MAX_IDS,
    }
    report = {
        "type": "object",
        "additionalProperties": False,
        "required": ["schema_version", "measure"],
        "properties": {
            "schema_version": {"const": SCHEMA_VERSION},
            "kind": {"const": "report"},
            "measure": {"enum": list(MEASURES)},
            "by": {"enum": list(DIMENSIONS), "default": "month"},
            "split": {"enum": [*SPLITS, None], "default": None},
            "range": {
                "oneOf": [
                    {
                        "type": "object",
                        "additionalProperties": False,
                        "required": ["preset"],
                        "properties": {"preset": {"enum": list(PRESETS)}},
                    },
                    {
                        "type": "object",
                        "additionalProperties": False,
                        "required": ["since", "until"],
                        "properties": {
                            "since": {"type": "string", "format": "date"},
                            "until": {"type": "string", "format": "date"},
                        },
                    },
                ],
                "default": {"preset": "latest_12"},
            },
            "currency": {
                "description": "split: each currency on its own. base: every row converted "
                "into the household's base currency. Or one ISO code.",
                "anyOf": [
                    {"enum": ["split", "base"]},
                    {"type": "string", "pattern": _CURRENCY.pattern},
                ],
                "default": "split",
            },
            "view": {"enum": list(VIEWS)},
            "filters": {
                "type": "object",
                "additionalProperties": False,
                "properties": {
                    "accounts": ids,
                    "payees": ids,
                    "cleared": {"enum": [*CLEARED, None]},
                    "categories": {
                        "type": ["object", "null"],
                        "additionalProperties": False,
                        "properties": {
                            "groups": ids,
                            "ids": ids,
                            "uncategorised": {"type": "boolean"},
                        },
                    },
                },
            },
        },
        "anyOf": [
            {
                "properties": {
                    "measure": {"const": measure},
                    "by": {"const": by},
                    "split": {"const": split},
                    "view": {"enum": list(views)},
                },
                # What an absent key means: `by` is month, `split` is none.
                "required": [
                    *(["by"] if by != "month" else []),
                    *(["split"] if split is not None else []),
                ],
            }
            for (measure, by, split), views in SHAPES.items()
        ],
    }
    dashboard = {
        "type": "object",
        "additionalProperties": False,
        "required": ["schema_version", "kind", "tiles"],
        "properties": {
            "schema_version": {"const": SCHEMA_VERSION},
            "kind": {"const": "dashboard"},
            "tiles": {
                "type": "array",
                "maxItems": MAX_TILES,
                "items": {
                    "type": "object",
                    "additionalProperties": False,
                    "required": ["report"],
                    "properties": {
                        "report": {"type": "string", "pattern": TILE_REF.pattern},
                        "span": {"type": "integer", "minimum": 1, "maximum": MAX_SPAN},
                    },
                },
            },
        },
    }
    return {
        "$schema": "https://json-schema.org/draft/2020-12/schema",
        "title": "Report definition",
        "oneOf": [report, dashboard],
    }
