"""Categories: what a transaction was for.

Classification, and only classification. There is no budget in this app and
there is not going to be one, so a category carries no assigned amount, no
target and no rollover. It answers "what was this?" so the register can be read
and, later, reported on.

The part worth attention is not the CRUD -- it is deciding a category *for* you,
which this module does in one of three ways depending on what the payee says.
Getting that wrong is quietly expensive: a wrong category on an import of two
hundred rows is two hundred corrections.
"""

from __future__ import annotations

import unicodedata
from collections import Counter

from sqlalchemy import func, select
from sqlalchemy.orm import Session

from .. import seed_words
from ..errors import Conflict, NotFound, ValidationError
from ..models import (
    Categorisation,
    Category,
    CategoryGroup,
    CategoryGroupRole,
    CategoryRole,
    Payee,
    SystemPayee,
    Transaction,
)

#: How many of a payee's recent transactions the history rule looks at. Three is
#: enough to outvote a one-off miscategorisation and short enough that
#: correcting a payee's category twice changes what happens next -- a longer
#: window would make the app feel like it was ignoring you.
HISTORY_DEPTH = 3

#: What a new household starts with. Taken from the previous build, minus
#: everything that existed to serve its budget: no "Credit Card Payments", no
#: "Internal", no "FX Difference", and no inflow group holding the money that
#: has not been assigned anywhere yet. Those are budget machinery, and a
#: category list that carries them is a budget with the arithmetic missing.
#:
#: In English. The tree itself, by message id, is `seed_words.TREE`, and
#: `seed_defaults` words it in the language it is asked for (#268).
DEFAULT_TREE: tuple[tuple[str, tuple[str, ...]], ...] = tuple(
    (seed_words.ENGLISH[group], tuple(seed_words.ENGLISH[one] for one in names))
    for group, names in seed_words.TREE
)


# --------------------------------------------------------------------------- #
# The list
# --------------------------------------------------------------------------- #


def seed_defaults(
    session: Session,
    household_id: str,
    *,
    locale: str | None = None,
    keep: set[str] | frozenset[str] | None = None,
) -> list[Category]:
    """Give a new household something to categorise with.

    An empty category list makes the feature look broken on the first screen
    somebody opens: every picker is empty and there is nothing to learn from.
    These are a starting point and every one of them can be renamed or archived.

    ``locale`` words them, and the household's "Opening balance" payee, in a
    language with reviewed translations; anything else is English, word by
    word (`seed_words.word`). The names are stored as ordinary names and the
    locale is stored nowhere: after this they are the household's own words.

    ``keep`` is the seed ids to make, groups and categories alike, from the
    first-run wizard's ticks (#458); None makes the whole tree, as before. A
    group is made when it is kept or any category under it is. The Income
    group and Reimbursements carry the roles the reports read, so a ``keep``
    leaving either out is refused (`setup.category_locked`).
    """
    if keep is not None:
        unknown = sorted(set(keep) - seed_words.TREE_IDS)
        if unknown:
            raise ValidationError(
                f"{unknown[0]!r} is not one of the starter categories",
                code="setup.category_unknown",
                params={"id": unknown[0]},
            )
        for required in seed_words.REQUIRED:
            if required not in keep:
                raise ValidationError(
                    "the Income group and Reimbursements stay: the reports rely on them",
                    code="setup.category_locked",
                )
    made: list[Category] = []
    for group_order, (group_id, every) in enumerate(seed_words.TREE):
        ids = every if keep is None else tuple(one for one in every if one in keep)
        if keep is not None and group_id not in keep and not ids:
            continue
        group = CategoryGroup(
            household_id=household_id,
            name=seed_words.word(group_id, locale),
            sort_order=group_order,
            # Marked rather than recognised later by its name (#372): the name
            # is in the household's language and theirs to change.
            role=CategoryGroupRole.income if group_id == seed_words.INCOME_GROUP else None,
        )
        session.add(group)
        session.flush()
        for order, message_id in enumerate(ids):
            category = Category(
                household_id=household_id,
                group_id=group.id,
                name=seed_words.word(message_id, locale),
                sort_order=order,
                role=(
                    CategoryRole.reimbursement
                    if message_id == seed_words.REIMBURSEMENT_CATEGORY
                    else None
                ),
            )
            session.add(category)
            made.append(category)
    session.flush()
    _seed_opening_balance_payee(session, household_id, locale)
    return made


