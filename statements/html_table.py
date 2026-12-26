"""Turning a web page's table into rows the table reader understands.

Some banks' "Excel" download is a web page named `.xls`. Excel opens it, so it
passes for a spreadsheet; inside, the statement is an ordinary `<table>` (#518).
This picks that table and writes it out as CSV, as `spreadsheet` does for a real
workbook. What a column means is still decided in `sniffing`.

The page is only ever read. Nothing in it runs, and nothing it links to is
fetched.

The markup is walked here rather than by the standard library's `html.parser`,
which takes minutes on a tag that never closes, or raises, in every Python
3.12 before 3.12.12 -- the one the desktop apps are built with among them. A
statement needs seven tags and one pass, and each step below either moves
forward or stops.
"""

from __future__ import annotations

import codecs
import csv
import io
import logging
import re
from collections.abc import Callable
from html import unescape

from . import encodings
from .errors import UnreadableHtml
from .spreadsheet import MAX_CELLS, MAX_COLUMNS, MAX_ROWS

log = logging.getLogger(__name__)

#: How far in the page may start. Past any byte-order mark, comment or XML
#: prolog a bank puts in front of it.
_HEAD = 64 * 1024

#: What a page starts with. `<?xml` alone is not one: OFX 2.x starts that way.
_OPENS_A_PAGE = re.compile(
    r"<(?:!doctype\s+html|(?:html|head|body|meta|title|style|div|table)(?=[\s/>]))", re.I
)

#: Characters of cell text in all. A cell carried down by `rowspan` is written
#: once per row, so a small page can otherwise ask for gigabytes.
MAX_TEXT = 20_000_000

#: The rows `sniffing.find_header` looks at, so a table is not chosen for a
#: header row the sniffer would then never find.
_HEADER_ROWS = 15

_NO_TABLE = (
    "this file is a web page, and there is no statement table in it. It may be a sign-in or "
    "error page saved by mistake; download the statement from your bank again, or export it "
    "as CSV."
)
_TOO_LARGE = (
    "this file is a web page whose tables hold far more than a statement does. If the "
    "statement is in there, export it from your bank as CSV instead."
)

#: Ends a word: "<br>" between two lines of a payee is a space, not nothing.
_BREAKS = frozenset({"br", "p", "div", "li"})

#: An amount: digits with a decimal or thousands mark, and at most a sign and a
#: currency around them. Not a reference number, and not a date.
_FIGURE = re.compile(r"\D{0,5}\d{1,3}(?:[., ']?\d{3})*[.,]\d{2,3}\D{0,5}")

#: The declared charsets worth believing. A page can declare anything, and
#: Python's codecs include some that are not character sets at all.
_CHARSETS = re.compile(r"cp\d+|iso8859-\d+|koi8-[rut]|mac-\w+|shift_jis\w*|euc_\w+|big5\w*|gb\w+|tis-620")
_CHARSET = re.compile(rb"""<meta\b[^>]{0,500}?\bcharset\s*=\s*["']?\s*([\w.:-]{1,40})""", re.I)


def looks_like_html(raw: bytes) -> bool:
    """Is this a web page? Asked of the content, whatever the file is called."""
    encoding = encodings.bom_encoding(raw)
    head = raw[:_HEAD].decode(encoding, "ignore") if encoding else raw[:_HEAD].decode("latin-1")
    at = 3 if raw.startswith(codecs.BOM_UTF8) else 0
    while True:
        while at < len(head) and head[at].isspace():
            at += 1
        for start, end in (("<!--", "-->"), ("<?xml", "?>")):
            if head.startswith(start, at):
                closed = head.find(end, at)
                if closed < 0:
                    return False
                at = closed + len(end)
                break
        else:
            return _OPENS_A_PAGE.match(head, at) is not None


def _decode(raw: bytes) -> str:
    """The page as text: its mark, then strict UTF-8, then what it declares.

    The declaration comes after UTF-8 because it is often wrong -- a template
    says ISO-8859-1 while the server writes UTF-8 -- and accented text in
    another encoding practically never passes as UTF-8 by accident.
    """
    marked = encodings.bom_encoding(raw)
    if marked:
        return raw.decode(marked, "replace")
    try:
        return raw.decode("utf-8-sig")
    except UnicodeDecodeError:
        pass
    declared = _CHARSET.search(raw[:_HEAD])
    if declared:
        try:
            name = codecs.lookup(declared[1].decode("ascii")).name
            # A browser reads ISO-8859-1 as cp1252, and banks rely on it: that
            # is where the euro sign is.
            if name != "iso8859-1" and _CHARSETS.fullmatch(name):
                return raw.decode(name)
        except (LookupError, UnicodeDecodeError):
            log.debug("the page's declared charset does not read it", exc_info=True)
    return encodings.decode_cp1252(raw)


