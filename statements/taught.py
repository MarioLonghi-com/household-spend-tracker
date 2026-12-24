"""A statement format a person taught, as data.

The sniffer guesses what a file is from its header words. When the guess is
wrong, or the bank is one nobody here has met, the person holding the file
can say how to read it -- this row is the header, this column is the date,
that one is money out -- and the answer is kept so the next file from that
bank needs nothing typed (#79).

What they said is a `Taught`: column names and a handful of choices. **It is
data, never code.** No pattern, expression or template in it is evaluated, so a
format file from a stranger is safe to load: the worst a hostile one can do is
read a file wrongly in a preview, where it is seen before anything is written.
`from_dict` refuses anything it does not know, bounds everything it keeps, and
is the only way one is built.

A format is found again by the file's **shape** -- its header row, accents and
case aside -- not by the account, so one serves every account at that bank.
`recognise` looks for that row in the file's first lines; the title block above
it may grow or shrink without the format noticing.

The sniffer still runs beside it. Its guess is what `Sniffed.differs` is
measured against, and what reads the file when no taught format fits.
"""

from __future__ import annotations

import dataclasses
import hashlib
import unicodedata
from collections.abc import Mapping, Sequence
from dataclasses import dataclass
from typing import Any

from . import sniffing

#: The version of the structure below. `migrate` brings an older one forward,
#: so a format saved before a field existed still reads when one is added.
VERSION = 1

#: What a column may be taught to be.
ROLES = (
    "date", "payee", "memo", "amount", "outflow", "inflow", "direction",
    "reference", "state", "currency", "fee", "balance", "product",
)
#: What a status word may be taught to mean.
MEANINGS = ("happened", "did_not_happen", "not_yet")

#: Bounds on what is kept. A statement has a dozen columns and a bank a
#: handful of status words; these are far past both, and exist so a format
#: file cannot be a megabyte of text that every import then carries.
MAX_COLUMNS = 200
MAX_TEXT = 200
MAX_WORDS = 50
#: How far down a file to look for a taught header row.
HEADER_SEARCH_ROWS = 40

#: The `Format` fields a disagreement with the sniffer is reported in.
_COMPARED = (
    "date_column", "payee_column", "memo_column", "amount_column", "outflow_column",
    "inflow_column", "date_format", "decimal_separator", "skip_rows",
)


class InvalidFormat(ValueError):
    """A taught format that cannot be used, and why.

    ``reason`` is a stable word for the caller to translate; ``field`` names
    what it is about. The message is English for a log or a terminal.
    """

    def __init__(self, reason: str, field: str = "", message: str = "") -> None:
        super().__init__(message or f"{reason}: {field}" if field else reason)
        self.reason = reason
        self.field = field


def normal(text: str) -> str:
    """A header as it is compared: accents, case and spacing aside.

    The same export arrives as "Lançamento" from one download and "LANCAMENTO"
    from a PDF of it; a shape that told those apart would forget a bank for a
    reason that has nothing to do with its layout.
    """
    folded = "".join(
        c for c in unicodedata.normalize("NFKD", text) if not unicodedata.combining(c)
    )
    return " ".join(folded.casefold().split())


def _trimmed(cells: Sequence[str]) -> list[str]:
    """Normalised cells with trailing empty ones dropped: a spreadsheet pads
    its header row with them, and how many is not the bank's layout."""
    out = [normal(cell) for cell in cells]
    while out and not out[-1]:
        out.pop()
    return out


def shape_of(headers: Sequence[str]) -> str:
    """What a header row is found again by, as a hex digest."""
    return hashlib.sha256("\x1f".join(_trimmed(headers)).encode("utf-8")).hexdigest()