def _seed_opening_balance_payee(session: Session, household_id: str, locale: str | None) -> None:
    """The "Opening balance" payee, in the household's language, made ahead of time.

    The payee is otherwise made when the first account is opened with a
    balance, and by then nothing knows which language the household was set up
    in -- no locale is stored. So a household seeded in another language gets
    it now, marked `system` like the one an account would make, and
    `accounts._write_opening_balance` uses the marked payee it finds.

    In English nothing is made here: the payee arrives with the first opening
    balance exactly as it always has.
    """
    name = seed_words.word(seed_words.OPENING_BALANCE, locale)
    if name == seed_words.ENGLISH[seed_words.OPENING_BALANCE]:
        return
    already = session.execute(
        select(Payee.id).where(
            Payee.household_id == household_id,
            Payee.system == SystemPayee.opening_balance,
        )
    ).first()
    if already is not None:
        return
    from . import payees as payee_service

    payee_service.get_or_create(
        session, household_id, name, system=SystemPayee.opening_balance
    )


def list_groups(session: Session, household_id: str) -> list[CategoryGroup]:
    return list(
        session.execute(
            select(CategoryGroup)
            .where(CategoryGroup.household_id == household_id)
            .order_by(CategoryGroup.sort_order, CategoryGroup.name)
        ).scalars()
    )


def list_categories(
    session: Session, household_id: str, *, include_archived: bool = False
) -> list[Category]:
    stmt = select(Category).where(Category.household_id == household_id)
    if not include_archived:
        stmt = stmt.where(Category.archived.is_(False))
    return list(session.execute(stmt.order_by(Category.sort_order, Category.name)).scalars())


def get_for_household(session: Session, category_id: str, household_id: str) -> Category:
    category = session.execute(
        select(Category).where(
            Category.id == category_id, Category.household_id == household_id
        )
    ).scalar_one_or_none()
    if category is None:
        raise NotFound("no such category", code="category.not_found")
    return category


def create_group(session: Session, household_id: str, name: str) -> CategoryGroup:
    clean = name.strip()
    if not clean:
        raise ValidationError("a group needs a name", code="category.group_needs_name")
    if _group_named(session, household_id, clean) is not None:
        raise Conflict(
            f"there is already a group called {clean!r}",
            code="category.group_name_taken",
            params={"name": clean},
        )

    highest = session.execute(
        select(func.coalesce(func.max(CategoryGroup.sort_order), -1)).where(
            CategoryGroup.household_id == household_id
        )
    ).scalar_one()
    group = CategoryGroup(household_id=household_id, name=clean, sort_order=highest + 1)
    session.add(group)
    session.flush()
    return group


def create_category(
    session: Session, household_id: str, *, group_id: str, name: str
) -> Category:
    clean = name.strip()
    if not clean:
        raise ValidationError("a category needs a name", code="category.needs_name")

    group = session.execute(
        select(CategoryGroup).where(
            CategoryGroup.id == group_id, CategoryGroup.household_id == household_id
        )
    ).scalar_one_or_none()
    if group is None:
        raise NotFound("no such category group", code="category.group_not_found")
    if _category_named(session, household_id, clean) is not None:
        raise Conflict(
            f"there is already a category called {clean!r}",
            code="category.name_taken",
            params={"name": clean},
        )

    highest = session.execute(
        select(func.coalesce(func.max(Category.sort_order), -1)).where(
            Category.group_id == group_id
        )
    ).scalar_one()
    category = Category(
        household_id=household_id, group_id=group.id, name=clean, sort_order=highest + 1
    )
    session.add(category)
    session.flush()
    return category