#: What can end a tag, or hide a ">" from it: a quoted value. A quote that is
#: never closed hides nothing.
_IN_TAG = re.compile(r"""=\s*(?:"[^"]*"|'[^']*')|>""")
_NAME = re.compile(r"/?[a-zA-Z][^\s/>]*")
_ATTRIBUTE = re.compile(r"""([^\s/=]+)\s*(?:=\s*("[^"]*"|'[^']*'|\S*))?""")
_COUNT = re.compile(r"""["']?\s*\+?(\d{1,9})""")
_RAW_ENDS = {
    name: re.compile(rf"</{name}(?=[\s/>])", re.I) for name in ("script", "style")
}


def _words(text: str) -> str:
    try:
        return unescape(text)
    except ValueError:
        # "&#" and thousands of digits: more than Python turns into a number.
        return text


def _spans(attributes: str) -> tuple[int, int]:
    """(columns, rows) a cell covers. The first of each wins, as in a browser."""
    found: dict[str, int] = {}
    for name, value in _ATTRIBUTE.findall(attributes):
        if name.lower() in ("colspan", "rowspan"):
            digits = _COUNT.match(value)
            found.setdefault(name.lower(), max(int(digits[1]), 1) if digits else 1)
    return min(found.get("colspan", 1), MAX_COLUMNS), min(found.get("rowspan", 1), MAX_ROWS)


class _Table:
    """One `<table>`, filled in as its tags arrive. Every closing tag but the
    table's own may be missing, so whatever opens next closes what was open."""

    def __init__(self) -> None:
        self.rows: list[list[str]] = []
        #: The row being read: column -> text, for the cells it has itself.
        self.own: dict[int, str] | None = None
        self.next = 0
        #: Cells an earlier row reaches down with: column -> (rows left, text).
        self.carried: dict[int, tuple[int, str]] = {}
        self.reaching: dict[int, tuple[int, str]] = {}
        #: The cell being read: its text so far, its column and its two spans.
        self.text: list[str] | None = None
        self.at = (0, 1, 1)

    def open_row(self) -> None:
        self.close_row()
        self.own, self.next, self.reaching = {}, 0, {}

    def open_cell(self, columns: int, rows: int) -> None:
        self.close_cell()
        if self.own is None:
            self.open_row()
        while self.next in self.carried:
            self.next += 1
        self.text, self.at = [], (self.next, columns, rows)
        self.next += columns

    def close_cell(self) -> None:
        if self.text is None or self.own is None:
            return
        text, self.text = " ".join("".join(self.text).split()), None
        column, columns, rows = self.at
        if text:
            # Padding past the edge is harmless -- a title is often given an
            # absurd colspan -- but words out there mean a real, huge table.
            if column >= MAX_COLUMNS:
                raise UnreadableHtml(_TOO_LARGE)
            self.own[column] = text
        if rows > 1:
            for reached in range(column, min(column + columns, MAX_COLUMNS)):
                self.reaching[reached] = (rows - 1, text if reached == column else "")

    def close_row(self) -> None:
        self.close_cell()
        if self.own is None:
            return
        own, self.own = self.own, None
        # A date spanning three rows is the date of all three. But where a row
        # brings no amount of its own it only continues the one above -- a
        # second line of description -- and repeating the date and the amount
        # there would invent a transaction. Labels are carried either way: a
        # header of two rows needs them.
        moves_money = any(len(text) <= 40 and _FIGURE.fullmatch(text) for text in own.values())
        cells = dict(own)
        for column, (_, text) in self.carried.items():
            if text and (moves_money or not any(char.isdigit() for char in text)):
                cells.setdefault(column, text)
        left = {column: (rows - 1, text) for column, (rows, text) in self.carried.items() if rows > 1}
        self.carried = left | self.reaching
        self.rows.append([cells.get(at, "") for at in range(max(cells) + 1)] if cells else [])