@dataclass(frozen=True)
class Taught:
    """How to read one bank's export, as a person said it."""

    #: The header row as it was in the file the format was taught from.
    headers: tuple[str, ...]
    #: role -> header, for the roles this format uses. See `ROLES`.
    columns: Mapping[str, str]
    date_format: str
    decimal_separator: str
    #: The file writes spending as positive and money in as negative.
    invert_amounts: bool = False
    #: Values of the direction column that mean money out, and money in.
    direction_out: tuple[str, ...] = ()
    direction_in: tuple[str, ...] = ()
    #: meaning -> the status column's words for it, or None when the format
    #: leaves the built-in lists in charge.
    states: Mapping[str, tuple[str, ...]] | None = None

    @property
    def shape(self) -> str:
        return shape_of(self.headers)

    def to_dict(self) -> dict[str, Any]:
        """The structure `from_dict` reads, and the whole of a format file."""
        out: dict[str, Any] = {
            "version": VERSION,
            "headers": list(self.headers),
            "columns": {role: self.columns[role] for role in ROLES if role in self.columns},
            "date_format": self.date_format,
            "decimal_separator": self.decimal_separator,
            "invert_amounts": self.invert_amounts,
        }
        if "direction" in self.columns:
            out["direction"] = {"out": list(self.direction_out), "in": list(self.direction_in)}
        if self.states is not None:
            out["states"] = {meaning: list(self.states.get(meaning, ())) for meaning in MEANINGS}
        return out

    @classmethod
    def from_dict(cls, data: Any) -> Taught:
        """Build one from stored or uploaded data, or say why not.

        Closed: a key this does not know is refused rather than carried, which
        is what makes "a format holds no credentials and no statement rows"
        something a test can hold it to.
        """
        data = migrate(data)
        _only(data, {"version", "headers", "columns", "date_format", "decimal_separator",
                     "invert_amounts", "direction", "states"}, "format")

        headers = data.get("headers")
        if not isinstance(headers, list) or not 2 <= len(headers) <= MAX_COLUMNS:
            raise InvalidFormat("headers", "headers")
        headers = tuple(_text(h, "headers", allow_empty=True) for h in headers)

        columns = data.get("columns")
        if not isinstance(columns, dict):
            raise InvalidFormat("columns", "columns")
        _only(columns, set(ROLES), "columns")
        columns = {role: _text(name, role) for role, name in columns.items() if name is not None}
        for role, name in columns.items():
            if name not in headers:
                raise InvalidFormat("column_not_in_headers", role)
        if "date" not in columns:
            raise InvalidFormat("no_date", "date")
        split = "outflow" in columns or "inflow" in columns
        if ("amount" in columns) == split:
            # One signed column, or money out and money in. Both is two
            # answers to one question; neither is none.
            raise InvalidFormat("money_shape", "amount")
        if "direction" in columns and "amount" not in columns:
            raise InvalidFormat("money_shape", "direction")
        money = {columns[r] for r in ("amount", "outflow", "inflow") if r in columns}
        for role in ("date", "balance", "fee", "direction", "state", "currency"):
            if columns.get(role) in money:
                raise InvalidFormat("column_twice", role)

        date_format = data.get("date_format")
        if date_format not in sniffing.DATE_FORMATS:
            raise InvalidFormat("date_format", "date_format")
        separator = data.get("decimal_separator")
        if separator not in (".", ","):
            raise InvalidFormat("decimal_separator", "decimal_separator")
        invert = data.get("invert_amounts", False)
        if not isinstance(invert, bool):
            raise InvalidFormat("invert_amounts", "invert_amounts")

        direction_out: tuple[str, ...] = ()
        direction_in: tuple[str, ...] = ()
        direction = data.get("direction")
        if "direction" in columns:
            if not isinstance(direction, dict):
                raise InvalidFormat("direction", "direction")
            _only(direction, {"out", "in"}, "direction")
            direction_out = _words(direction.get("out"), "direction")
            direction_in = _words(direction.get("in"), "direction")
            if not direction_out:
                raise InvalidFormat("direction", "direction")
            if {normal(w) for w in direction_out} & {normal(w) for w in direction_in}:
                raise InvalidFormat("word_twice", "direction")
        elif direction is not None:
            raise InvalidFormat("direction", "direction")

        states: dict[str, tuple[str, ...]] | None = None
        raw_states = data.get("states")
        if raw_states is not None:
            if "state" not in columns or not isinstance(raw_states, dict):
                raise InvalidFormat("states", "states")
            _only(raw_states, set(MEANINGS), "states")
            states = {meaning: _words(raw_states.get(meaning), "states") for meaning in MEANINGS}
            seen: set[str] = set()
            for words in states.values():
                folded = {w.casefold() for w in words}
                if folded & seen:
                    raise InvalidFormat("word_twice", "states")
                seen |= folded

        return cls(
            headers=headers,
            columns=columns,
            date_format=date_format,
            decimal_separator=separator,
            invert_amounts=invert,
            direction_out=direction_out,
            direction_in=direction_in,
            states=states,
        )