def create_category_in_group(
    session: Session,
    household_id: str,
    *,
    name: str,
    group_id: str | None = None,
    group_name: str | None = None,
) -> tuple[Category, CategoryGroup | None]:
    """A new category in a group named by id, or by name -- made if need be.

    For a caller that knows the group by what it is called rather than by id
    (an agent reading the manifest's ``full_name``): ``group_name`` uses the
    household's group of that name, matched without regard to case, and makes
    one only when there is none. Exactly one of the two is given.

    Returns the category, and the group when this call made it, so the caller
    can say so. Both through :func:`create_group` and :func:`create_category`,
    so the refusals are the screen's.
    """
    if (group_id is None) == (group_name is None):
        raise ValidationError(
            "name the group by group_id or by group_name, one of the two",
            code="category.group_by_id_or_name",
        )
    made: CategoryGroup | None = None
    if group_name is not None:
        found = _group_named(session, household_id, group_name.strip())
        if found is None:
            made = found = create_group(session, household_id, group_name)
        group_id = found.id
    category = create_category(session, household_id, group_id=group_id, name=name)
    return category, made


def update_category(
    session: Session,
    category: Category,
    *,
    name: str | None = None,
    group_id: str | None = None,
    archived: bool | None = None,
    sort_order: int | None = None,
) -> Category:
    if name is not None:
        clean = name.strip()
        if not clean:
            raise ValidationError("a category needs a name", code="category.needs_name")
        clash = _category_named(session, category.household_id, clean)
        if clash is not None and clash.id != category.id:
            raise Conflict(
                f"there is already a category called {clean!r}",
                code="category.name_taken",
                params={"name": clean},
            )
        category.name = clean

    if group_id is not None:
        group = session.execute(
            select(CategoryGroup).where(
                CategoryGroup.id == group_id,
                CategoryGroup.household_id == category.household_id,
            )
        ).scalar_one_or_none()
        if group is None:
            raise NotFound("no such category group", code="category.group_not_found")
        category.group_id = group.id

    if archived is not None:
        category.archived = archived
    if sort_order is not None:
        category.sort_order = sort_order
    return category


def rename_group(session: Session, group: CategoryGroup, name: str) -> CategoryGroup:
    clean = name.strip()
    if not clean:
        raise ValidationError("a group needs a name", code="category.group_needs_name")
    clash = _group_named(session, group.household_id, clean)
    if clash is not None and clash.id != group.id:
        raise Conflict(
            f"there is already a group called {clean!r}",
            code="category.group_name_taken",
            params={"name": clean},
        )
    group.name = clean
    return group


def set_group_role(
    session: Session, group: CategoryGroup, role: CategoryGroupRole | None
) -> CategoryGroup:
    """Give ``group`` the role, taking it from whichever group had it (#372).

    A move rather than a second marker: Income vs Expense reads the group
    carrying ``income`` as the income side, and one household has one. The
    group that loses it is an ordinary logged update in the caller's batch, so
    undo gives it back. ``None`` clears it, and the report then says the
    household has no Income group.
    """
    if role is not None:
        for other in session.execute(
            select(CategoryGroup).where(
                CategoryGroup.household_id == group.household_id,
                CategoryGroup.role == role,
                CategoryGroup.id != group.id,
            )
        ).scalars():
            other.role = None
    group.role = role
    return group


def set_category_role(
    session: Session, category: Category, role: CategoryRole | None
) -> Category:
    """Give ``category`` the role, taking it from whichever category had it (#372)."""
    if role is not None:
        for other in session.execute(
            select(Category).where(
                Category.household_id == category.household_id,
                Category.role == role,
                Category.id != category.id,
            )
        ).scalars():
            other.role = None
    category.role = role
    return category