class _Tables:
    """Every table in the page, nested ones kept apart from what holds them."""

    def __init__(self) -> None:
        self.tables: list[_Table] = []
        self.open: list[_Table] = []
        self.rows = self.cells = self.characters = 0

    def read(self, page: str) -> list[list[list[str]]]:
        """Each table's rows that hold something. One pass, left to right."""
        at = 0
        while (tag := page.find("<", at)) >= 0:
            self._say(page[at:tag])
            at = self._markup(page, tag)
            if at < 0:  # it never ends, so everything after it is inside it
                break
        else:
            self._say(page[at:])
        while self.open:
            self._close_row()
            self.open.pop()
        return [[row for row in table.rows if row] for table in self.tables]

    def _markup(self, page: str, at: int) -> int:
        """Act on what the "<" at `at` starts. Where reading goes on, or -1."""
        if page.startswith("<!--", at):
            end = page.find("-->", at + 4)
            return end + 3 if end >= 0 else -1
        if page.startswith(("<!", "<?"), at):
            return page.find(">", at) + 1 or -1
        named = _NAME.match(page, at + 1)
        if named is None:
            self._say("<")
            return at + 1
        end = named.end()
        while True:
            found = _IN_TAG.search(page, end)
            if found is None:
                return -1
            end = found.end()
            if found[0] == ">":
                break
        name = named[0].lower()
        if name in _RAW_ENDS:
            closed = _RAW_ENDS[name].search(page, end)
            return closed.start() if closed else -1
        self._tag(name, page[named.end() : end - 1])
        return end

    def _tag(self, name: str, attributes: str) -> None:
        if name == "table":
            table = _Table()
            self.tables.append(table)
            self.open.append(table)
        elif not self.open:
            return
        elif name in ("tr", "/tr", "/table"):
            self._close_row()
            if name == "tr":
                self.open[-1].open_row()
            elif name == "/table":
                self.open.pop()
        elif name in ("td", "th"):
            # `<td/>` is an empty cell, and opening it is enough: the next cell
            # closes it, and a page that writes `<td/>text` keeps its text.
            self.open[-1].open_cell(*_spans(attributes))
        elif name in ("/td", "/th"):
            self.open[-1].close_cell()
        elif name.removeprefix("/") in _BREAKS:
            self._say(" ")

    def _say(self, words: str) -> None:
        text = self.open[-1].text if self.open else None
        if text is not None and words:
            text.append(_words(words))

    def _close_row(self) -> None:
        table = self.open[-1]
        before = len(table.rows)
        table.close_row()
        for row in table.rows[before:]:
            self.rows += 1
            self.cells += len(row)
            self.characters += sum(map(len, row))
        # Checked while reading, not after: the point is not to hold it.
        if self.rows > MAX_ROWS or self.cells > MAX_CELLS or self.characters > MAX_TEXT:
            raise UnreadableHtml(_TOO_LARGE)


def _has_transactions(rows: list[list[str]]) -> bool:
    """Whether some row has two cells with a digit in them: a date and an
    amount, at the least. A sign-in form is a table too, and has none."""
    return any(sum(any(c.isdigit() for c in cell) for cell in row) >= 2 for row in rows)


def to_csv_bytes(raw: bytes, *, score_header: Callable[[list[str]], int]) -> bytes:
    """The statement table, as UTF-8 CSV.

    ``score_header`` says how much a row looks like a header, handed in as the
    PDF reader's is. The table with the best such row wins, and the longer of
    two that tie. A bank whose words score nothing still gets its longest
    table, because that is the one a person will want to teach.
    """
    best: tuple[int, int] | None = None
    chosen: list[list[str]] = []
    for rows in _Tables().read(_decode(raw)):
        score = max((score_header(row) for row in rows[:_HEADER_ROWS]), default=0)
        # Two matches is a date column and a money column, as for a PDF.
        if score < 2 and not _has_transactions(rows):
            continue
        if best is None or (score, len(rows)) > best:
            best, chosen = (score, len(rows)), rows
    if best is None:
        raise UnreadableHtml(_NO_TABLE)

    width = max(map(len, chosen))
    if len(chosen) * width > MAX_CELLS:
        raise UnreadableHtml(_TOO_LARGE)
    out = io.StringIO()
    writer = csv.writer(out, lineterminator="\n")
    for row in chosen:
        writer.writerow(row + [""] * (width - len(row)))
    return out.getvalue().encode("utf-8")