def migrate(data: Any) -> dict[str, Any]:
    """Bring a stored format forward to `VERSION`.

    There is one version so far, so this only refuses what it cannot be: a
    structure from a newer build than this one. When `Taught` gains a field,
    the step that gives an older format its default goes here, and every
    saved format keeps reading.
    """
    if not isinstance(data, dict):
        raise InvalidFormat("not_a_format")
    version = data.get("version")
    if not isinstance(version, int) or isinstance(version, bool) or version < 1:
        raise InvalidFormat("version", "version")
    if version > VERSION:
        raise InvalidFormat("newer_version", "version")
    return data


def _only(data: dict, known: set[str], where: str) -> None:
    for key in data:
        if key not in known:
            raise InvalidFormat("unknown_field", f"{where}.{key}" if isinstance(key, str) else where)


def _text(value: Any, field: str, *, allow_empty: bool = False) -> str:
    if not isinstance(value, str) or len(value) > MAX_TEXT:
        raise InvalidFormat("text", field)
    value = value.strip()
    if not value and not allow_empty:
        raise InvalidFormat("text", field)
    return value


def _words(value: Any, field: str) -> tuple[str, ...]:
    if value is None:
        return ()
    if not isinstance(value, list) or len(value) > MAX_WORDS:
        raise InvalidFormat("words", field)
    return tuple(dict.fromkeys(_text(word, field, allow_empty=True) for word in value))


def locate(rows: Sequence[Sequence[str]], taught: Taught) -> int | None:
    """Which row of the file is this format's header, or None.

    Looked for rather than counted to: a bank's title block gains a line when
    the account gains a holder, and the table under it has not changed.
    """
    wanted = _trimmed(taught.headers)
    for index, row in enumerate(rows[:HEADER_SEARCH_ROWS]):
        if _trimmed(row) == wanted:
            return index
    return None


def drift(rows: Sequence[Sequence[str]], taught: Taught) -> tuple[list[str], list[str]]:
    """What changed between a format's header row and the nearest row here.

    Returns the headers that are gone and the ones that are new, by the names
    as written, for a preview to say when an account's own format no longer
    fits the file it was given.
    """
    wanted = {normal(h): h for h in taught.headers if normal(h)}
    best: Sequence[str] = ()
    best_overlap = 0
    for row in rows[:HEADER_SEARCH_ROWS]:
        overlap = len(wanted.keys() & {normal(cell) for cell in row})
        if overlap > best_overlap:
            best, best_overlap = row, overlap
    present = {normal(cell): cell.strip() for cell in best if normal(cell)}
    gone = [name for key, name in wanted.items() if key not in present]
    new = [name for key, name in present.items() if key not in wanted]
    return gone, new


def to_format(taught: Taught, base: sniffing.Format, header_row: int, headers: Sequence[str]) -> sniffing.Format:
    """The `Format` that reads a file this format's way.

    `base` gives what a taught format does not say -- the encoding and the
    delimiter, which are facts about the bytes and were not guessed wrongly.
    Column names are taken from the file's own header row, so a header the
    format knows as "Lançamento" is read from the cell that says "LANCAMENTO".
    """
    here = {normal(name): name.strip() for name in headers}

    def named(role: str) -> str | None:
        name = taught.columns.get(role)
        return here.get(normal(name), name) if name else None

    states = None
    if taught.states is not None:
        states = {
            meaning: frozenset(word.casefold() for word in taught.states.get(meaning, ()))
            for meaning in MEANINGS
        }
    return dataclasses.replace(
        base,
        date_column=named("date"),
        payee_column=named("payee"),
        memo_column=named("memo"),
        amount_column=named("amount"),
        outflow_column=named("outflow"),
        inflow_column=named("inflow"),
        state_column=named("state"),
        product_column=named("product"),
        currency_column=named("currency"),
        fee_column=named("fee"),
        balance_column=named("balance"),
        direction_column=named("direction"),
        direction_out=frozenset(word.casefold() for word in taught.direction_out),
        direction_in=frozenset(word.casefold() for word in taught.direction_in),
        reference_column=named("reference"),
        states=states,
        date_format=taught.date_format,
        decimal_separator=taught.decimal_separator,
        invert_amounts=taught.invert_amounts,
        skip_rows=header_row,
    )