def usage(session: Session, category_id: str) -> int:
    """How many transactions point at this category."""
    return session.execute(
        select(func.count()).select_from(Transaction).where(
            Transaction.category_id == category_id
        )
    ).scalar_one()


def delete_category(session: Session, category: Category) -> None:
    """Only if nothing is using it. Otherwise archive.

    Deleting a category in use would blank the category on every row that had
    it, which is a silent rewrite of what those transactions said they were.
    Archiving keeps them readable and takes it out of the pickers, which is what
    "I do not use this any more" actually means.
    """
    count = usage(session, category.id)
    if count:
        raise Conflict(
            f"{count} transaction{'s' if count != 1 else ''} "
            f"{'are' if count != 1 else 'is'} categorised as {category.name!r}. "
            "Archive it instead, and they keep their category.",
            code="category.in_use",
            params={"count": count, "name": category.name},
        )
    # `payees.default_category_id` is ON DELETE SET NULL, and nothing on
    # Category points back at payees, so the audit hook never saw the database
    # clear it: undo brought the category back and left every "always this
    # category" payee pointing at nothing (#97). Cleared here, through the
    # loaded rows and inside the caller's batch, each one is an ordinary
    # logged update that undo reverses.
    for payee in session.execute(
        select(Payee).where(
            Payee.household_id == category.household_id,
            Payee.default_category_id == category.id,
        )
    ).scalars():
        payee.default_category_id = None
    session.delete(category)


def delete_group(session: Session, group: CategoryGroup) -> None:
    """Only an empty group, and archived categories count as being in it.

    A hard delete, like every other: the row goes, and the batch the caller
    opened holds its before-image, so History's Undo is how it comes back
    (#184). No flag, no tombstone.

    Archived categories are counted because they still categorise rows; the
    screen hides them by default, which is why the refusal says so rather
    than leaving someone looking at a group that appears to be empty.
    """
    held = len(group.categories)
    if held:
        archived = sum(1 for one in group.categories if one.archived)
        hidden = f", {archived} of them archived" if archived else ""
        raise Conflict(
            "A group can only be deleted when there are no categories under it. "
            f"{group.name!r} still holds {held} categor{'ies' if held != 1 else 'y'}{hidden}. "
            "Move or delete them first.",
            code="category.group_not_empty",
            params={"name": group.name, "held": held, "archived": archived},
        )
    session.delete(group)


def _same_name(name: str) -> str:
    """The name without regard to case, or to how its accents are encoded.

    Case only: "Résumé" and "Resume" are two names. Compared in Python because
    SQLite's ``lower()`` knows A to Z and nothing else, so "Économie" was never
    found by its own name -- and the second one met the unique constraint
    instead of the sentence that says the name is taken.
    """
    return unicodedata.normalize("NFC", unicodedata.normalize("NFC", name).casefold())


def _named(session: Session, model, household_id: str, name: str):
    """The household's row of ``model`` by this name, the exact spelling first.

    Exact first because a ledger can already hold two names that differ only
    in the case of an accented letter, made before those were compared.
    """
    wanted = _same_name(name)
    found = [
        (one_id, one_name)
        for one_id, one_name in session.execute(
            select(model.id, model.name)
            .where(model.household_id == household_id)
            .order_by(model.sort_order, model.name)
        )
        if _same_name(one_name) == wanted
    ]
    if not found:
        return None
    chosen = next((one_id for one_id, one_name in found if one_name == name), found[0][0])
    return session.get(model, chosen)


def _group_named(session: Session, household_id: str, name: str) -> CategoryGroup | None:
    return _named(session, CategoryGroup, household_id, name)


def _category_named(session: Session, household_id: str, name: str) -> Category | None:
    return _named(session, Category, household_id, name)


