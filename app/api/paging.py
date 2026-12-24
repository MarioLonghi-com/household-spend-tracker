"""The bound on a number a caller sends to SQLite as it stands."""

from __future__ import annotations

#: SQLite's largest INTEGER. An `offset` past it raised `OverflowError` while
#: the statement was being bound, which answered 500 for what is a 422.
MAX_INTEGER = 2**63 - 1