#: The sniffer's warnings that are about the bytes rather than about which
#: column is which. They stay true however the columns are read; the rest
#: describe a guess a taught format has replaced.
_ABOUT_THE_BYTES = (
    sniffing.C1_CONTROLS,
    "some characters in this file could not be decoded; payee names may look wrong",
)


def table_of(table: bytes, fmt: sniffing.Format) -> list[list[str]]:
    """The file's rows as `parse` will count them."""
    text, _ = sniffing.decode(table)
    return sniffing.table_rows(text, fmt.delimiter)


def recognise(
    table: bytes,
    sniffed: sniffing.Sniffed,
    candidates: Sequence[Taught],
    *,
    expected: int | None = None,
) -> sniffing.Sniffed:
    """`sniffed`, read by the first taught format this file fits.

    Returned unchanged when none fits -- apart from `unmatched`, which says
    how `candidates[expected]` missed, when the caller expected one.
    """
    if sniffed.format.kind != "table":
        return sniffed
    rows = table_of(table, sniffed.format)
    for position, taught in enumerate(candidates):
        header_row = locate(rows, taught)
        if header_row is None:
            continue
        return applied(rows, sniffed, taught, header_row, position)
    if expected is not None and 0 <= expected < len(candidates):
        gone, new = drift(rows, candidates[expected])
        return dataclasses.replace(sniffed, unmatched=(expected, gone, new))
    return sniffed


def applied(
    rows: Sequence[Sequence[str]],
    sniffed: sniffing.Sniffed,
    taught: Taught,
    header_row: int,
    position: int | None = None,
) -> sniffing.Sniffed:
    """What `sniff` would have returned, had it known what `taught` says."""
    headers = [cell.strip() for cell in rows[header_row]]
    fmt = to_format(taught, sniffed.format, header_row, headers)
    body = [dict(zip(headers, row, strict=False)) for row in rows[header_row + 1 :]]
    differs = [
        name for name in _COMPARED if getattr(fmt, name) != getattr(sniffed.format, name)
    ]
    return sniffing.Sniffed(
        format=fmt,
        headers=headers,
        sample_rows=body[:5],
        row_count=len(body),
        warnings=[w for w in sniffed.warnings if w in _ABOUT_THE_BYTES],
        taught=position,
        differs=differs,
    )


# --------------------------------------------------------------------------- #
# Teaching: showing a person the file as it is, and what a format makes of it
# --------------------------------------------------------------------------- #

#: Rows of the raw table shown while teaching: enough to see past any title
#: block and into the transactions.
LESSON_ROWS = 40
#: Rows of the reading shown back.
LESSON_RESULT_ROWS = 25
#: Distinct values listed for a status or direction column.
LESSON_VALUES = MAX_WORDS


@dataclass(slots=True)
class Lesson:
    """A file laid open for teaching. Nothing here is a transaction yet."""

    #: The first rows exactly as the reader sees them, before any meaning.
    rows: list[list[str]]
    row_count: int
    #: Which of `rows` the reading below took as the header.
    header_row: int
    #: The format the reading used, as `Taught.to_dict` writes it: the
    #: sniffer's guess to start from, or what was sent, checked.
    spec: dict[str, Any]
    #: Why `spec` cannot be used as it stands, as `(reason, field)`; None when
    #: it can. A guess with no date column is a draft, not an error.
    invalid: tuple[str, str] | None
    #: Every date format that reads the date column, with one cell read each
    #: way so the choice is between two dates, not two patterns.
    date_formats: list[dict[str, Any]]
    #: Distinct values of the status and direction columns, most frequent
    #: first, each with how many rows carry it and what the built-in lists
    #: would make of it.
    state_values: list[dict[str, Any]]
    direction_values: list[dict[str, Any]]
    #: What the chosen columns themselves say about how they are written:
    #: ``date_format`` and ``decimal_separator``, each None when the columns
    #: do not settle it. The sniffer worked these out for the columns *it*
    #: picked; pointing at other columns asks the question again, and a
    #: separator carried over from the wrong column reads -8,40 as -840.
    suggested: dict[str, str | None]
    #: The first rows as this format reads them, and how the whole file fared.
    result: list[dict[str, Any]]
    readable: int
    problems: int
    warnings: list[str]