def ensure(
    session: Session,
    household_id: str,
    name: str,
    *,
    group_name: str,
    group_role: CategoryGroupRole | None = None,
) -> Category:
    """The household's category by this name, made (and its group) if it has none.

    For categories the importer knows it needs -- *Interest income*, *Bank
    fees*, *Investments* -- rather than ones a person invented. Matched by name
    without regard to case, so a household that already made "Bank Fees" keeps
    using its own.

    ``group_role`` puts a new category in the group carrying that role, under
    whatever name the household gave it (#372), and only failing that in the
    group called ``group_name``. A group made here because neither exists is
    given the role, so interest is income on the report the day it arrives.
    """
    found = _category_named(session, household_id, name)
    if found is not None:
        return found
    group = None
    if group_role is not None:
        group = session.execute(
            select(CategoryGroup)
            .where(CategoryGroup.household_id == household_id, CategoryGroup.role == group_role)
            .order_by(CategoryGroup.sort_order, CategoryGroup.name)
            .limit(1)
        ).scalar_one_or_none()
    if group is None:
        group = _group_named(session, household_id, group_name)
    if group is None:
        group = CategoryGroup(
            household_id=household_id, name=group_name, sort_order=100, role=group_role
        )
        session.add(group)
        session.flush()
    category = Category(household_id=household_id, group_id=group.id, name=name, sort_order=100)
    session.add(category)
    session.flush()
    return category


# --------------------------------------------------------------------------- #
# Deciding a category for you
# --------------------------------------------------------------------------- #


def from_history(session: Session, payee_id: str, *, depth: int = HISTORY_DEPTH) -> Category | None:
    """What this payee's recent transactions were categorised as.

    The most common of the last few, ties going to the most recent. Two rules in
    one sentence, and both matter: *most common* is what makes one stray
    correction not redirect the payee, and *most recent wins a tie* is what
    makes a deliberate change take effect on the second one rather than never.

    Only categorised rows count toward the window. Counting the uncategorised
    ones would mean a payee whose last three rows are blank has "no history",
    when in fact it has plenty -- just further back.
    """
    recent = list(
        session.execute(
            select(Transaction.category_id)
            .where(
                Transaction.payee_id == payee_id,
                Transaction.category_id.is_not(None),
            )
            .order_by(Transaction.date.desc(), Transaction.created_at.desc())
            .limit(depth)
        ).scalars()
    )
    if not recent:
        return None

    counts = Counter(recent)
    best = max(counts.values())
    # `recent` is newest first, so the first tied id in it is the most recent.
    winner = next(one for one in recent if counts[one] == best)
    return session.get(Category, winner)


def decide(session: Session, payee: Payee | None) -> Category | None:
    """The category a new transaction for this payee should get.

    None is a real answer, not a failure: "do not categorise this payee" and
    "nothing to go on yet" both mean leave it blank and let a person choose.
    """
    if payee is None:
        return None
    if payee.categorisation is Categorisation.none:
        return None
    if payee.categorisation is Categorisation.fixed:
        category = payee.default_category
        # A fixed category that has been archived is no longer an answer.
        return None if category is None or category.archived else category

    category = from_history(session, payee.id)
    return None if category is not None and category.archived else category


def set_rule(
    session: Session,
    payee: Payee,
    *,
    mode: Categorisation | str,
    category_id: str | None = None,
) -> Payee:
    """How this payee should be categorised from now on."""
    chosen = Categorisation(mode)
    if chosen is Categorisation.fixed:
        if category_id:
            category = get_for_household(session, category_id, payee.household_id)
            if category.archived:
                raise ValidationError(
                    f"{category.name!r} is archived, so it cannot be a default",
                    code="category.archived_default",
                    params={"name": category.name},
                )
            payee.default_category_id = category.id
        elif payee.default_category_id is None:
            raise ValidationError(
                "choose the category to always use", code="category.choose_default"
            )
        # No category given but one already stored: switching back to "always
        # this one" means the one you picked before. Demanding it again would
        # make trying history for a week cost you the choice.
    payee.categorisation = chosen
    return payee