def draft(sniffed: sniffing.Sniffed) -> dict[str, Any]:
    """The sniffer's guess in a taught format's structure, to start from."""
    fmt = sniffed.format
    guessed = {
        "date": fmt.date_column, "payee": fmt.payee_column, "memo": fmt.memo_column,
        "amount": fmt.amount_column, "outflow": fmt.outflow_column, "inflow": fmt.inflow_column,
        "state": fmt.state_column, "currency": fmt.currency_column, "fee": fmt.fee_column,
        "balance": fmt.balance_column, "product": fmt.product_column,
    }
    return {
        "version": VERSION,
        "headers": list(sniffed.headers),
        "columns": {role: name for role, name in guessed.items() if name},
        "date_format": fmt.date_format,
        "decimal_separator": fmt.decimal_separator,
        "invert_amounts": False,
    }


def _counted(body: list[dict[str, str]], column: str | None) -> list[tuple[str, int]]:
    if not column:
        return []
    counts: dict[str, int] = {}
    for record in body:
        value = (record.get(column) or "").strip()
        if value:
            counts[value] = counts.get(value, 0) + 1
    return sorted(counts.items(), key=lambda item: (-item[1], item[0]))[:LESSON_VALUES]


def _date_formats(body: list[dict[str, str]], column: str | None) -> list[dict[str, Any]]:
    from datetime import datetime

    if not column:
        return []
    samples = [text for text in ((r.get(column) or "").strip() for r in body) if text][:200]
    found: list[dict[str, Any]] = []
    for pattern in sniffing.DATE_FORMATS:
        reads, example = 0, None
        for text in samples:
            try:
                when = datetime.strptime(text, pattern).date()
            except ValueError:
                continue
            reads += 1
            # The most telling cell is one whose day is past twelve: it reads
            # one way only. Failing that, the first.
            if example is None or (example[1].day <= 12 < when.day):
                example = (text, when)
        if example is not None:
            found.append(
                {"format": pattern, "reads": reads, "of": len(samples),
                 "text": example[0], "date": example[1].isoformat()}
            )
    best = max((one["reads"] for one in found), default=0)
    # Only the formats that read as many cells as the best one: a pattern
    # that reads three of two hundred is reading something else.
    return [one for one in found if one["reads"] == best]


def lesson(
    raw: bytes,
    spec: Any = None,
    *,
    header_row: int | None = None,
    decimal_preference: sniffing.DecimalPreference | None = None,
) -> Lesson:
    """Lay a file open: its rows, and what `spec` (or the guess) makes of them.

    ``header_row`` says which row a spec's header is, for a spec whose row
    appears more than once or whose person has just pointed at another one.
    Raises `UnreadableStatement` for a file that is not a table at all -- an
    OFX file states its own meaning and has nothing to teach.
    """
    from . import parsing
    from .errors import UnreadableStatement

    table = sniffing.as_table_bytes(raw)
    sniffed = sniffing.sniff(table, converted=True, decimal_preference=decimal_preference)
    if sniffed.format.kind != "table":
        raise UnreadableStatement(
            "this file says for itself what every field is, so there is nothing to teach"
        )
    rows = table_of(table, sniffed.format)
    if not rows:
        raise UnreadableStatement("this file has no rows")

    invalid: tuple[str, str] | None = None
    taught: Taught | None = None
    if spec is None:
        row = sniffed.format.skip_rows if header_row is None else header_row
        row = min(max(row, 0), len(rows) - 1)
        if row == sniffed.format.skip_rows:
            spec = draft(sniffed)
        else:
            # Another row is the header: nothing guessed about the old one
            # carries over, so the person starts from its names alone.
            spec = {**draft(sniffed), "headers": [c.strip() for c in rows[row]], "columns": {}}
    try:
        taught = Taught.from_dict(spec)
    except InvalidFormat as exc:
        invalid = (exc.reason, exc.field)

    spec_headers = spec.get("headers") if isinstance(spec, dict) else None
    if taught is not None:
        found = locate(rows, taught) if header_row is None else header_row
        if found is None or not 0 <= found < len(rows) or _trimmed(rows[found]) != _trimmed(taught.headers):
            invalid, taught = ("headers_not_in_file", "headers"), None
            found = None
        row = found if found is not None else sniffed.format.skip_rows
    elif header_row is not None:
        row = min(max(header_row, 0), len(rows) - 1)
    elif isinstance(spec_headers, list) and all(isinstance(h, str) for h in spec_headers):
        wanted = _trimmed(spec_headers)
        row = next(
            (i for i, cells in enumerate(rows[:HEADER_SEARCH_ROWS]) if _trimmed(cells) == wanted),
            sniffed.format.skip_rows,
        )
    else:
        row = sniffed.format.skip_rows
    row = min(row, len(rows) - 1)

    headers = [cell.strip() for cell in rows[row]]
    body = [dict(zip(headers, cells, strict=False)) for cells in rows[row + 1 :]]
    columns = spec.get("columns") if isinstance(spec, dict) else None
    columns = columns if isinstance(columns, dict) else {}

    def chosen(role: str) -> str | None:
        name = columns.get(role)
        return name.strip() if isinstance(name, str) and name.strip() in headers else None

    dates = _date_formats(body, chosen("date"))
    suggested: dict[str, str | None] = {"date_format": None, "decimal_separator": None}
    if dates:
        samples = [(r.get(chosen("date") or "") or "").strip() for r in body]
        guessed, _ = sniffing.guess_date_format([text for text in samples if text])
        offered = [one["format"] for one in dates]
        suggested["date_format"] = guessed if guessed in offered else offered[0]
    money = [name for name in (chosen("amount"), chosen("outflow"), chosen("inflow")) if name]
    if money:
        suggested["decimal_separator"], _ = sniffing.decide_decimal_separator(
            [str(r.get(name) or "") for r in body for name in money],
            decimal_preference,
            supporting=[
                str(r.get(name) or "")
                for name in (chosen("fee"), chosen("balance"))
                if name
                for r in body
            ],
        )

    result: list[dict[str, Any]] = []
    readable = problems = 0
    warnings: list[str] = []
    if taught is not None:
        read = applied(rows, sniffed, taught, row)
        warnings = list(read.warnings)
        for parsed in parsing.parse(table, read.format, converted=True):
            if parsed.problem:
                problems += 1
            else:
                readable += 1
            if len(result) < LESSON_RESULT_ROWS:
                result.append(
                    {
                        "line_no": parsed.line_no,
                        "date": parsed.when.isoformat() if parsed.when else None,
                        "amount": str(parsed.amount) if parsed.amount is not None else None,
                        "payee": parsed.payee,
                        "memo": parsed.memo,
                        "balance": str(parsed.balance) if parsed.balance is not None else None,
                        "currency": parsed.currency,
                        "problem": parsed.problem,
                    }
                )
        spec = taught.to_dict()

    return Lesson(
        rows=[list(cells) for cells in rows[:LESSON_ROWS]],
        row_count=len(rows),
        header_row=row,
        spec=spec if isinstance(spec, dict) else {},
        invalid=invalid,
        date_formats=dates,
        suggested=suggested,
        state_values=[
            {"value": value, "rows": count, "meaning": sniffing.state_meaning(value)}
            for value, count in _counted(body, chosen("state"))
        ],
        direction_values=[
            {"value": value, "rows": count} for value, count in _counted(body, chosen("direction"))
        ],
        result=result,
        readable=readable,
        problems=problems,
        warnings=warnings,
    )
