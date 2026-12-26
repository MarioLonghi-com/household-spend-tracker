/**
 * The register.
 *
 * Quick entry is keyboard-first: date, payee, amount, Enter, and the cursor
 * goes back to the date with the date kept -- entering a statement by hand is a
 * run of rows on nearby days, so keeping it is right more often than clearing
 * it.
 */

import { Fragment, memo, useCallback, useEffect, useId, useMemo, useRef, useState } from "react";
import type { CSSProperties, ReactNode } from "react";
import { useInfiniteQuery, useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import type { QueryClient } from "@tanstack/react-query";
import { api } from "../lib/api";
import { summaryOf } from "../lib/historyWords";
import { equalParts, retype } from "../lib/splitting";
import { amountLookup, format, parse, toInput } from "../lib/money";
import { Actor, Dialog, Empty, Field, Hint, Panel, Problem, SortHeading } from "../components/bits";
import type { SortDirection, SortKey } from "../components/bits";
import { ALL_DATES, DateRange } from "../components/DateRange";
import type { Range } from "../components/DateRange";
import { GroupedPicker } from "../components/GroupedPicker";
import type { PickerGroup, Selection } from "../components/GroupedPicker";
import { Combobox } from "../components/Combobox";
import {
  Lightbox,
  MoreInfo,
  ReceiptDrop,
  ReceiptFrame,
  ReceiptMark,
  receiptsOf,
  sizeText,
} from "../components/Receipts";
import { useWindowed } from "../lib/useWindowed";
import { useSticky } from "../lib/sticky";
import { useDebounced } from "../lib/useDebounced";
import { MIN_WIDTH, tableWidth, useColumnWidths } from "../lib/columnWidths";
import { formatInstant, localToday } from "../lib/time";
import {
  REIMBURSEMENT_LABELS,
  WORK_PILLS,
  ageInDays,
  groupByPayment,
  workState,
} from "../lib/reimbursement";
import { accountGroups, type AccountGrouping } from "../components/accountGroups";
import { RowPicker } from "../components/RowPicker";
import { SplitBar } from "../components/SplitBar";
import { Transfer } from "./Transfer";
import type {
  Account,
  BulkEditResult,
  CategoryGroup,
  Change,
  Household,
  Payee,
  Receipt,
  RegisterPage,
  ReimbursementState,
  ReimbursementView,
  Transaction,
  TransactionOrigin,
} from "../lib/types";
import { plural, t } from "@lingui/core/macro";
import { Trans } from "@lingui/react/macro";
import { useLingui } from "@lingui/react";
import { amountLang, formatCount, formatDate } from "../lib/locale";
import { listText } from "../lib/locale";
import { HelpMark } from "../help/HelpMark";

/**
 * A register row, with the currency its amount is in.
 *
 * Declared here rather than in `lib/types.ts` because the field is the
 * register's own: `TransactionOut.currency` is what the server sends, and the
 * screen that draws one IN/OUT pair per currency is the one that needs it.
 * Optional, so a row from any other endpoint still types as a Transaction.
 */
type Row = Transaction & { currency?: string | null };
type RegisterRows = Omit<RegisterPage, "transactions"> & { transactions: Row[] };

/**
 * How many rows the register asks the server for at a time (#100).
 *
 * It used to ask for everything the filter matched, up to the API's ceiling of
 * 25,000, and hand the browser a few hundred at a time. Getting the rows was
 * cheap; carrying all of them was not -- every refresh after an edit fetched
 * and parsed the whole household again, and a long ledger is megabytes of
 * JSON. Five hundred is two of `useWindowed`'s steps: the first screenful
 * arrives with room to scroll, and reaching the end of what is here asks for
 * the next five hundred. Sorting stays on the server, so every page is in
 * the order the headings say.
 */
export const REGISTER_PAGE = 500;

/**
 * How far each next page reaches back over the rows already in hand (#341).
 *
 * Pages are asked for by offset, and an offset is a position, not a row: a
 * row another member deletes above the boundary between two page loads moves
 * every later row up one, and the row that sat at the boundary was on neither
 * page -- missing from the register, from "tick all shown" and from the sums
 * until something refreshed it. So the next page starts this many rows early,
 * the merge keeps each row once, and a page that shares none of those rows
 * with the ones in hand -- more deleted than this, between two loads -- says
 * the join cannot be trusted, and the register starts again from the top.
 */
export const PAGE_OVERLAP = 25;

/** Where a page starts, and the ids it should overlap with. */
type PageParam = { offset: number; tail: string[] };

/** A page as the register holds it: whether it joined up with the one before. */
type RegisterPageHeld = RegisterRows & { joined: boolean };

/**
 * Whether a page reaches back into the rows in hand (#341). A first page, an
 * empty one, and one asked for with nothing to overlap always do.
 */
export function joinsUp(page: { transactions: { id: string }[] }, tail: string[]): boolean {
  if (tail.length === 0 || page.transactions.length === 0) return true;
  const expected = new Set(tail);
  return page.transactions.some((row) => expected.has(row.id));
}

/** The next page's start, or undefined when everything the filter matched is in hand. */
export function nextPage(last: RegisterRows, lastParam: PageParam): PageParam | undefined {
  const end = lastParam.offset + last.transactions.length;
  if (last.transactions.length === 0 || end >= last.total) return undefined;
  // A later page no longer than the overlap moves nothing forward; asking
  // again would ask for the same rows for ever.
  if (lastParam.offset > 0 && last.transactions.length <= PAGE_OVERLAP) return undefined;
  return {
    offset: Math.max(end - PAGE_OVERLAP, 0),
    tail: last.transactions.slice(-PAGE_OVERLAP).map((row) => row.id),
  };
}

/**
 * What each cleared state is called on screen, as one letter.
 *
 * Three words in a column nobody reads word by word: "not yet", "cleared",
 * "locked" cost as much width as the payee and are scanned as shape rather
 * than as text. One letter is the same fact, the column narrows to it, and the
 * full sentence is on hover and in the accessible name -- the same bargain the
 * source column already makes one cell to the right.
 *
 * The third one is stored as `reconciled` and is not a reconciliation: there is
 * no closing balance to check against, no running difference and no
 * reconciled-through date, so nothing here has been proved against a statement.
 * What it actually does is lock the row -- against edits, against deletion,
 * against a transfer's other leg, and against being absorbed by an import -- so
 * that is what it is called, and the label describes the act rather than
 * claiming a reconciliation happened. Its letter is L for the same reason.
 *
 * The stored value keeps its name. Renaming it would mean rewriting the
 * before-images in the audit log, and those are the record of what the app did
 * at the time.
 */
// Getters, so each word is read in the language active when it is shown.
const CLEARED_PILLS: Record<Transaction["cleared"], { letter: string; word: string }> = {
  uncleared: {
    letter: "U",
    get word() {
      return t`Uncleared — the bank has not seen this yet`;
    },
  },
  cleared: {
    letter: "C",
    get word() {
      return t`Cleared — the bank has it`;
    },
  },
  reconciled: {
    letter: "L",
    get word() {
      return t`Locked — checked against the bank, and every change to it is refused`;
    },
  },
};

function Cleared({ state }: { state: Transaction["cleared"] }) {
  const { letter, word } = CLEARED_PILLS[state];
  return (
    <span className={`tag cleared-${letter}`} title={word} aria-label={word}>
      {letter}
    </span>
  );
}

/**
 * What a set of selected rows comes to, **per currency**.
 *
 * One line per currency and no grand total, because there is no rate anywhere
 * in this schema and a figure adding EUR to GBP would be a number with nothing
 * behind it. That is not a limitation of this function to be fixed later by
 * summing harder: `app/services/insights.py` says the same thing about every
 * response, and the income-and-expense report says it about every screen.
 *
 * Both halves stay **signed**: the ins positive, the outs negative. So the line
 * reads as the arithmetic it actually is -- `1,200.00 + -450.00 = 750.00` --
 * rather than as two magnitudes and a total that does not follow from them.
 *
 * Exported for its test. It is the one piece of this screen that is arithmetic
 * rather than layout, and arithmetic over money is worth pinning down.
 */
export type CurrencySum = {
  currency: string;
  /** Sum of the inflows among the selected rows. Zero or positive. */
  ins: number;
  /** Sum of the outflows. Zero or negative, so `ins + outs` is the net. */
  outs: number;
  net: number;
  count: number;
};

export function selectionSums<T extends { id: string; amount: number }>(
  rows: T[],
  selected: Set<string>,
  currencyOf: (row: T) => string,
  order: string[] = [],
): CurrencySum[] {
  const byCurrency = new Map<string, CurrencySum>();
  for (const row of rows) {
    if (!selected.has(row.id)) continue;
    const currency = currencyOf(row);
    const sum =
      byCurrency.get(currency) ??
      { currency, ins: 0, outs: 0, net: 0, count: 0 };
    if (row.amount > 0) sum.ins += row.amount;
    else sum.outs += row.amount;
    sum.net += row.amount;
    sum.count += 1;
    byCurrency.set(currency, sum);
  }
  // The currencies in the order the toggle shows them, so the sum lines and
  // the columns they are about run the same way down the screen.
  return [...byCurrency.values()].sort((a, b) => {
    const at = order.indexOf(a.currency);
    const bt = order.indexOf(b.currency);
    if (at !== bt) return (at < 0 ? order.length : at) - (bt < 0 ? order.length : bt);
    return a.currency.localeCompare(b.currency);
  });
}

/**
 * How a row got here, as one letter.
 *
 * It was two words spelled out inside the payee cell, which is the cell you
 * actually read -- "SAINSBURYS transfer imported" is three things competing for
 * one line. As its own column it is scannable down the page and sortable, and
 * an initial is enough once the column has a heading. The full word is on
 * hover and in the accessible name, so nothing is lost to someone who needs it.
 */
/**
 * The Source filter's choices, in the column's own order and words (#123).
 *
 * The values are the server's `RegisterSource`, which ranks a row exactly as
 * the letter does: a linked pair of imported rows is a transfer, not an import.
 */
const SOURCE_CHOICES: { value: string; label: string }[] = [
  {
    value: "transfer",
    get label() {
      return t({ message: "T — Transfers", comment: "Label on the Register screen" });
    },
  },
  {
    value: "split",
    get label() {
      return t`S — Split parts`;
    },
  },
  {
    value: "imported",
    get label() {
      return t({ message: "I — Imported", comment: "Label on the Register screen" });
    },
  },
  {
    value: "manual",
    get label() {
      return t`M — Entered by hand`;
    },
  },
];

/**
 * "1,234 transactions match the filters": the count in the reader's grouping,
 * as toLocaleString wrote it, in one sentence per case.
 */
function countText(count: number, filtered: boolean): string {
  const shown = formatCount(count);
  return filtered
    ? t({ message: plural(count, { one: `${shown} transaction matches the filters`, other: `${shown} transactions match the filters` }), comment: "Count above the Register's list when a filter is on" })
    : plural(count, { one: `${shown} transaction`, other: `${shown} transactions` });
}

function Source({ txn }: { txn: Transaction }) {
  const [initial, word] =
    txn.transfer_account_id !== null
      ? ["T", t`Transfer between your own accounts`]
      : txn.split_id
        ? ["S", t`One part of a split`]
        : txn.import_id
          ? // A one-time import's rows are imports too (#183): same letter, same
            // filter, and the side panel says which door they came in by.
            ["I", t`Imported from a statement or a one-time import`]
          : ["M", t`Entered by hand`];
  return (
    <span className={`tag source-${initial}`} title={word} aria-label={word}>
      {initial}
    </span>
  );
}

/**
 * One side of a transfer, as a mark in a column of its own (#143).
 *
 * The Source column says T for the same rows, and keeps saying it -- that
 * letter is one of four answers to "how did this row get here", and the
 * Source filter is built on it. This is the other question, "is this money
 * moving between my own accounts", asked at the left edge where the eye
 * starts a row, so a run of transfers reads as one down the page before the
 * payee has been read. Either link column counts, as in `isTransferLeg`.
 *
 * Nothing on any other row: an empty cell, not a dash. The column is there
 * for the layout's sake, not to say "not a transfer" three hundred times.
 */
function TransferMark({ txn, otherAccount }: { txn: Row; otherAccount?: string }) {
  if (!isTransferLeg(txn)) return null;
  const word = otherAccount
    ? t`Transfer — the other side is in ${otherAccount}`
    : t`Transfer between your own accounts`;
  return (
    <span className="transfer-mark" title={word} aria-label={word}>
      ⇄
    </span>
  );
}

/**
 * The Work expenses filter's choices, in the order a person reaches for them
 * (#reimbursements). `work` and `paid` bring each expense's payment along,
 * and the register groups the two together when either is on.
 */
const WORK_CHOICES: { value: ReimbursementView; label: string }[] = [
  {
    value: "work",
    get label() {
      return t`Work items and their repayments`;
    },
  },
  {
    value: "owed",
    get label() {
      return t`Not reimbursed yet`;
    },
  },
  {
    value: "paid",
    get label() {
      return t`Reimbursed, with the payment`;
    },
  },
  {
    value: "off",
    get label() {
      return t({ message: "Written off", comment: "Label on the Register screen: a work expense work will not pay; counted as your own spending. See GLOSSARY.md" });
    },
  },
];

/**
 * A work expense, as one letter at the right-hand end of the memo.
 *
 * No column of its own and no sort: a fact about the row that needs seeing
 * but not a heading. It sat beside the source letter until #143, and moved
 * to the memo because the memo is where a work expense is explained -- "taxi
 * to the client", "hotel, Lisbon" -- so the W and the words that justify it
 * are read together. The memo truncates to make room for it. The letter is
 * the same in all three states; the colour and, for anyone who cannot see
 * it, the words differ.
 */
export function WorkMark({ txn }: { txn: Pick<Transaction, "reimbursement" | "reimbursed_by_id"> }) {
  const state = workState(txn);
  if (state === "none") return null;
  const { className, word } = WORK_PILLS[state];
  return (
    <span className={className} title={word} aria-label={word}>
      W
    </span>
  );
}

/**
 * Where the register opens when another screen sends somebody to it.
 *
 * The Reimbursements report's "Show in Transactions", and a click on one of
 * its outstanding rows, land here with the Work expenses filter set and --
 * for the row -- that transaction's panel open. Read once, when the register
 * mounts; the shell forgets it as soon as anybody navigates from the menu, so
 * a filter somebody was sent to never comes back uninvited.
 *
 * Since the register remembers its filters (#143) that promise needs a second
 * half, which `useFilter` keeps: a preset is shown over the remembered
 * filters and is not written over them, so the menu brings back what the
 * person set rather than what the report did.
 */
export type RegisterPreset = {
  reimbursement?: ReimbursementView;
  /** Only these accounts, so the row in `open` is among the rows that arrive. */
  accounts?: string[];
  /** A transaction to open in the side panel once the rows arrive. */
  open?: string;
  /**
   * The rest of a link from a report's bubble (#401): the dates, categories
   * and currency the figure was made of. Absent is "no filter", as for
   * `accounts`; `categories: []` with `backlog` is "Needs a category" alone.
   */
  range?: Range;
  categories?: Selection;
  backlog?: boolean;
  currencies?: string[] | null;
  /** What the search box starts with: a report's payees, as quoted phrases. */
  search?: string;
  cleared?: Transaction["cleared"];
};

/**
 * Whether a row is one side of a transfer (#124).
 *
 * Either link column counts, the same test the server makes: a transfer is not
 * spending, so it has no category, and every place this screen offers one --
 * the cell, the panel, the bulk picker -- asks this first.
 */
export function isTransferLeg(txn: Pick<Transaction, "transfer_account_id" | "transfer_transaction_id">): boolean {
  return Boolean(txn.transfer_account_id || txn.transfer_transaction_id);
}

/**
 * Put a saved row into every register list already in the cache (#29).
 *
 * The panel saves on blur and stays open, and the register behind it is only
 * invalidated: until that refetch lands, the cached row is the one from before
 * the save. Closing the panel and reopening the row in that window opened it
 * on the old values -- and the panel writes every field on its next save, so
 * one more edit there would have put the old memo back over the new one. The
 * server's answer to the PATCH is the row as it now stands, so it goes in
 * straight away; the refetch still follows, for balances and filters.
 *
 * Every query under `["register", household]` whose data is a page of rows --
 * the list under any filter, kept as pages since #100, and the backlog count
 * -- and nothing else there.
 */
export function rememberSavedRow(
  client: QueryClient,
  householdId: string,
  saved: Transaction,
): void {
  const onePage = (page: RegisterRows): RegisterRows =>
    page.transactions.some((one) => one.id === saved.id)
      ? {
          ...page,
          transactions: page.transactions.map((one) =>
            // The register's own fields (the currency) survive; the server's
            // answer wins on everything it sent.
            one.id === saved.id ? { ...one, ...saved } : one,
          ),
        }
      : page;
  const isPage = (data: unknown): data is RegisterRows =>
    !!data && typeof data === "object" && Array.isArray((data as RegisterRows).transactions);
  client.setQueriesData<unknown>({ queryKey: ["register", householdId] }, (data: unknown) => {
    if (isPage(data)) return onePage(data);
    const paged = data as { pages?: unknown } | undefined;
    if (paged && Array.isArray(paged.pages) && paged.pages.every(isPage)) {
      return { ...paged, pages: (paged.pages as RegisterRows[]).map(onePage) };
    }
    return data;
  });
}

/**
 * What to say after a bulk work-expense change, or nothing.
 *
 * Same reasoning as `skippedNote` below: a selection of forty rows with a
 * salary and a transfer in it is flagged except for those two, and the
 * person who selected forty should not believe forty are now owed.
 */
export function reimbursementSkippedNote(skipped: number, sent: number): string | null {
  if (skipped <= 0) return null;
  const done = sent - skipped;
  return done === 1
    ? t`Changed ${done} row and left ${skipped} alone — only money out that is not a transfer can be a work expense.`
    : t`Changed ${done} rows and left ${skipped} alone — only money out that is not a transfer can be a work expense.`;
}

/**
 * The most expenses one "Link as reimbursement" sends. The server takes up
 * to this many in one batch; past it the button says why rather than failing.
 */
export const LINK_MAX_EXPENSES = 200;

/**
 * What to say after a bulk category change, or nothing.
 *
 * Only when something was skipped: a selection that included transfer legs
 * was categorised except for them, and a person who shift-clicked forty rows
 * would otherwise believe all forty now carry the category.
 */
export function skippedNote(skipped: number, sent: number): string | null {
  if (skipped <= 0) return null;
  const done = sent - skipped;
  if (done === 1)
    return skipped === 1
      ? t`Set the category on ${done} row and skipped 1 transfer leg — a transfer has no category.`
      : t`Set the category on ${done} row and skipped ${skipped} transfer legs — a transfer has no category.`;
  return skipped === 1
    ? t`Set the category on ${done} rows and skipped 1 transfer leg — a transfer has no category.`
    : t`Set the category on ${done} rows and skipped ${skipped} transfer legs — a transfer has no category.`;
}

/**
 * The table's text sizes, smallest first, and the padding each gets (#143).
 *
 * The (−) and (+) beside Add transaction step through these. The point is
 * more rows on screen, so the padding shrinks with the text -- a smaller
 * font in a row padded for 14px buys a few pixels a row, and a row whose
 * padding follows it buys a third of the screen back. Five steps with the
 * register's long-standing 14px fourth: three to fit more in, one to read
 * more easily, and a floor and a ceiling rather than a slider, because a
 * size between two of these is not a different way of reading the list.
 */
export const TEXT_STEPS: readonly { px: number; pad: number }[] = [
  { px: 11, pad: 2 },
  { px: 12, pad: 3 },
  { px: 13, pad: 5 },
  { px: 14, pad: 7 },
  { px: 16, pad: 9 },
];
export const DEFAULT_TEXT_STEP = 3;
const isTextStep = (raw: unknown): raw is number =>
  Number.isInteger(raw) && (raw as number) >= 0 && (raw as number) < TEXT_STEPS.length;

/**
 * What a remembered setting has to look like to be used (#143).
 *
 * `useSticky` checks a plain string, number or flag by its shape. Everything
 * here has members -- an enum, a list of ids, a range -- and a value from an
 * older version, or typed into the devtools, reads as the default rather
 * than as a filter the server has never heard of.
 */
const oneOf =
  <T extends string>(...allowed: readonly T[]) =>
  (raw: unknown): raw is T =>
    typeof raw === "string" && (allowed as readonly string[]).includes(raw);
const isIdsOrEverything = (raw: unknown): raw is string[] | null =>
  raw === null || (Array.isArray(raw) && raw.every((one) => typeof one === "string"));
const isBoolean = (raw: unknown): raw is boolean => typeof raw === "boolean";
const isDay = (raw: unknown): raw is string | null =>
  raw === null || (typeof raw === "string" && /^\d{4}-\d{2}-\d{2}$/.test(raw));
const isRange = (raw: unknown): raw is Range =>
  typeof raw === "object" &&
  raw !== null &&
  isDay((raw as Range).since) &&
  isDay((raw as Range).until);
const isGrouping = oneOf<AccountGrouping>("country", "type");
const isCleared = oneOf<"" | Transaction["cleared"]>("", "uncleared", "cleared", "reconciled");
const isSource = oneOf("", ...SOURCE_CHOICES.map((one) => one.value));
const isWork = oneOf<"" | ReimbursementView>("", ...WORK_CHOICES.map((one) => one.value));
const isSortKey = oneOf<SortKey>(
  "date", "account", "payee", "category", "memo", "amount", "cleared", "source",
);
const isDirection = oneOf<SortDirection>("asc", "desc");

/**
 * One of the register's filters: as the person last left it on this device,
 * unless another screen sent them here (#143).
 *
 * A preset -- the Reimbursements report's "Show in Transactions" -- is shown
 * *instead of* what was remembered, and is not itself remembered. The report
 * is promising a view of its rows, which a remembered date range or search
 * could quietly hide; and a filter somebody was sent to is not one they set,
 * so it must not greet them the next time they open the register from the
 * menu. The moment they change one, that change is theirs and is kept.
 *
 * `sent` is read once, when the register mounts -- the same as the preset
 * always was.
 */
function useFilter<T>(
  household: string,
  name: string,
  fallback: T,
  accept: ((raw: unknown) => raw is T) | undefined,
  sent: { value: T } | undefined,
): [T, (next: T) => void] {
  const [kept, keep] = useSticky("register", household, name, fallback, accept);
  const [shown, setShown] = useState(sent);
  const set = useCallback(
    (next: T) => {
      setShown(undefined);
      keep(next);
    },
    [keep],
  );
  return [shown ? shown.value : kept, set];
}

export function Register({
  household,
  onGo,
  preset,
}: {
  household: Household;
  /** Where to open, when another screen sent somebody here. */
  preset?: RegisterPreset;
  /**
   * Switch the app to another screen. `App.tsx` owns navigation and does not
   * pass this yet; until it does, the Import button says where Import is
   * rather than pretending it can go there.
   */
  onGo?: (screen: string) => void;
}) {
  const client = useQueryClient();
  /*
   * Every filter, the sort and its direction are remembered per browser and
   * per household (#143): leaving for Accounts and coming back used to put
   * the register back to everything, newest first, and the filters had to be
   * set again. `useSticky` holds the why of where; `useFilter` is how a
   * preset from another screen still wins. The selection, and which panel
   * is open, are not remembered -- a selection is the middle of an act, and
   * coming back to one half-made is coming back to a surprise.
   *
   * Under a preset every filter starts from its default except the one the
   * preset sets. Sort and direction are how the rows are laid out, not which
   * rows, so a preset leaves them as they were.
   */
  const h = household.id;
  const sent = <T,>(value: T) => (preset ? { value } : undefined);
  const [accountIds, setAccountIds] = useFilter<Selection>(
    h, "accounts", null, isIdsOrEverything, sent(preset?.accounts ?? null),
  );
  //: How the picker gathers accounts. Not a filter -- it changes the headings
  //: you tick, not the rows -- so a preset leaves it alone too.
  const [grouping, setGrouping] = useSticky<AccountGrouping>(
    "register", h, "grouping", "country", isGrouping,
  );
  const [pickedCurrencies, setPickedCurrencies] = useFilter<string[] | null>(
    h, "currencies", null, isIdsOrEverything, sent(preset?.currencies ?? null),
  );
  const [search, setSearch] = useFilter(h, "search", "", undefined, sent(preset?.search ?? ""));
  //: The amount lookup (#123): one box for every money column, Out and In in
  //: every currency, rather than a box per column nobody could choose between.
  const [amountText, setAmountText] = useFilter(h, "amount", "", undefined, sent(""));
  //: The Cleared and Source columns as filters (#123). Empty is "any".
  const [clearedFilter, setClearedFilter] = useFilter<"" | Transaction["cleared"]>(
    h, "cleared", "", isCleared, sent(preset?.cleared ?? ""),
  );
  const [sourceFilter, setSourceFilter] = useFilter(h, "source", "", isSource, sent(""));
  //: Work expenses: flagged rows, and in two of the views their payments.
  const [workFilter, setWorkFilter] = useFilter<"" | ReimbursementView>(
    h, "work", "", isWork, sent(preset?.reimbursement ?? ""),
  );
  const [range, setRange] = useFilter<Range>(h, "range", ALL_DATES, isRange, sent(preset?.range ?? ALL_DATES));
  const [sort, setSort] = useSticky<SortKey>("register", h, "sort", "date", isSortKey);
  const [direction, setDirection] = useSticky<SortDirection>(
    "register", h, "direction", "desc", isDirection,
  );
  //: The table's text size, as an index into TEXT_STEPS. A preset leaves it
  //: alone for the same reason it leaves the sort: it is how, not which.
  const [textStep, setTextStep] = useSticky<number>(
    "register", h, "text", DEFAULT_TEXT_STEP, isTextStep,
  );
  //: The category picker (#188), in two halves the way the report's is: the
  //: ticked categories, and the backlog -- "Needs a category" -- which is a
  //: slice, not an id. Untouched is every category *and* the backlog ticked,
  //: which is no filter at all. Remembered under new names: the checkbox it
  //: replaced stored "only the backlog" as `uncategorised`, which read back
  //: here would mean the opposite of what it says.
  const [categoryIds, setCategoryIds] = useFilter<Selection>(
    h, "categories", null, isIdsOrEverything, sent(preset?.categories ?? null),
  );
  const [backlog, setBacklogTick] = useFilter(h, "backlog", true, isBoolean, sent(preset?.backlog ?? true));
  //: Categorising is the one recurring chore here, and it is a worklist:
  //: what still needs doing, oldest first, worked forward. The register's own
  //: default stays newest-first -- right for "what happened lately", wrong for
  //: clearing a backlog, because you start at the end and the list reshuffles
  //: under you as you work. So the moment the view *becomes* the backlog alone
  //: -- ticked on its own, or everything else unticked around it -- it turns
  //: oldest-first. Ordinary categories leave the order alone, and so does
  //: leaving the backlog: by then the order may be one the person chose.
  const backlogOnly = categoryIds !== null && categoryIds.length === 0 && backlog;
  const pickCategories = (ids: Selection, tick: boolean) => {
    if (!backlogOnly && ids !== null && ids.length === 0 && tick) {
      setSort("date");
      setDirection("asc");
    }
    setCategoryIds(ids);
    setBacklogTick(tick);
  };
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [opened, setOpened] = useState<Row | null>(null);
  const [transferring, setTransferring] = useState(false);
  const [adding, setAdding] = useState(false);
  //: Phone only -- see `.filters-toggle`. Open on a desktop is irrelevant
  //: because the stylesheet never hides them there.
  const [filtersOpen, setFiltersOpen] = useState(false);

  const accounts = useQuery({
    queryKey: ["accounts", household.id],
    queryFn: () => api.get<Account[]>(`/households/${household.id}/accounts`),
  });
  const payees = useQuery({
    queryKey: ["payees", household.id],
    queryFn: () => api.get<Payee[]>(`/households/${household.id}/payees`),
  });
  const categories = useQuery({
    queryKey: ["categories", household.id, false],
    queryFn: () => api.get<CategoryGroup[]>(`/households/${household.id}/categories`),
  });
  /**
   * Which currencies this household holds, busiest first.
   *
   * The same question the report's currency toggle asks, asked through the
   * same endpoint and cached under the same key -- read from the accounts
   * rather than from `base_currency`, which is a default for new accounts and
   * not a statement about what exists. Two screens deciding separately what
   * currencies a household has is two screens that can disagree.
   */
  const currencies = useQuery({
    queryKey: ["report-currencies", household.id],
    queryFn: () =>
      api.get<{ currencies: string[] }>(`/households/${household.id}/reports/currencies`),
  });
  //: An empty tick-list is a real answer -- "none of them" -- and not one the
  //: server can be asked, because a repeated query parameter has no spelling
  //: for it. So nothing is requested and the screen says so.
  const noAccounts = accountIds !== null && accountIds.length === 0;
  //: The same answer for categories: nothing ticked, not even the backlog.
  const noCategories = categoryIds !== null && categoryIds.length === 0 && !backlog;
  //: The currency toggle, as the server is asked it (#370). It used to narrow
  //: the rows in hand after paging, and under the amount sort -- currency
  //: first -- a first page of another currency's rows left the table empty
  //: with the rows it should show on a page nobody asked for. Read against
  //: the household's own list only, never against the rows: the rows are
  //: what this asks for. Every currency ticked, or none still held, is no
  //: narrowing, the same as `columns` below.
  const held = currencies.data?.currencies ?? [];
  const keptCurrencies =
    pickedCurrencies === null ? [] : held.filter((code) => pickedCurrencies.includes(code));
  const currencyAsked =
    keptCurrencies.length > 0 && keptCurrencies.length < held.length ? keptCurrencies : [];
  //: A remembered toggle waits for that list rather than asking for every
  //: currency first and then again for the ones it shows.
  const currencyUnknown = pickedCurrencies !== null && currencies.isPending;
  //: What the query asks for, which lags the box by a pause in the typing. The
  //: box itself stays on `search` so it never drops a character.
  const searched = useDebounced(search).trim();
  //: Debounced like the search, and normalised: "45,20" and "-45.20" both ask
  //: for 45.20. Text that is not an amount asks for nothing rather than for a
  //: filter the server would answer with no rows -- the box says so instead.
  const typedAmount = useDebounced(amountText).trim();
  const amountAsked = typedAmount ? amountLookup(typedAmount) : null;
  const amountUnreadable = amountText.trim() !== "" && amountLookup(amountText) === null;

  const query = new URLSearchParams();
  for (const id of accountIds ?? []) query.append("account_id", id);
  if (searched) query.set("search", searched);
  if (amountAsked) query.set("amount", amountAsked);
  if (clearedFilter) query.set("cleared", clearedFilter);
  if (sourceFilter) query.set("source", sourceFilter);
  if (workFilter) query.set("reimbursement", workFilter);
  if (range.since) query.set("since", range.since);
  if (range.until) query.set("until", range.until);
  for (const code of currencyAsked) query.append("currency", code);
  //: The picker's ticks add up (#188): each one brings its rows in. Every
  //: category with the backlog unticked is `categorised`, not every id.
  const categoryFiltered = categoryIds !== null || !backlog;
  if (categoryFiltered) {
    if (categoryIds === null) query.set("categorised", "true");
    for (const id of categoryIds ?? []) query.append("category_id", id);
    if (backlog) query.set("uncategorised", "true");
  }
  query.set("sort", sort);
  query.set("direction", direction);

  const register = useInfiniteQuery({
    queryKey: [
      "register",
      household.id,
      (accountIds ?? []).join(","),
      searched,
      amountAsked,
      clearedFilter,
      sourceFilter,
      workFilter,
      range.since,
      range.until,
      categoryFiltered ? (categoryIds ?? ["*"]).join(",") : null,
      categoryFiltered && backlog,
      currencyAsked.join(","),
      sort,
      direction,
    ],
    // The signal lets a superseded search be aborted in flight rather than
    // downloaded and parsed for nobody.
    queryFn: async ({ signal, pageParam }): Promise<RegisterPageHeld> => {
      const paged = new URLSearchParams(query);
      paged.set("limit", String(REGISTER_PAGE));
      paged.set("offset", String(pageParam.offset));
      const page = await api.get<RegisterRows>(
        `/households/${household.id}/transactions?${paged.toString()}`,
        { signal },
      );
      return { ...page, joined: joinsUp(page, pageParam.tail) };
    },
    initialPageParam: { offset: 0, tail: [] } as PageParam,
    //: The next page starts a little before the rows in hand end (#341),
    //: until `total` -- what the filter matched on the server -- is reached.
    getNextPageParam: (last, _pages, lastParam) => nextPage(last, lastParam),
    enabled: !noAccounts && !noCategories && !currencyUnknown,
  });
  // A page that did not join up: more rows went above the boundary than the
  // overlap covers. What is in hand may have a hole in it, so all of it is
  // asked for again, from the first page.
  const { refetch: refetchRegister } = register;
  const lastPage = register.data?.pages.at(-1);
  useEffect(() => {
    if (lastPage && !lastPage.joined) void refetchRegister();
  }, [lastPage, refetchRegister]);
  /**
   * The pages in hand, as one register answer.
   *
   * A row appears on two pages by design -- each page reaches back
   * `PAGE_OVERLAP` rows (#341) -- and also when a row added above the
   * boundary pushes the last row of page one onto page two, so the rows are
   * kept once each, the first time seen.
   * `total` and the badge's count are the newest page's: the latest word on
   * what the filter matches.
   */
  const data = useMemo<RegisterRows | undefined>(() => {
    const pages = register.data?.pages;
    if (!pages || pages.length === 0) return undefined;
    const seen = new Set<string>();
    const transactions: Row[] = [];
    for (const one of pages) {
      for (const row of one.transactions) {
        if (seen.has(row.id)) continue;
        seen.add(row.id);
        transactions.push(row);
      }
    }
    const newest = pages[pages.length - 1];
    const { joined: _joined, ...answer } = newest;
    return {
      ...answer,
      transactions,
      has_running_balance: pages[0].has_running_balance,
    };
  }, [register.data]);
  //: Rows the filter matched that are not in hand yet.
  const unloaded = data ? Math.max(data.total - data.transactions.length, 0) : 0;
  const { hasNextPage, isFetchingNextPage, fetchNextPage } = register;
  const loadMore = useCallback(() => {
    if (hasNextPage && !isFetchingNextPage) void fetchNextPage();
  }, [hasNextPage, isFetchingNextPage, fetchNextPage]);

  /**
   * How many rows need a category, for the badge beside that tick (#188).
   *
   * Every other filter, the backlog alone -- so the number is how many of
   * *these* rows need one, and it is there whether or not the tick is on: it
   * is what tells you whether ticking it is worth doing.
   *
   * The register's own answer carries it (`needs_category`). It used to be a
   * second request to the same path, fired in the same tick, and the access
   * log -- which drops the query string -- showed every load and every
   * refresh as two identical GETs (#101). It is asked separately only when
   * the register itself is not asked: nothing ticked in the category picker,
   * when the badge is the one number left worth showing.
   */
  const backlogQuery = new URLSearchParams(query);
  for (const key of ["category_id", "categorised", "uncategorised", "sort", "direction"]) {
    backlogQuery.delete(key);
  }
  backlogQuery.set("uncategorised", "true");
  backlogQuery.set("limit", "1");
  //: The badge counts what the table would show, so the toggle stays on.
  const backlogAlone = useQuery({
    queryKey: ["register", household.id, "backlog-count", backlogQuery.toString()],
    queryFn: ({ signal }) =>
      api.get<RegisterRows>(
        `/households/${household.id}/transactions?${backlogQuery.toString()}`,
        { signal },
      ),
    enabled: !noAccounts && noCategories && !currencyUnknown,
  });
  const backlogCount = noCategories
    ? backlogAlone.data?.total
    : data?.needs_category;

  const onSort = (column: SortKey, next: SortDirection) => {
    setSort(column);
    setDirection(next);
  };

  const refresh = () => {
    client.invalidateQueries({ queryKey: ["register", household.id] });
    // Any edit can move a figure on the Reimbursements report -- an amount, a
    // date into another month, a deleted payment -- not only a flag.
    client.invalidateQueries({ queryKey: ["reimbursements", household.id] });
    client.invalidateQueries({ queryKey: ["accounts", household.id] });
    client.invalidateQueries({ queryKey: ["payees", household.id] });
    client.invalidateQueries({ queryKey: ["categories", household.id] });
  };

  //: Said after the selection is gone, so it outlives the banner it came from.
  const [bulkNote, setBulkNote] = useState<string | null>(null);
  const bulk = useMutation({
    mutationFn: (body: Record<string, unknown>) =>
      api.post<BulkEditResult>(`/households/${household.id}/transactions/bulk`, {
        transaction_ids: [...selected],
        ...body,
      }),
    onSuccess: (answer, body) => {
      const sent = answer?.transactions.length ?? 0;
      setBulkNote(
        "category_id" in body
          ? skippedNote(answer?.skipped_transfer_legs ?? 0, sent)
          : "reimbursement" in body || "clear_reimbursement" in body
            ? reimbursementSkippedNote(answer?.skipped_reimbursement ?? 0, sent)
            : null,
      );
      setSelected(new Set());
      refresh();
    },
  });

  const rows = useMemo(() => data?.transactions ?? [], [data]);
  //: The open row as the register has it now, not as it was clicked: when the
  //: ledger is refreshed from a change made elsewhere (#369), the panel is
  //: handed the newer version and decides what to do with it.
  const openedLive = useMemo(
    () => (opened ? rows.find((one) => one.id === opened.id) ?? null : null),
    [opened, rows],
  );

  //: Two existing rows made the two legs of one transfer (issues #70, #71):
  //: one from each bank's statement, in the same currency or not.
  const linking = useMutation({
    mutationFn: (body: { link: [string, string] } | { unlink: string }) =>
      "link" in body
        ? api.post(`/households/${household.id}/transfers/link`, {
            pairs: [{ first_id: body.link[0], second_id: body.link[1] }],
          })
        : api.post(`/transactions/${body.unlink}/unlink`),
    onSuccess: () => {
      setSelected(new Set());
      refresh();
    },
  });
  const picked = rows.filter((row) => selected.has(row.id));
  const linkable =
    picked.length === 2 &&
    picked.every((row) => !row.transfer_account_id && !row.split_id) &&
    picked[0].account_id !== picked[1].account_id &&
    Math.sign(picked[0].amount) === -Math.sign(picked[1].amount);
  const unlinkable = picked.length === 1 && picked[0].transfer_account_id !== null;

  //: Some money out and exactly one payment in, every one of them ticked by a
  //: person and on screen: the one shape "Link as reimbursement" means. A
  //: selection reaching past the filter is refused rather than guessed at,
  //: because which of the hidden rows is the payment is not something this
  //: screen can see. The banner's sums show whether the two sides
  //: agree before anybody clicks.
  const repaidBy = picked.filter((one) => one.amount > 0);
  const repaying = picked.filter((one) => one.amount < 0);
  const reimbursable =
    picked.length === selected.size &&
    repaidBy.length === 1 &&
    repaying.length >= 1 &&
    repaying.length + repaidBy.length === picked.length &&
    picked.every((one) => !isTransferLeg(one));
  const reimbursing = useMutation({
    mutationFn: () =>
      api.post<Transaction[]>(
        `/households/${household.id}/transactions/reimbursements/link`,
        {
          expense_ids: repaying.map((one) => one.id),
          settlement_id: repaidBy[0].id,
        },
      ),
    onSuccess: (linked) => {
      const count = linked?.length ?? repaying.length;
      const paid = format(repaidBy[0].amount, currencyOf(repaidBy[0]));
      const on = formatDate(repaidBy[0].date);
      setBulkNote(
        plural(count, {
          one: `Linked ${count} expense to the payment of ${paid} on ${on}.`,
          other: `Linked ${count} expenses to the payment of ${paid} on ${on}.`,
        }),
      );
      setSelected(new Set());
      refresh();
    },
  });
  //: Whatever the last bulk act was refused with. Shown in the selection
  //: dock beside the banner the act was taken from, not above the table.
  const bulkProblem = bulk.error ?? linking.error ?? reimbursing.error;

  const accountsById = useMemo(
    () => new Map((accounts.data ?? []).map((a) => [a.id, a])),
    [accounts.data],
  );
  //: A remembered tick on an account that has since gone is dropped once the
  //: accounts arrive, so the picker's "2 of 5" counts ticks that exist. If
  //: none of them do, the filter goes back to everything rather than to
  //: "none ticked", which is a register with nothing on it and no act of the
  //: person's behind it.
  useEffect(() => {
    if (!accounts.data || accountIds === null || accountIds.length === 0) return;
    const known = accountIds.filter((id) => accountsById.has(id));
    if (known.length === accountIds.length) return;
    setAccountIds(known.length === 0 ? null : known);
  }, [accounts.data, accountsById, accountIds, setAccountIds]);
  //: Every account, in both groupings -- unlike the report, which offers only
  //: the ones in the currency on screen. The register shows every currency it
  //: has a column for, so an account is never a tick that changes nothing.
  //: Categories grouped as they are on the Categories screen, so a group
  //: heading is one tick for the lot (#188). A remembered tick on a category
  //: that has since gone is dropped, the same as an account's.
  const categoryOptions: PickerGroup[] = useMemo(
    () =>
      (categories.data ?? []).map((group) => ({
        key: group.id,
        label: group.name,
        items: group.categories.map((one) => ({ id: one.id, label: one.name })),
      })),
    [categories.data],
  );
  useEffect(() => {
    if (!categories.data || categoryIds === null || categoryIds.length === 0) return;
    const known = new Set(categoryOptions.flatMap((group) => group.items.map((one) => one.id)));
    const kept = categoryIds.filter((id) => known.has(id));
    if (kept.length === categoryIds.length) return;
    setCategoryIds(kept.length === 0 ? null : kept);
  }, [categories.data, categoryOptions, categoryIds, setCategoryIds]);
  const accountOptions = useMemo(
    () => accountGroups(accounts.data ?? [], grouping),
    [accounts.data, grouping],
  );
  /**
   * Which currency a row's amount is in.
   *
   * The row says so now. The accounts list is kept as a second answer only for
   * a row that arrived without one -- it is the weaker of the two, because it
   * omits closed accounts and a closed account's rows are still in its own
   * currency.
   */
  const currencyOf = useMemo(
    () => (txn: Row) =>
      txn.currency ?? accountsById.get(txn.account_id)?.currency ?? household.base_currency,
    [accountsById, household.base_currency],
  );

  /**
   * Which currencies there are columns to be had about.
   *
   * The household's own list while it is in hand. Until it arrives, the rows
   * themselves -- so the first paint draws a pair of columns per currency it
   * is actually about to show rather than one pair for the base currency,
   * which would hide half the register for as long as the request took. An
   * empty register still needs one pair, and the household's currency is the
   * honest guess for it.
   */
  const available = useMemo(() => {
    const listed = currencies.data?.currencies ?? [];
    if (listed.length > 0) return listed;
    const fromRows = [...new Set(rows.map(currencyOf))].sort();
    return fromRows.length > 0 ? fromRows : [household.base_currency];
  }, [currencies.data, rows, currencyOf, household.base_currency]);

  /**
   * Which of them the table is showing.
   *
   * `null` is "every currency", and it is not the same value as a frozen list
   * of today's: a household that opens a dollar account tomorrow is still
   * showing everything. Same reasoning as `GroupedPicker`'s own Selection.
   *
   * Never empty. A table with no money column at all is a register showing
   * everything except the figures.
   */
  const columns = useMemo(() => {
    const kept = (pickedCurrencies ?? available).filter((code) => available.includes(code));
    return kept.length > 0 ? kept : available;
  }, [pickedCurrencies, available]);

  //: Whether anything is narrowing the list. Collapsed filters must not hide
  //: the fact that they are set: a register showing a third of its rows and
  //: no visible reason why is a bug report waiting to be written. The currency
  //: toggle counts -- it hides rows as surely as a date does.
  const filtered =
    accountIds !== null ||
    search.trim() !== "" ||
    amountText.trim() !== "" ||
    clearedFilter !== "" ||
    sourceFilter !== "" ||
    workFilter !== "" ||
    range.since !== null ||
    range.until !== null ||
    categoryFiltered ||
    columns.length < available.length;

  /**
   * The rows the currency toggle leaves on screen.
   *
   * A row whose currency has no column would show a payee, a date and no
   * figure -- a transaction rendered as though it were for nothing. So the
   * toggle governs the rows as well as the columns, and how many it left out
   * is printed under the table rather than left to be noticed.
   *
   * The server does the narrowing now (#370) and says how many rows it left
   * out (`hidden_by_currency`). This filter stays as the guard for rows in
   * hand that were asked for before the toggle was known -- the household's
   * currency list still on its way -- and what it drops is counted with the
   * server's figure, never instead of it.
   */
  const visible = useMemo(
    () => rows.filter((row) => columns.includes(currencyOf(row))),
    [rows, columns, currencyOf],
  );
  const hiddenByCurrency = (data?.hidden_by_currency ?? 0) + rows.length - visible.length;

  /**
   * The rows in the order they are drawn.
   *
   * The server's order, except under the two work views that bring payments
   * along: there each payment is followed by the expenses it repaid, so a
   * claim reads as one block rather than as a payment in October and its
   * expenses scattered through September. The grouping is in hand rather
   * than a server sort because it is an arrangement of rows already here.
   */
  const groupedByPayment = workFilter === "work" || workFilter === "paid";
  const { ordered, repaidBelow } = useMemo(() => {
    if (!groupedByPayment) return { ordered: visible, repaidBelow: new Set<string>() };
    const grouped = groupByPayment(visible);
    return {
      ordered: grouped.map((one) => one.row),
      repaidBelow: new Set(grouped.filter((one) => one.child).map((one) => one.row.id)),
    };
  }, [visible, groupedByPayment]);

  // The rows in hand, a page or more of what the filter matched; this decides
  // how much of it is in the DOM, and asks the server for the next page when
  // the DOM has all of it. See `useWindowed` for the measurements behind the
  // split. A new question -- another filter, sort or currency -- starts from
  // the top; another page arriving, or a refresh after an edit, does not.
  const page = useWindowed(
    ordered,
    undefined,
    `${query.toString()}|${columns.join(",")}`,
    hasNextPage && !isFetchingNextPage ? loadMore : undefined,
  );

  /**
   * Every column of the table, left to right, by what it holds (#74).
   *
   * The order has to be the order the headings are drawn in: the first drag
   * measures the heading row cell by cell and files each width under the key
   * at the same place here.
   */
  const hasBalance = data?.has_running_balance ?? false;
  const columnKeys = useMemo(
    () => [
      "select",
      "transfer",
      "date",
      "account",
      "payee",
      "category",
      "memo",
      ...columns.flatMap((code) => [`out-${code}`, `in-${code}`]),
      ...(hasBalance ? ["balance"] : []),
      "cleared",
      "source",
    ],
    [columns, hasBalance],
  );
  const widths = useColumnWidths(columnKeys, fallbackWidth);

  /**
   * What the selection comes to, one line per currency.
   *
   * Counted over the rows in hand. The currency toggle is a filter the
   * server applies now (#370), so a selected row it has since hidden is one
   * of those "outside the current filter" the banner counts, like any other.
   */
  const sums = useMemo(
    () => selectionSums(rows, selected, currencyOf, available),
    [rows, selected, currencyOf, available],
  );
  const counted = sums.reduce((all, one) => all + one.count, 0);

  function toggle(id: string) {
    const next = new Set(selected);
    if (next.has(id)) next.delete(id);
    else next.add(id);
    setSelected(next);
  }

  /**
   * The heading's tick box: every row the filter shows, or none of them
   * (#143).
   *
   * "Shows" is `ordered` -- the rows in hand that the currency toggle
   * leaves, including the rows further down that the windowing has not put in
   * the DOM yet. Not the pages the server has not sent (#100): a tick box
   * cannot honestly select rows nobody has seen, so the count line above
   * the table says how many it covers when there are more to load.
   *
   * Ticked when every one of them is, indeterminate when some are, and a
   * click on a full box empties it. Rows selected earlier under another
   * filter are neither counted nor cleared by it: the box is about the rows
   * in front of you, and the banner already says how many are selected out
   * of sight and has Clear selection for all of them.
   */
  const tickedShown = ordered.reduce((n, one) => n + (selected.has(one.id) ? 1 : 0), 0);
  const allShownTicked = ordered.length > 0 && tickedShown === ordered.length;
  function tickAllShown() {
    const next = new Set(selected);
    for (const one of ordered) {
      if (allShownTicked) next.delete(one.id);
      else next.add(one.id);
    }
    setSelected(next);
  }

  /**
   * Where the last plain click landed, so Shift has something to reach from.
   *
   * An index into the rows as currently shown, so it is dropped whenever that
   * order changes -- a Shift-click after re-sorting would otherwise select a
   * run of rows nobody pointed at.
   */
  const anchor = useRef<number | null>(null);
  useEffect(() => {
    anchor.current = null;
  }, [ordered, sort, direction]);

  //: A row another screen asked to see. Opened once, as soon as the rows it
  //: is among have arrived, and then forgotten -- the panel is not reopened
  //: every time the register refetches behind it.
  const openOnArrival = useRef(preset?.open ?? null);
  //: The row a link was about (#401), marked for as long as this register is
  //: open so it can be found again after the panel is closed.
  const [sentRow] = useState(preset?.open ?? null);
  //: Not on the pages in hand is not yet "not there": the next page is asked
  //: for until the row turns up or the filter has no more to give.
  useEffect(() => {
    if (!openOnArrival.current || !data) return;
    const wanted = data.transactions.find((one) => one.id === openOnArrival.current);
    if (!wanted && hasNextPage) {
      loadMore();
      return;
    }
    openOnArrival.current = null;
    if (wanted) {
      setOpened(wanted);
      // Brought into view as well as opened: the panel says which row, the
      // highlight says where it sits among its neighbours.
      requestAnimationFrame(() =>
        document
          .querySelector(`tr[data-txn="${wanted.id}"]`)
          ?.scrollIntoView?.({ block: "center" }),
      );
    }
  }, [data, hasNextPage, loadMore]);

  function pickRow(id: string, event: React.MouseEvent) {
    // The row is a selection target *and* holds the controls that open, edit
    // and sort it. Anything that is its own control keeps its own click.
    const target = event.target as HTMLElement;
    if (target.closest("button, a, input, select, textarea, label, td.editing")) return;

    const shown = page.visible;
    const index = shown.findIndex((one) => one.id === id);
    if (event.shiftKey && anchor.current !== null && anchor.current < shown.length) {
      // Shift-click clears the browser's own text selection first: dragging a
      // highlight across half the register is not what the gesture meant.
      window.getSelection()?.removeAllRanges();
      const [from, to] = [anchor.current, index].sort((a, b) => a - b);
      const next = new Set(selected);
      for (let at = from; at <= to; at++) next.add(shown[at].id);
      setSelected(next);
      return;
    }

    toggle(id);
    anchor.current = index;
  }

  //: What a row calls, the same functions on every render so that a row is not
  //: drawn again for them (`RegisterRow`). Each reads the latest render's.
  const acts = useRef({ pickRow, toggle, refresh });
  acts.current = { pickRow, toggle, refresh };
  const onPick = useCallback(
    (id: string, event: React.MouseEvent) => acts.current.pickRow(id, event),
    [],
  );
  const onTick = useCallback((id: string) => acts.current.toggle(id), []);
  const onSaved = useCallback(() => acts.current.refresh(), []);

  return (
    /* The screen fills the window and does not scroll; the rows do. Everything
       else -- the heading, the filters, the column headings, the entry box --
       stays where you left it. */
    <div className="screen-fill">
      {/* Reaching a transaction from the keyboard meant walking two entry
          buttons, the filters toggle, a date range of up to six controls, the
          account picker, the search box, Clear filters and nine sortable
          column headings -- about twenty stops, every one of them a control
          you set once a session, on the screen the app opens on.

          The conventional fix, and the cheapest: hidden until focused, and it
          lands on the first row rather than on the table, because the table is
          another thing to arrow past. The within-row order -- tick, date,
          payee, category, memo -- is already right and is not touched. */}
      <a className="skip-link" href="#register-rows">
        <Trans>
          Skip to transactions
        </Trans>
      </a>
      {/* The three ways a transaction gets into this ledger, together at the
          top right. They are the same kind of act -- one of them by hand, one
          in a pair, one by the hundred -- so they are one group rather than
          two beside the heading and a third in the nav. Since #143 the first
          two share the Add button's menu. */}
      <div className="row register-title">
        {/* "Transactions", the word the menu item uses (#143). The menu's
            section is still called Register -- it holds Import and Receipts
            too -- but the page you land on should be called what you clicked
            to get there. The code keeps calling it the register. */}
        <div className="screen-title">
          <h1>
            <Trans comment="Screen title on the Register screen. See GLOSSARY.md">Transactions</Trans>
          </h1>
          <HelpMark />
        </div>
        {/* Beside the heading rather than in the filter line (#143). It
            decides which columns the table *has*, which is a question about
            the table's shape before it is one about which rows -- and on the
            filter line it cost the accounts picker and the search box the
            width they needed. */}
        <CurrencyColumns available={available} columns={columns} onChange={setPickedCurrencies} />
        {/* Both entry routes open as panels. The add form used to sit in a
            card *below* the register, which cost the rows a third of the
            screen permanently to serve the minority of visits that add
            something by hand. */}
        <div className="row register-actions">
          {/* One button, two answers (#143). A row by hand and a transfer are
              both "adding", and two primary-looking buttons side by side
              made the header read as a toolbar. The transfer still gets its
              own form -- money between two of your own accounts is one act
              writing two rows -- it is just reached through the one door. */}
          {/* Left of Add, where they sit beside the table's top edge rather
              than among the filters: they change how the rows are drawn, not
              which rows there are. Hidden on a phone, where each row is a card
              with its own sizes and these would change nothing. */}
          <div className="text-steps" role="group" aria-label={t`Table text size`}>
            <button
              type="button"
              className="small-button"
              aria-label={t`Smaller text in the table`}
              title={t`Smaller text, more rows on screen`}
              disabled={textStep <= 0}
              onClick={() => setTextStep((at) => Math.max(0, at - 1))}
            >
              <span aria-hidden="true">−</span>
            </button>
            <button
              type="button"
              className="small-button"
              aria-label={t`Larger text in the table`}
              title={t({ message: "Larger text", comment: "Tooltip on the Register screen" })}
              disabled={textStep >= TEXT_STEPS.length - 1}
              onClick={() => setTextStep((at) => Math.min(TEXT_STEPS.length - 1, at + 1))}
            >
              <span aria-hidden="true">+</span>
            </button>
          </div>
          <AddMenu onSingle={() => setAdding(true)} onTransfer={() => setTransferring(true)} />
          {/* Import is a screen, not a panel, and this screen does not own
              navigation. With `onGo` it goes there; without it, it says where
              to find it rather than doing nothing when clicked. */}
          <button
            className="small-button"
            disabled={!onGo}
            title={
              onGo
                ? t`Read a statement file into this register`
                : t`Import is in the menu on the left — this screen was given no way to navigate`
            }
            onClick={() => onGo?.("import")}
          >
            <span aria-hidden="true">📥</span> <Trans comment="Button on the Register screen: verb, bring the rows in. See GLOSSARY.md">Import</Trans>
          </button>
        </div>
      </div>

      <div className="card register-card">
        {/* Above the scroller, so it simply stays where it is -- no sticky,
            nothing to measure, and nothing to get wrong when the filters wrap. */}
        <div className="register-head">
        {/* Shown only on a phone, where the filters cost 225px before the
            first transaction -- a quarter of the screen spent on controls
            that are set once and then scrolled past. On a desktop this button
            is not rendered at all by the stylesheet and the filters are
            simply there. */}
        <button
          type="button"
          className="filters-toggle"
          aria-expanded={filtersOpen}
          onClick={() => setFiltersOpen(!filtersOpen)}
        >
          {filtersOpen ? t({ message: "Hide filters", comment: "Button on the Register screen" }) : t({ message: "Filters", comment: "Button on the Register screen" })}
          {filtered ? <span className="nav-badge" aria-label={t`filters are set`}>•</span> : null}
        </button>
        <div className={filtersOpen ? "filters" : "filters collapsed"}>
          {/* One line: the presets at the left edge, the exact months at the
              right. Two lines of filter above a table is two lines of
              transactions not shown. */}
          {/* "Latest 3 months" is not offered here (#123): between "This
              month" and "Latest 6 months" it was the chip nobody reached for,
              and the register's filter bar is short of room. */}
          <DateRange value={range} onChange={setRange} omit={["3-months"]} />
          <div className="row filter-line">
            {/* Grouped, the way the income-and-expense report groups it:
                "the three Spanish accounts" is one tick, not three.

                Labelled like the boxes beside it (#143), and the label is
                where the grouping is chosen: "Country" and "Type" in it are
                the two answers, pressed or not. It was a separate select
                beside the picker, which made the picker the one control on
                the line with no label above it and so sit lower than Search
                and Amount. The grouping is not a filter -- it changes the
                headings you tick, not the accounts that exist -- which is why
                it can live in a label at all. */}
            <div className="field picker-with-mode">
              <div className="field-head" role="group" aria-label={t`Group accounts by`}>
                <span>
                  <Trans comment="Text on the Register screen: noun, bank or cash accounts. See GLOSSARY.md">Accounts</Trans> (
                  <button
                    type="button"
                    className="grouping-toggle"
                    aria-pressed={grouping === "country"}
                    title={t`Gather the accounts by country`}
                    onClick={() => setGrouping("country")}
                  >
                    <Trans comment="Button on the Register screen: noun. See GLOSSARY.md">
                      Country
                    </Trans>
                  </button>
                  /
                  <button
                    type="button"
                    className="grouping-toggle"
                    aria-pressed={grouping === "type"}
                    title={t`Gather the accounts by type: checking, savings, cards…`}
                    onClick={() => setGrouping("type")}
                  >
                    <Trans comment="Button on the Register screen: noun, account type">
                      Type
                    </Trans>
                  </button>
                  )
                </span>
              </div>
              <GroupedPicker
                label={t({ message: "All accounts", comment: "Text on a dropdown that picks several on the Register screen" })}
                groups={accountOptions}
                value={accountIds}
                onChange={setAccountIds}
              />
            </div>
            <Field label={t({ message: "Search", comment: "Label of a form field on the Register screen" })}>
              <input
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                placeholder={t`payee, memo, or the bank's own words`}
              />
            </Field>
            {/* Every money column at once: Out or In, in whichever currency
                the row is in. A whole number is the whole unit -- "45" finds
                45.20 -- because an amount is usually remembered to the euro,
                not to the cent. */}
            <label className="field amount-lookup">
              <span><Trans comment="Label of a choice on the Register screen: noun, a sum of money. See GLOSSARY.md">Amount</Trans></span>
              <input
                value={amountText}
                onChange={(e) => setAmountText(e.target.value)}
                placeholder={t`in or out, any currency`}
                inputMode="decimal"
                aria-invalid={amountUnreadable || undefined}
                title={amountUnreadable ? t`That isn't an amount` : undefined}
              />
            </label>
            <label className="field narrow-filter">
              <span><Trans comment="Label of a choice on the Register screen: state, the bank has the row. See GLOSSARY.md">Cleared</Trans></span>
              <select
                className="small"
                value={clearedFilter}
                onChange={(e) => setClearedFilter(e.target.value as typeof clearedFilter)}
              >
                <option value=""><Trans comment="Option in a dropdown on the Register screen">Any</Trans></option>
                <option value="uncleared"><Trans comment="Option in a dropdown on the Register screen">U — Uncleared</Trans></option>
                <option value="cleared"><Trans comment="Option in a dropdown on the Register screen">C — Cleared</Trans></option>
                <option value="reconciled"><Trans comment="Option in a dropdown on the Register screen">L — Locked</Trans></option>
              </select>
            </label>
            <label className="field narrow-filter">
              <span><Trans comment="Label of a choice on the Register screen: noun, where it came from">Source</Trans></span>
              <select
                className="small"
                value={sourceFilter}
                onChange={(e) => setSourceFilter(e.target.value)}
              >
                <option value=""><Trans comment="Option in a dropdown on the Register screen">Any</Trans></option>
                {SOURCE_CHOICES.map((one) => (
                  <option key={one.value} value={one.value}>
                    {one.label}
                  </option>
                ))}
              </select>
            </label>
            {/* Its own select rather than a fifth Source: where a row came
                from and whether work owes you for it are different
                questions, and a row can be imported *and* a work expense. */}
            <label className="field narrow-filter">
              <span><Trans comment="Label of a choice on the Register screen: noun, spending your employer should pay back. See GLOSSARY.md">Work expenses</Trans></span>
              <select
                className="small"
                value={workFilter}
                onChange={(e) => setWorkFilter(e.target.value as typeof workFilter)}
              >
                <option value=""><Trans comment="Option in a dropdown on the Register screen">All transactions</Trans></option>
                {WORK_CHOICES.map((one) => (
                  <option key={one.value} value={one.value}>
                    {one.label}
                  </option>
                ))}
              </select>
            </label>
            {/* Where the backlog checkbox was (#188). The backlog is the
                first tick rather than a category with a sentinel id -- "no
                category" is not a category id -- and it still leaves out
                transfers, which have no category by design. Ticking a group
                heading ticks every category in it. */}
            <div className="field category-filter">
              <div className="field-head">
                <span><Trans comment="Text on the Register screen. See GLOSSARY.md">Categories</Trans></span>
              </div>
              <GroupedPicker
                label={t({ message: "All categories", comment: "Text on a dropdown that picks several on the Register screen" })}
                groups={categoryOptions}
                value={categoryIds}
                onChange={(ids, tick) => pickCategories(ids, tick ?? backlog)}
                extra={{
                  label: t`Needs a category`,
                  count: backlogCount,
                  checked: backlog,
                  onChange: (tick) => pickCategories(categoryIds, tick),
                }}
              />
            </div>
            {filtered && (
              <button
                onClick={() => {
                  setAccountIds(null);
                  setPickedCurrencies(null);
                  setSearch("");
                  setAmountText("");
                  setClearedFilter("");
                  setSourceFilter("");
                  setWorkFilter("");
                  setRange(ALL_DATES);
                  setCategoryIds(null);
                  setBacklogTick(true);
                }}
              >
                <Trans comment="Button on the Register screen">
                  Clear filters
                </Trans>
              </button>
            )}
          </div>
        </div>

        {/* Only the register's own load failing is said up here. What a bulk
            act answers -- its note or its refusal -- belongs to the act, so it
            is said in the dock at the bottom, where the act was taken (#144). */}
        <Problem error={register.error} />

        {/* How many rows the filter shows, right above them -- the number the
            heading's tick box selects. Only while there are rows; the empty
            states below say their own thing. */}
        {ordered.length > 0 ? (
          <p className="small muted register-count">
            {unloaded > 0 && data ? (
              <>
                {countText(data.total, filtered)}
                {` · ${t`the first ${formatCount(rows.length)} loaded`}`}
              </>
            ) : (
              countText(ordered.length, filtered)
            )}
            {selected.size > 0 ? ` · ${t({ message: `${formatCount(selected.size)} selected`, comment: "Sentence on the Register screen" })}` : ""}
          </p>
        ) : null}
        </div>

        {noCategories && !noAccounts ? (
          <Empty>
            <Trans>
              No categories are ticked, not even Needs a category, so there is nothing to show.
              Tick one in the categories filter, or Select all.
            </Trans>
          </Empty>
        ) : noAccounts ? (
          <Empty>
            <Trans>
              No accounts are ticked, so there is nothing to show. Tick one in the accounts
              filter — or Select all, which is not the same as ticking every one of them.
            </Trans>
          </Empty>
        ) : visible.length === 0 && hiddenByCurrency > 0 ? (
          /* Only when the toggle is what emptied it. While the request is
             still out there are no rows for a different reason, and an empty
             table waiting for them is what this screen has always shown.
             Ahead of "Nothing here yet": since the server narrows by
             currency (#370) an answer with no rows can still have rows the
             toggle is hiding. */
          <Empty>
            {plural(hiddenByCurrency, {
              one: `Every row here is in a currency the toggle is hiding. Turn one back on to see them — ${hiddenByCurrency} row is waiting.`,
              other: `Every row here is in a currency the toggle is hiding. Turn one back on to see them — ${hiddenByCurrency} rows are waiting.`,
            })}
          </Empty>
        ) : data?.transactions.length === 0 ? (
          <Empty>
            <Trans>
              Nothing here yet. Add a row above, or import a statement from the Import screen.
            </Trans>
          </Empty>
        ) : (
          <div className="table-scroll">
            {/* `sized` once anybody has dragged an edge: fixed layout, one
                `<col>` per column, and the table exactly as wide as they add
                up to. Until then the browser sizes it, as it always has. The
                width is a custom property rather than `style.width` so the
                phone's card layout, which has its own idea of a table's
                width, never sees it. */}
            <table
              className={widths.sized ? "sized" : undefined}
              style={
                {
                  // The text size and the padding that goes with it (#143),
                  // as properties the stylesheet reads above the phone
                  // breakpoint only -- a card has its own sizes.
                  "--register-text": `${TEXT_STEPS[textStep].px}px`,
                  "--register-pad": `${TEXT_STEPS[textStep].pad}px`,
                  ...(widths.sized
                    ? {
                        "--table-width": `${tableWidth(columnKeys, widths.widths, fallbackWidth)}px`,
                      }
                    : {}),
                } as CSSProperties
              }
            >
              {widths.sized ? (
                <colgroup>
                  {columnKeys.map((key) => (
                    <col key={key} data-col={key} style={{ width: widths.widthOf(key) }} />
                  ))}
                </colgroup>
              ) : null}
              <thead>
                <tr>
                  <th style={{ width: 28 }} data-select="true">
                    <input
                      type="checkbox"
                      aria-label={t`Select every row shown`}
                      title={
                        allShownTicked
                          ? t`Untick every row shown`
                          : t({ message: plural(ordered.length, {
                              one: `Tick the ${formatCount(ordered.length)} row the filter shows`,
                              other: `Tick all ${formatCount(ordered.length)} rows the filter shows`,
                            }), comment: "Tooltip on the Register's select-all checkbox" })
                      }
                      checked={allShownTicked}
                      ref={(box) => {
                        // The third state, only reachable from script: some
                        // of the rows shown, not all.
                        if (box) box.indeterminate = tickedShown > 0 && !allShownTicked;
                      }}
                      onChange={tickAllShown}
                      style={{ width: "auto" }}
                    />
                  </th>
                  {/* The transfer mark's column (#143): always there, whether
                      or not the filter shows a transfer, so ticking a filter
                      never shifts every column one mark to the side. It has no
                      sort of its own -- the Source heading already sorts
                      transfers together, and a second arrow for the same
                      order would be two ways to say one thing. The word is
                      for a screen reader; sighted, the glyph is the heading. */}
                  <th className="transfer-col">
                    <span className="sr-only">{t({ message: "Transfer", context: "noun", comment: "Screen-reader text on the Register screen (noun). See GLOSSARY.md" })}</span>
                  </th>
                  {[
                    { label: t({ message: "Date", comment: "Label on the Register screen: noun. See GLOSSARY.md" }), column: "date" as SortKey },
                    { label: t({ message: "Account", comment: "Label on the Register screen: noun, a bank or cash account. See GLOSSARY.md" }), column: "account" as SortKey },
                    { label: t({ message: "Payee", comment: "Label on the Register screen: noun, who was paid or who paid. See GLOSSARY.md" }), column: "payee" as SortKey },
                    { label: t({ message: "Category", comment: "Label on the Register screen: noun, what a transaction was for. See GLOSSARY.md" }), column: "category" as SortKey },
                    { label: t({ message: "Memo", comment: "Label on the Register screen: noun, the free-text line of a transaction. See GLOSSARY.md" }), column: "memo" as SortKey },
                  ].map((one) => (
                    <SortHeading
                      key={one.column}
                      label={one.label}
                      column={one.column}
                      sort={sort}
                      direction={direction}
                      onSort={onSort}
                    >
                      <ColumnEdge column={one.column} label={one.label} widths={widths} />
                    </SortHeading>
                  ))}
                  {/* One Out and one In **per currency**, never a column that
                      holds two. Out and In are two views of one stored number,
                      so they sort the same column -- and that sort is by
                      currency first and then the figure, which is what keeps
                      four money columns from reading as one ranking.

                      The code is in the heading only when there is more than
                      one currency in the household: a single-currency ledger
                      should not have to read "Out (EUR)" on every screen to be
                      told what it already knows. */}
                  {columns.map((code, at) => (
                    <Fragment key={code}>
                      <SortHeading
                        label={available.length > 1 ? t({ message: `Out ${code}`, comment: "Text on the Register screen: money going out" }) : t({ message: "Out", comment: "Text on the Register screen: money going out" })}
                        column="amount"
                        sort={sort}
                        direction={direction}
                        onSort={onSort}
                        align="right"
                        className="money-open"
                      >
                        <ColumnEdge column={`out-${code}`} label={t({ message: `Out ${code}`, comment: "Column name for resizing the column on the Register screen: money going out" })} widths={widths} />
                      </SortHeading>
                      <SortHeading
                        label={available.length > 1 ? t({ message: `In ${code}`, comment: "Text on the Register screen: money coming in" }) : t({ message: "In", comment: "Text on the Register screen: money coming in" })}
                        column="amount"
                        sort={sort}
                        direction={direction}
                        onSort={onSort}
                        align="right"
                        className={at === columns.length - 1 ? "money-close" : undefined}
                      >
                        <ColumnEdge column={`in-${code}`} label={t({ message: `In ${code}`, comment: "Column name for resizing the column on the Register screen: money coming in" })} widths={widths} />
                      </SortHeading>
                    </Fragment>
                  ))}
                  {/* The one column that does not sort. A running balance only
                      exists under a date sort on one account -- it *is* that
                      order, accumulated -- so sorting by it would either be a
                      no-op or produce a column of numbers that no longer add
                      up to anything. */}
                  {hasBalance ? (
                    <th className="amount">
                      <Trans comment="Column heading on the Register screen: noun, the amount an account holds. See GLOSSARY.md">Balance</Trans>
                      <ColumnEdge column="balance" label={t({ message: "Balance", comment: "Column name for resizing the column on the Register screen: noun, the amount an account holds. See GLOSSARY.md" })} widths={widths} />
                    </th>
                  ) : null}
                  {/* Both hold one letter and both were sized by their
                      heading rather than by their value -- Source was six
                      characters wide to draw one. The letter is drawn, the
                      word is the accessible name, and `flag-col` takes the
                      column down to its content. */}
                  <SortHeading
                    label={t({ message: "Cleared", comment: "Column heading on the Register screen: state, the bank has the row. See GLOSSARY.md" })}
                    short="C"
                    column="cleared"
                    sort={sort}
                    direction={direction}
                    onSort={onSort}
                    className="flag-col"
                  >
                    <ColumnEdge column="cleared" label={t({ message: "Cleared", comment: "Column name for resizing the column on the Register screen: state, the bank has the row. See GLOSSARY.md" })} widths={widths} />
                  </SortHeading>
                  <SortHeading
                    label={t({ message: "Source", comment: "Column heading on the Register screen: noun, where it came from" })}
                    short="S"
                    column="source"
                    sort={sort}
                    direction={direction}
                    onSort={onSort}
                    className="flag-col"
                  >
                    <ColumnEdge column="source" label={t({ message: "Source", comment: "Column name for resizing the column on the Register screen: noun, where it came from" })} widths={widths} />
                  </SortHeading>
                </tr>
              </thead>
              <tbody id="register-rows" tabIndex={-1}>
                {page.visible.map((txn) => (
                  <RegisterRow
                    key={txn.id}
                    txn={txn}
                    currency={currencyOf(txn)}
                    accountName={accountsById.get(txn.account_id)?.name}
                    otherAccount={
                      txn.transfer_account_id
                        ? accountsById.get(txn.transfer_account_id)?.name
                        : undefined
                    }
                    ticked={selected.has(txn.id)}
                    sent={txn.id === sentRow}
                    repaidAbove={repaidBelow.has(txn.id)}
                    columns={columns}
                    several={available.length > 1}
                    withBalance={data?.has_running_balance ?? false}
                    payees={payees.data ?? NO_PAYEES}
                    groups={categories.data ?? NO_GROUPS}
                    onPick={onPick}
                    onTick={onTick}
                    onOpen={setOpened}
                    onSaved={onSaved}
                  />
                ))}
              </tbody>
            </table>
            {/* The sentinel. Crossing it hands the next few hundred rows in
                hand to the browser, and once they are all drawn, asks the
                server for the next page (#100). */}
            {!page.allShown ? (
              <button
                type="button"
                className="more-rows"
                ref={page.sentinelRef}
                onClick={page.extend}
              >
                {t`Showing ${formatCount(page.shown)} of ${formatCount(page.total)} — show more`}
              </button>
            ) : unloaded > 0 ? (
              <button
                type="button"
                className="more-rows"
                ref={page.sentinelRef}
                onClick={page.extend}
                disabled={isFetchingNextPage}
              >
                {isFetchingNextPage
                  ? t`Loading the next rows…`
                  : plural(unloaded, {
                      one: `Showing ${formatCount(page.shown)} — ${formatCount(unloaded)} more row to load — show more`,
                      other: `Showing ${formatCount(page.shown)} — ${formatCount(unloaded)} more rows to load — show more`,
                    })}
              </button>
            ) : null}
          </div>
        )}

        {/* Said out loud, for the same reason the report prints what it left
            out: a register showing fewer rows than it matched, with nothing on
            screen to say why, is how somebody reads a slice of their ledger
            and believes it is all of it. */}
        {hiddenByCurrency > 0 && visible.length > 0 ? (
          <p className="small muted" style={{ marginTop: 10 }}>
            {plural(hiddenByCurrency, {
              one: `${formatCount(hiddenByCurrency)} row is not shown: the currency toggle is showing ${listText(columns)}, and that row is in another.`,
              other: `${formatCount(hiddenByCurrency)} rows are not shown: the currency toggle is showing ${listText(columns)}, and those rows are in another.`,
            })}
          </p>
        ) : null}

        {groupedByPayment && repaidBelow.size > 0 ? (
          <p className="small muted" style={{ marginTop: 10 }}>
            <Trans>
              Each payment from work is followed by the expenses it repaid, marked ↳. The rest are
              in the order the headings say.
            </Trans>
          </p>
        ) : null}

        {data && !data.has_running_balance && data.total > 0 ? (
          <p className="small muted" style={{ marginTop: 10 }}>
            <Trans>
              A running balance needs one account, newest-first by date, and no filters — it is a
              sum down the page, so in any other order or with rows hidden it would not mean
              anything.
            </Trans>
          </p>
        ) : null}

        {/* The selection dock (#144): the banner with the sums and the bulk
            acts, pinned to the bottom of the screen while anything is
            selected, with the note and the error a bulk act leaves behind.

            #143 put the banner above the rows, under the count line. That
            was a misreading of "at the bottom of the list", and it was also
            the wrong place in practice: tick a row two hundred lines down and
            the sums and the acts were two hundred lines up. Straight after
            the table in the flow would be as far the other way. Pinned, it is
            in reach from wherever the ticking happened.

            How it pins is the stylesheet's business, and it is one rule for
            both layouts because the card is the last thing in either: on a
            desktop the card is a flex column the height of the window, so the
            dock is simply its last item and the scroller above it gives up
            the room -- nothing is covered. On a phone or a short window the
            page scrolls instead, and `position: sticky; bottom: 0` holds it
            to the bottom edge; because it is still in the flow, scrolling to
            the end brings the last rows out from under it rather than
            leaving them behind it.

            The note outlives the selection it came from (the act clears the
            selection), so the dock is here for either one. The count line
            stays above the table: it says what the filter shows, which is
            about the rows, not about the selection. */}
        {selected.size > 0 || bulkNote || bulkProblem ? (
          <div className="selection-dock">
            {bulkNote ? (
              <div className="banner info" role="status">
                {bulkNote}{" "}
                <button className="link" onClick={() => setBulkNote(null)}>
                  <Trans comment="Button on the Register screen">
                    OK
                  </Trans>
                </button>
              </div>
            ) : null}

            <Problem error={bulkProblem} />

            {selected.size > 0 && (
              <div className="banner info selection-banner">
                {/* What the selection comes to, before what can be done to it:
                    adding up a run of rows is why most selections are made at
                    all, and it used to mean a calculator beside the screen. */}
                <div className="selection-sums">
                  {sums.map((sum) => (
                    <p className="sum-line" key={sum.currency}>
                      <span className="sum-label"><Trans comment="Sentence on the Register screen">Sum</Trans></span>
                      <span className="mono">{sum.currency}</span>
                      <span className="amount pos">{format(sum.ins, sum.currency)}</span>
                      <span aria-hidden="true">+</span>
                      <span className="amount neg">{format(sum.outs, sum.currency)}</span>
                      <span aria-hidden="true">=</span>
                      <strong className="amount">{format(sum.net, sum.currency)}</strong>
                      <span className="small muted">
                        {plural(sum.count, { one: `(${sum.count} line)`, other: `(${sum.count} lines)` })}
                      </span>
                    </p>
                  ))}
                  {sums.length > 1 && (
                    /* A div rather than a paragraph: the Hint's bubble is made of
                       paragraphs, and a <p> inside a <p> is closed by the parser
                       before it starts. */
                    <div className="small muted">
                      <Trans>One line per currency, and no total across them.</Trans>{" "}
                      <Hint label={t`why the currencies are not added`}>
                        <p>
                          {t`This ledger never converts. Currency lives on the account and there is no exchange rate stored anywhere, so a figure adding ${listText(sums.map((one) => one.currency))} would be a number with nothing behind it.`}
                        </p>
                        <p className="muted small" style={{ marginBottom: 0 }}>
                          <Trans>
                            Each currency is totalled on its own instead. Nothing on this screen ever
                            adds two together.
                          </Trans>
                        </p>
                      </Hint>
                    </div>
                  )}
                  {counted < selected.size && (
                    <p className="small muted" style={{ margin: 0 }}>
                      {t`${selected.size - counted} of the selected rows are outside the current filter and are not in the figures above — they are still selected, and a change made here still reaches them.`}
                    </p>
                  )}
                </div>
                <div>
                  <Trans>
                    <strong>{selected.size} selected.</strong> Changing them is one act, so undo puts
                    all of them back together.
                  </Trans>
                </div>
                <div className="row" style={{ marginTop: 8, gap: 8 }}>
                  {/* A picker rather than the typeahead the cells use: this is one
                      choice applied to many rows, so it is worth seeing the whole
                      list before committing to it. */}
                  <select
                    aria-label={t`Set the category on the selected rows`}
                    value=""
                    onChange={(e) => {
                      if (!e.target.value) return;
                      bulk.mutate(
                        e.target.value === "__none"
                          ? { clear_category: true }
                          : { category_id: e.target.value },
                      );
                    }}
                    style={{ width: "auto", minWidth: "14em" }}
                  >
                    <option value=""><Trans>Set the category…</Trans></option>
                    <option value="__none"><Trans comment="Option in a dropdown on the Register screen: having no category. See GLOSSARY.md">Uncategorised</Trans></option>
                    {(categories.data ?? []).map((group) => (
                      <optgroup key={group.id} label={group.name}>
                        {group.categories.map((one) => (
                          <option key={one.id} value={one.id}>
                            {one.name}
                          </option>
                        ))}
                      </optgroup>
                    ))}
                  </select>
                  {/* Flag, write off or clear, in one act over the selection.
                      Money in and transfer legs are left alone and counted,
                      and the note after says how many. */}
                  <select
                    aria-label={t`Set work expense on the selected rows`}
                    value=""
                    onChange={(e) => {
                      const value = e.target.value;
                      if (!value) return;
                      bulk.mutate(
                        value === "__none" ? { clear_reimbursement: true } : { reimbursement: value },
                      );
                    }}
                    style={{ width: "auto", minWidth: "12em" }}
                  >
                    <option value=""><Trans comment="Option in a dropdown on the Register screen: noun, spending your employer should pay back. See GLOSSARY.md">Work expense…</Trans></option>
                    <option value="expected"><Trans>Work should pay these back</Trans></option>
                    <option value="written_off"><Trans>Written off — work will not pay</Trans></option>
                    <option value="__none"><Trans>Not a work expense</Trans></option>
                  </select>
                  {reimbursable && (
                    <button
                      className="link"
                      disabled={reimbursing.isPending || repaying.length > LINK_MAX_EXPENSES}
                      onClick={() => reimbursing.mutate()}
                      title={
                        repaying.length > LINK_MAX_EXPENSES
                          ? t`At most ${LINK_MAX_EXPENSES} expenses at a time`
                          : t`The money out, repaid by the one payment in`
                      }
                    >
                      <Trans>
                        Link as reimbursement
                      </Trans>
                    </button>
                  )}
                  {linkable && (
                    <button
                      className="link"
                      disabled={linking.isPending}
                      onClick={() => linking.mutate({ link: [picked[0].id, picked[1].id] })}
                      title={t`One row from each account's statement, made the two sides of one transfer`}
                    >
                      <Trans>
                        Link as transfer
                      </Trans>
                    </button>
                  )}
                  {unlinkable && (
                    <button
                      className="link"
                      disabled={linking.isPending}
                      onClick={() => linking.mutate({ unlink: picked[0].id })}
                    >
                      <Trans comment="Button on the Register screen">
                        Unlink transfer
                      </Trans>
                    </button>
                  )}
                  <button className="link" onClick={() => bulk.mutate({ cleared: "cleared" })}>
                    <Trans comment="Button on the Register screen">
                      Mark cleared
                    </Trans>
                  </button>
                  <button className="link" onClick={() => bulk.mutate({ cleared: "uncleared" })}>
                    <Trans comment="Button on the Register screen">
                      Mark uncleared
                    </Trans>
                  </button>
                  <button className="link" onClick={() => setSelected(new Set())}>
                    <Trans comment="Button on the Register screen">
                      Clear selection
                    </Trans>
                  </button>
                </div>
              </div>
            )}
          </div>
        ) : null}
      </div>

      {adding && (
        <Panel title={t`Add a transaction`} onClose={() => setAdding(false)}>
          <QuickEntry
            household={household}
            accounts={accounts.data ?? []}
            payees={payees.data ?? []}
            groups={categories.data ?? []}
            /* The account the filter is on, when it is on exactly one --
               entering rows by hand almost always continues the account you
               were just reading. Several ticked is not an answer to "which
               account", so the form opens on its own first choice. */
            defaultAccountId={accountIds?.length === 1 ? accountIds[0] : ""}
            /* The panel deliberately stays open: entering a handful of rows
               off one receipt is the reason this form is used by hand at all,
               and closing after each would make that five round trips. The
               register behind it updates as they land. */
            onAdded={refresh}
          />
        </Panel>
      )}

      {transferring && (
        <Transfer
          household={household}
          accounts={accounts.data ?? []}
          onClose={() => setTransferring(false)}
          onDone={() => {
            setTransferring(false);
            refresh();
          }}
        />
      )}

      {opened && (
        <TransactionPanel
          txn={openedLive ?? opened}
          household={household}
          accountNameOf={(id) => accountsById.get(id)?.name ?? ""}
          householdId={household.id}
          currency={currencyOf(opened)}
          accountName={accountsById.get(opened.account_id)?.name ?? ""}
          payees={payees.data ?? []}
          groups={categories.data ?? []}
          onClose={() => setOpened(null)}
          onChanged={() => {
            setOpened(null);
            refresh();
          }}
          onSaved={refresh}
        />
      )}
    </div>
  );
}

/** Held apart so "not here yet" is the same list on every render. */
const NO_PAYEES: Payee[] = [];
const NO_GROUPS: CategoryGroup[] = [];

/**
 * One row of the register, drawn again only when something in it changes.
 *
 * Ticking a box or typing in the search box is a render of the whole screen,
 * and with a couple of thousand rows down the page each of them was drawn
 * again for it. So what it is given is either about this row alone, in plain
 * values, or the same from one render to the next.
 */
const RegisterRow = memo(function RegisterRow({
  txn,
  currency,
  accountName,
  otherAccount,
  ticked,
  sent,
  repaidAbove,
  columns,
  several,
  withBalance,
  payees,
  groups,
  onPick,
  onTick,
  onOpen,
  onSaved,
}: {
  txn: Row;
  currency: string;
  accountName: string | undefined;
  /** The account on the other side, for a transfer. */
  otherAccount: string | undefined;
  ticked: boolean;
  /** The row a link was about (#401). */
  sent: boolean;
  /** Drawn under the payment that repaid it. */
  repaidAbove: boolean;
  /** The currencies there are columns for. */
  columns: string[];
  /** Whether there is more than one currency to tell apart. */
  several: boolean;
  withBalance: boolean;
  payees: Payee[];
  groups: CategoryGroup[];
  onPick: (id: string, event: React.MouseEvent) => void;
  onTick: (id: string) => void;
  onOpen: (txn: Row) => void;
  onSaved: () => void;
}) {
  // Its words are looked up as it draws, so a change of language draws it.
  useLingui();
  return (
    <tr
      data-txn={txn.id}
      className={
        (ticked ? "row-pick selected" : "row-pick") + (sent ? " row-sent" : "")
      }
      onClick={(event) => onPick(txn.id, event)}
    >
      <td data-select="true">
        <input
          type="checkbox"
          aria-label={t({ message: `Select ${formatDate(txn.date)}`, comment: "Screen-reader name on the Register screen" })}
          checked={ticked}
          onChange={() => onTick(txn.id)}
          style={{ width: "auto" }}
        />
      </td>
      <td className="transfer-col" data-label={t({ message: "Transfer", context: "noun", comment: "Column name shown beside a value on phones on the Register screen (noun). See GLOSSARY.md" })}>
        <TransferMark txn={txn} otherAccount={otherAccount} />
      </td>
      <td data-label={t({ message: "Date", comment: "Column name shown beside a value on phones on the Register screen: noun. See GLOSSARY.md" })} data-col="date" data-detail-first="true">
        {repaidAbove ? (
          <span
            className="work-child"
            title={t`Repaid by the payment above`}
            aria-label={t`Repaid by the payment above`}
          >
            ↳
          </span>
        ) : null}
        <button className="link" onClick={() => onOpen(txn)}>
          {formatDate(txn.date)}
        </button>
      </td>
      <td
        className="small muted"
        data-label={t({ message: "Account", comment: "Column name shown beside a value on phones on the Register screen: noun, a bank or cash account. See GLOSSARY.md" })}
        title={accountName}
      >
        {accountName ?? "—"}
      </td>
      <EditableCell
        txn={txn}
        field="payee"
        value={txn.payee_name}
        payees={payees}
        onSaved={onSaved}
      />
      <CategoryCell
        txn={txn}
        groups={groups}
        onSaved={onSaved}
      />
      <EditableCell
        txn={txn}
        field="memo"
        value={txn.memo}
        payees={payees}
        onSaved={onSaved}
        mark={workState(txn) === "none" ? null : <WorkMark txn={txn} />}
      />
      {/* Money out and money in are different questions, so they
          get different columns. One signed column makes you read
          a minus sign to answer either of them.

          A row puts its figure in its **own** currency's pair and
          leaves every other pair empty -- which is what makes a
          column of figures a column of one currency, and what
          stops a reader adding down a column that could not be
          added. On a phone the empty cells disappear entirely
          (`td:empty`), so a row is still one line of money. */}
      {columns.map((code, at) => {
        const own = currency === code;
        const last = at === columns.length - 1;
        return (
          <Fragment key={code}>
            <td
              className="amount neg money-open"
              lang={amountLang()}
              data-label={several ? t({ message: `Out ${code}`, comment: "Table cell on the Register screen: money going out" }) : t({ message: "Out", comment: "Table cell on the Register screen: money going out" })}
              data-figure="true"
            >
              {own && txn.amount < 0 ? format(-txn.amount, code) : ""}
            </td>
            <td
              className={last ? "amount pos money-close" : "amount pos"}
              lang={amountLang()}
              data-label={several ? t({ message: `In ${code}`, comment: "Table cell on the Register screen: money coming in" }) : t({ message: "In", comment: "Table cell on the Register screen: money coming in" })}
              data-figure="true"
            >
              {own && txn.amount > 0 ? format(txn.amount, code) : ""}
            </td>
          </Fragment>
        );
      })}
      {withBalance ? (
        <td className="amount muted" data-label={t({ message: "Balance", comment: "Column name shown beside a value on phones on the Register screen: noun, the amount an account holds. See GLOSSARY.md" })}>
          {txn.running_balance === null
            ? ""
            : format(txn.running_balance, currency)}
        </td>
      ) : null}
      <td className="small muted cleared-cell flag-col" data-label={t({ message: "Cleared", comment: "Column name shown beside a value on phones on the Register screen: state, the bank has the row. See GLOSSARY.md" })}>
        <Cleared state={txn.cleared} />
      </td>
      <td className="flag-col" data-label={t({ message: "Source", comment: "Column name shown beside a value on phones on the Register screen: noun, where it came from" })} data-col="source">
        <Source txn={txn} />
        {txn.has_receipt ? <ReceiptMark /> : null}
      </td>
    </tr>
  );
});

/**
 * "Add transaction", as a menu of the two ways in (#143).
 *
 * The menu-button pattern, because that is what a screen reader expects of a
 * button that opens a short list of acts: `aria-haspopup="menu"`, the first
 * item focused on opening, arrows to move, Escape or a click anywhere else
 * to close. Escape and choosing hand focus back to where it was, so the
 * keyboard does not land on the page's first control after a cancel.
 */
function AddMenu({ onSingle, onTransfer }: { onSingle: () => void; onTransfer: () => void }) {
  const [open, setOpen] = useState(false);
  const holder = useRef<HTMLDivElement>(null);
  const button = useRef<HTMLButtonElement>(null);
  const items = useRef<(HTMLButtonElement | null)[]>([]);
  const menuId = useId();

  // Closed by Escape or a click anywhere else, the way the currency "+" is.
  useEffect(() => {
    if (!open) return;
    const away = (event: MouseEvent) => {
      if (!holder.current?.contains(event.target as Node)) setOpen(false);
    };
    const key = (event: KeyboardEvent) => {
      if (event.key !== "Escape") return;
      event.stopPropagation();
      setOpen(false);
      button.current?.focus();
    };
    document.addEventListener("mousedown", away);
    document.addEventListener("keydown", key, true);
    return () => {
      document.removeEventListener("mousedown", away);
      document.removeEventListener("keydown", key, true);
    };
  }, [open]);

  useEffect(() => {
    if (open) items.current[0]?.focus();
  }, [open]);

  const choose = (act: () => void) => {
    setOpen(false);
    act();
  };

  const onItemKey = (event: React.KeyboardEvent, at: number) => {
    const count = items.current.length;
    const to =
      event.key === "ArrowDown"
        ? (at + 1) % count
        : event.key === "ArrowUp"
          ? (at - 1 + count) % count
          : event.key === "Home"
            ? 0
            : event.key === "End"
              ? count - 1
              : null;
    if (to !== null) {
      event.preventDefault();
      items.current[to]?.focus();
    } else if (event.key === "Tab") {
      // Tab leaves the menu the way it leaves anything else, and shuts it.
      setOpen(false);
    }
  };

  const choices = [
    { label: t({ message: "Single transaction", comment: "Label on the Register screen" }), hint: t`One row, typed in by hand`, act: onSingle },
    {
      label: t({ message: "Transfer", context: "noun", comment: "Label on the Register screen (noun). See GLOSSARY.md" }),
      hint: t`Between two of your own accounts — two rows, one act`,
      act: onTransfer,
    },
  ];

  return (
    <div className="add-menu" ref={holder}>
      <button
        ref={button}
        type="button"
        className="primary small-button"
        aria-haspopup="menu"
        aria-expanded={open}
        aria-controls={open ? menuId : undefined}
        onClick={() => setOpen((was) => !was)}
        onKeyDown={(event) => {
          if (event.key === "ArrowDown" && !open) {
            event.preventDefault();
            setOpen(true);
          }
        }}
      >
        <span aria-hidden="true">➕</span> <Trans comment="Button on the Register screen">Add transaction</Trans>{" "}
        <span aria-hidden="true">▾</span>
      </button>
      {open ? (
        <div className="add-menu-list" role="menu" id={menuId} aria-label={t({ message: "Add", comment: "Screen-reader name on the Register screen" })}>
          {choices.map((one, at) => (
            <button
              key={one.label}
              ref={(node) => {
                items.current[at] = node;
              }}
              type="button"
              role="menuitem"
              title={one.hint}
              onClick={() => choose(one.act)}
              onKeyDown={(event) => onItemKey(event, at)}
            >
              {one.label}
            </button>
          ))}
        </div>
      ) : null}
    </div>
  );
}

/**
 * Which currencies the table has columns for.
 *
 * The report's currency toggle is a radio group -- exactly one, never two,
 * because a column adding EUR to GBP would be a number with nothing behind it.
 * The register is a list rather than a matrix, so it can afford the other
 * answer to the same rule: **a pair of columns each**, and a row only ever
 * fills its own pair. Nothing is added across them here either.
 *
 * So these are tick boxes in spirit where the report's are radio buttons, and
 * the vocabulary is deliberately the report's: the same chips, the same
 * heading, the same explanation of why there is no total.
 *
 * The last one on cannot be turned off. A register with no money column is a
 * list of payees.
 */
/**
 * How many currency chips sit beside the heading before the rest go behind a
 * "+" (#123). Four was what fitted beside the accounts picker and the search
 * box when the chips were on the filter line; beside the heading (#143) it is
 * what fits between "Transactions" and the buttons at a laptop width. A
 * household with more than that is rare, and the rest are one click away
 * rather than gone.
 */
export const CURRENCY_CHIPS = 4;

function CurrencyColumns({
  available,
  columns,
  onChange,
}: {
  available: string[];
  columns: string[];
  onChange: (next: string[] | null) => void;
}) {
  const [moreOpen, setMoreOpen] = useState(false);
  const moreHolder = useRef<HTMLDivElement>(null);

  // Closed by Escape or a click anywhere else, the way the accounts picker is.
  useEffect(() => {
    if (!moreOpen) return;
    const away = (event: MouseEvent) => {
      if (!moreHolder.current?.contains(event.target as Node)) setMoreOpen(false);
    };
    const key = (event: KeyboardEvent) => {
      if (event.key !== "Escape") return;
      event.stopPropagation();
      setMoreOpen(false);
    };
    document.addEventListener("mousedown", away);
    document.addEventListener("keydown", key, true);
    return () => {
      document.removeEventListener("mousedown", away);
      document.removeEventListener("keydown", key, true);
    };
  }, [moreOpen]);

  if (available.length < 2) return null;

  const flip = (code: string) => {
    const next = columns.includes(code)
      ? columns.filter((one) => one !== code)
      : available.filter((one) => columns.includes(one) || one === code);
    // Back to `null` when everything is on, so "I turned one off and on again"
    // leaves the filter as it started rather than freezing today's list.
    onChange(next.length === available.length ? null : next);
  };

  const chip = (code: string) => {
    const on = columns.includes(code);
    const last = on && columns.length === 1;
    return (
      <button
        key={code}
        type="button"
        aria-pressed={on}
        disabled={last}
        title={
          last
            ? t`The table needs at least one currency column`
            : on
              ? t`Hide the ${code} columns`
              : t`Show the ${code} columns`
        }
        className={on ? "chip active" : "chip"}
        onClick={() => flip(code)}
      >
        {code}
      </button>
    );
  };

  // `available` is busiest first, so the four on the line are the four most
  // used and the "+" holds the long tail.
  const first = available.slice(0, CURRENCY_CHIPS);
  const rest = available.slice(CURRENCY_CHIPS);
  const restOn = rest.filter((code) => columns.includes(code));

  return (
    <div className="currency-toggle">
      <span className="daterange-label"><Trans comment="Text on the Register screen: noun. See GLOSSARY.md">Currency</Trans></span>
      <div className="daterange-presets" role="group" aria-label={t({ message: "Currencies shown", comment: "Screen-reader name on the Register screen" })}>
        {first.map(chip)}
        {rest.length > 0 ? (
          <div className="currency-more" ref={moreHolder}>
            <button
              type="button"
              className={restOn.length > 0 ? "chip active" : "chip"}
              aria-expanded={moreOpen}
              aria-label={t({ message: plural(rest.length, {
                one: `${rest.length} more currency: ${rest.join(", ")}. ${restOn.length} shown.`,
                other: `${rest.length} more currencies: ${rest.join(", ")}. ${restOn.length} shown.`,
              }), comment: "Screen-reader name of the Register's button for more currencies" })}
              title={
                restOn.length > 0
                  ? t({ message: `Also showing ${restOn.join(", ")}`, comment: "Button on the Register screen" })
                  : t({ message: `${rest.join(", ")} — all hidden`, comment: "Button on the Register screen" })
              }
              onClick={() => setMoreOpen(!moreOpen)}
            >
              +{rest.length}
            </button>
            {/* Right after its button in the page, so Tab walks from the "+"
                straight into the currencies it opened. */}
            {moreOpen ? (
              <div className="currency-more-list" role="group" aria-label={t({ message: "More currencies", comment: "Screen-reader name on the Register screen" })}>
                {rest.map(chip)}
              </div>
            ) : null}
          </div>
        ) : null}
      </div>
      <Hint label={t`why each currency has its own columns`}>
        <p>
          {t`This ledger never converts. Currency lives on the account and there is no exchange rate stored anywhere, so one Out column holding ${listText(available)} would be a column nobody could add up.`}
        </p>
        <p className="muted small" style={{ marginBottom: 0 }}>
          <Trans>
            Each currency gets its own Out and In instead, and a row only ever fills its own.
            Turning one off hides its rows as well as its columns — the table says how many.
          </Trans>
        </p>
      </Hint>
    </div>
  );
}

/**
 * A payee or memo you can change without leaving the row.
 *
 * Correcting an imported payee is the single most repeated act on this screen,
 * and it cost four clicks: open the panel, change one field, save, close. Here
 * the cell is a button; clicking it swaps in an input on the spot. Enter or
 * moving away saves, Escape puts it back.
 *
 * It still writes through the ordinary PATCH, so it opens a batch of one and
 * the History screen can undo it exactly like an edit made in the panel. An
 * inline edit is not a lesser kind of change.
 *
 * A locked row stays plain text: the service refuses to edit one, and
 * offering an input that always fails is worse than not offering it.
 */
/**
 * What a column is drawn at before anybody has measured it.
 *
 * Only reached for a column that appears *after* the first drag -- a
 * currency turned back on, a balance that exists only under a date sort on
 * one account. Every column on screen at the first drag is measured instead.
 */
function fallbackWidth(key: string): number {
  if (key === "select") return 28;
  if (key === "transfer") return 20;
  if (key === "cleared" || key === "source") return 44;
  if (key.startsWith("out-") || key.startsWith("in-") || key === "balance") return 110;
  return 140;
}

/**
 * The right-hand edge of a heading, to drag (#74).
 *
 * A `separator` with a value is how ARIA spells a splitter, so a keyboard
 * gets it too: Tab to it, arrows move it, Enter puts every column back.
 * Double-click does the same for a pointer. Not on a phone -- there are no
 * headings there to have edges; each row is a card.
 */
function ColumnEdge({
  column,
  label,
  widths,
}: {
  column: string;
  label: string;
  widths: ReturnType<typeof useColumnWidths>;
}) {
  return (
    <span
      className="col-resizer"
      role="separator"
      aria-orientation="vertical"
      aria-label={t`Width of the ${label} column`}
      aria-valuenow={widths.widths[column]}
      aria-valuemin={MIN_WIDTH}
      tabIndex={0}
      title={t`Drag to resize · double-click to reset every column`}
      onPointerDown={(event) => widths.startDrag(column, event)}
      onClick={(event) => event.stopPropagation()}
      onDoubleClick={(event) => {
        event.stopPropagation();
        widths.reset();
      }}
      onKeyDown={(event) => widths.onKey(column, event)}
    />
  );
}

function EditableCell({
  txn,
  field,
  value,
  payees,
  onSaved,
  mark,
}: {
  txn: Transaction;
  field: "payee" | "memo";
  value: string | null;
  payees: Payee[];
  onSaved: () => void;
  /**
   * A pill at the cell's right-hand edge, outside the edit button -- the
   * memo's W (#143). The text beside it truncates to make room. Outside the
   * button so a click on it is a click on the row, which is what it was in
   * the Source cell: it selects the row rather than opening the editor.
   */
  mark?: ReactNode;
}) {
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState(value ?? "");

  const save = useMutation({
    mutationFn: (next: string) =>
      api.patch<Transaction>(`/transactions/${txn.id}`, {
        ...(field === "payee"
          ? { payee_name: next.trim() || null, clear_payee: !next.trim() }
          : { memo: next.trim() || null, clear_memo: !next.trim() }),
      }),
    onSuccess: () => {
      setEditing(false);
      onSaved();
    },
  });

  const locked = txn.cleared === "reconciled";
  const shown = value || "";
  const editWords =
    field === "memo"
      ? { edit: t`Edit the memo`, named: (text: string) => t`${text} — edit the memo` }
      : { edit: t`Edit the payee`, named: (text: string) => t`${text} — edit the payee` };

  function commit(next: string = draft) {
    // Nothing typed, nothing to record: a no-op PATCH would still open a batch
    // and leave a change with no change in it on the History screen.
    if (next.trim() === (value ?? "").trim()) {
      setEditing(false);
      return;
    }
    save.mutate(next);
  }

  if (!editing) {
    // What the cell says. Wrapped with its pill for the memo; bare for the
    // payee, whose cell has nothing beside it.
    const text = locked ? (
      // A locked row has no button, and the padding lives on the button --
      // so without this the text sat flush against the cell edge and every
      // locked row was nine pixels out of line with the rest of its column.
      <span className="cell-static" title={shown || undefined}>
        {shown || <span className="muted">—</span>}
      </span>
    ) : (
      <button
        type="button"
        className="cell-edit"
        /* The full text first when there is any: a truncated memo's whole
           point is that the rest of it is one hover away. What the button
           does is obvious from the shape of the cell; what it says is not,
           once it ends in an ellipsis. */
        title={shown ? `${shown}\n\n${t`Click to edit`}` : editWords.edit}
        aria-label={shown ? editWords.named(shown) : editWords.edit}
        onClick={() => {
          setDraft(value ?? "");
          setEditing(true);
        }}
      >
        {shown || <span className="muted">—</span>}
      </button>
    );
    return (
      <td
        /* `memo-cell` is what keeps a memo on one line. A memo is free text
           and the panel's box takes newlines, so one row holding three lines
           made every other row in the table taller than it needed to be and
           the register scanned as a ragged list. The cell truncates instead;
           the whole text is on hover, in the accessible name, and in the panel
           the date opens. Nothing is lost, and the row is a row. */
        className={field === "memo" ? "small muted editable memo-cell" : "editable"}
        data-label={field === "memo" ? t({ message: "Memo", comment: "Table cell on the Register screen: noun, the free-text line of a transaction. See GLOSSARY.md" }) : t({ message: "Payee", comment: "Table cell on the Register screen: noun, who was paid or who paid. See GLOSSARY.md" })}
        /* Marks a cell whose only content is the em dash standing in for
           nothing. On a phone the row is a card, and a line reading "MEMO —"
           is a line spent saying there is nothing to say -- the stylesheet
           drops it there and keeps it in the table, where the column has to
           stay aligned. */
        data-empty={shown || mark ? undefined : "true"}
        /* The headline of the card on a phone. See `data-primary` in the
           stylesheet -- the same two markers do this on every screen. */
        data-primary={field === "payee" ? "true" : undefined}
      >
        {field === "memo" ? (
          <div className="memo-line">
            {text}
            {mark}
          </div>
        ) : (
          text
        )}
      </td>
    );
  }

  return (
    <td className="editing">
      {field === "payee" ? (
        <Combobox
          value={draft}
          onChange={setDraft}
          options={payees.map((one) => one.name)}
          aria-label={t({ message: "Payee", comment: "Screen-reader name on the Register screen: noun, who was paid or who paid. See GLOSSARY.md" })}
          autoFocus
          onCommit={commit}
          onCancel={() => setEditing(false)}
        />
      ) : (
        <input
          value={draft}
          autoFocus
          aria-label={t({ message: "Memo", comment: "Screen-reader name on the Register screen: noun, the free-text line of a transaction. See GLOSSARY.md" })}
          onChange={(e) => setDraft(e.target.value)}
          onBlur={() => commit()}
          onKeyDown={(e) => {
            if (e.key === "Enter") {
              e.preventDefault();
              commit();
            } else if (e.key === "Escape") {
              e.preventDefault();
              setEditing(false);
            }
          }}
        />
      )}
      {save.isPending ? <span className="small muted"> {t({ message: "saving…", comment: "Table cell on the Register screen" })}</span> : null}
      {save.error ? <div className="small neg">{(save.error as Error).message}</div> : null}
    </td>
  );
}

/**
 * Which category a piece of typed text means.
 *
 * Module level because three places ask the question now -- the cell in the
 * list, the transaction panel and the entry form -- and three copies of this
 * would eventually disagree about what "groc" resolves to.
 *
 * Exact wins over partial so that typing a name in full is never ambiguous
 * with a longer one containing it: "Travel" must not be undecidable because
 * "Business Travel" also exists. Only a single partial match commits, because
 * two matches is not a decision the app should make on somebody's behalf.
 */
function resolveCategory(
  all: { id: string; name: string; full_name: string }[],
  text: string,
): { id: string | null } | "ambiguous" {
  const needle = fold(text);
  if (!needle) return { id: null };

  for (const one of all) {
    if (fold(one.full_name) === needle || fold(one.name) === needle) return { id: one.id };
  }
  const hits = all.filter(
    (one) => fold(one.full_name).includes(needle) || fold(one.name).includes(needle),
  );
  if (hits.length === 1) return { id: hits[0].id };
  return "ambiguous";
}

/**
 * The category field, for a form rather than a cell.
 *
 * Same typing and the same resolution as `CategoryCell`, because a picker that
 * behaves one way in the register and another in the panel beside it is two
 * things to learn. What differs is only when it commits: a cell saves the row
 * on leaving the field, a form holds the choice until the form is saved.
 *
 * `onPick` is called once per choice: when one is taken from the list, or the
 * field is left or Entered with text that names one -- not for each option the
 * arrows pass over, and not again when the field is left holding the choice
 * just taken. The transaction panel saves on it (#462).
 */
function CategoryChooser({
  groups,
  value,
  onPick,
}: {
  groups: CategoryGroup[];
  value: string | null;
  onPick: (id: string | null) => void;
}) {
  const all = useMemo(() => groups.flatMap((group) => group.categories), [groups]);
  const labels = useMemo(() => all.map((one) => one.full_name), [all]);

  const [typed, setTyped] = useState(
    () => all.find((one) => one.id === value)?.full_name ?? "",
  );
  const [unmatched, setUnmatched] = useState(false);

  // The row can change under the panel -- a save that came back with a
  // category a payee rule decided, or another tab. Follow it rather than
  // showing a value the transaction no longer has.
  //: The choice last handed to `onPick`, or the value it came in with. A
  //: taken suggestion is picked at once and the blur after it commits the
  //: same text; saying it twice would save it twice.
  const said = useRef(value);
  useEffect(() => {
    setTyped(all.find((one) => one.id === value)?.full_name ?? "");
    said.current = value;
  }, [value, all]);

  function commit(next: string = typed) {
    const answer = resolveCategory(all, next);
    if (answer === "ambiguous") {
      setUnmatched(true);
      return;
    }
    setUnmatched(false);
    if (answer.id === said.current) return;
    said.current = answer.id;
    onPick(answer.id);
  }

  if (groups.length === 0) {
    return (
      <p className="small muted" style={{ margin: "6px 0 0" }}>
        <Trans>
          No categories yet — add some on the Categories screen.
        </Trans>
      </p>
    );
  }

  return (
    <>
      <Combobox
        value={typed}
        onChange={(next) => {
          setTyped(next);
          setUnmatched(false);
        }}
        options={labels}
        browse
        limit={Infinity}
        placeholder={t`type any part`}
        aria-label={t({ message: "Category", comment: "Screen-reader name on the Register screen: noun, what a transaction was for. See GLOSSARY.md" })}
        onCommit={commit}
        onTake={(option) => commit(option)}
        onCancel={() => setUnmatched(false)}
      />
      {unmatched ? (
        <div className="small neg"><Trans>No single category matches that. Keep typing, or empty it.</Trans></div>
      ) : null}
    </>
  );
}

/**
 * The category, typed rather than picked.
 *
 * A select was tried first and is wrong for this list: thirty categories under
 * five headings means scrolling to find one you already know the name of. Here
 * you type any part of it -- "mortgage" finds "Bills: Rent / Mortgage",
 * "quality" finds everything under that heading -- and Tab commits it.
 *
 * Tab, specifically. Correcting categories is done in runs, down a column, and
 * the hand is already on Tab to get to the next row. So leaving the field
 * saves, rather than needing Enter and then Tab.
 */
function CategoryCell({
  txn,
  groups,
  onSaved,
}: {
  txn: Transaction;
  groups: CategoryGroup[];
  onSaved: () => void;
}) {
  const [editing, setEditing] = useState(false);
  const [typed, setTyped] = useState("");
  const [unmatched, setUnmatched] = useState(false);

  const all = useMemo(() => groups.flatMap((group) => group.categories), [groups]);
  const labels = useMemo(() => all.map((one) => one.full_name), [all]);

  const save = useMutation({
    mutationFn: (categoryId: string | null) =>
      api.patch<Transaction>(`/transactions/${txn.id}`, {
        category_id: categoryId,
        clear_category: categoryId === null,
      }),
    onSuccess: () => {
      setEditing(false);
      setUnmatched(false);
      onSaved();
    },
  });

  const locked = txn.cleared === "reconciled";
  const transfer = isTransferLeg(txn);

  function commit(next: string = typed) {
    const answer = resolveCategory(all, next);
    if (answer === "ambiguous") {
      // Left open rather than guessed at, and rather than silently discarded.
      setUnmatched(true);
      return;
    }
    if (answer.id === (txn.category_id ?? null)) {
      setEditing(false);
      setUnmatched(false);
      return;
    }
    save.mutate(answer.id);
  }

  function open() {
    setTyped(txn.category_name ?? "");
    setUnmatched(false);
    setEditing(true);
  }

  if (transfer) {
    // Not a button: there is nothing to choose. A transfer is not spending, so
    // the server refuses a category on it (#124), and a cell offering one
    // would be a control that always fails.
    return (
      <td className="small editable" data-label={t({ message: "Category", comment: "Column name shown beside a value on phones on the Register screen: noun, what a transaction was for. See GLOSSARY.md" })}>
        <span
          className="cell-static muted"
          title={t`A transfer moves money between your own accounts, so it is not spending and has no category`}
        >
          <Trans>
            No category needed
          </Trans>
        </span>
      </td>
    );
  }

  if (!editing) {
    return (
      <td className="small editable" data-label={t({ message: "Category", comment: "Column name shown beside a value on phones on the Register screen: noun, what a transaction was for. See GLOSSARY.md" })}>
        {locked ? (
          <span className="cell-static">
            {txn.category_name ?? <span className="muted">—</span>}
          </span>
        ) : (
          <button
            type="button"
            className="cell-edit"
            /* The full name first, for the same reason the memo cell does it:
               "Quality of Life: Subscriptions" is wider than the column. */
            title={
              txn.category_name
                ? `${txn.category_name}\n\n${t`Click to change`}`
                : t`Set the category`
            }
            onClick={open}
          >
            {txn.category_name ?? (
              <span className="muted">
                <Trans comment="Button on the Register screen: show only the rows with no category. See GLOSSARY.md">uncategorised</Trans>
              </span>
            )}
          </button>
        )}
      </td>
    );
  }

  return (
    <td className="editing" data-label={t({ message: "Category", comment: "Column name shown beside a value on phones on the Register screen: noun, what a transaction was for. See GLOSSARY.md" })}>
      <Combobox
        value={typed}
        onChange={(next) => {
          setTyped(next);
          setUnmatched(false);
        }}
        options={labels}
        browse
        limit={Infinity}
        placeholder={t`type any part`}
        aria-label={t({ message: "Category", comment: "Screen-reader name on the Register screen: noun, what a transaction was for. See GLOSSARY.md" })}
        autoFocus
        onCommit={commit}
        onCancel={() => {
          setEditing(false);
          setUnmatched(false);
        }}
      />
      {unmatched ? (
        <div className="small neg"><Trans>No single category matches that. Keep typing, or empty it.</Trans></div>
      ) : null}
      {save.error ? <div className="small neg">{(save.error as Error).message}</div> : null}
    </td>
  );
}

/** Same folding the Combobox ranks with, so what matches is what was offered. */
function fold(text: string): string {
  return text
    .normalize("NFD")
    .replace(/\p{Diacritic}/gu, "")
    .trim()
    .toLowerCase();
}

function QuickEntry({
  household,
  accounts,
  payees,
  groups,
  defaultAccountId,
  onAdded,
}: {
  household: Household;
  accounts: Account[];
  payees: Payee[];
  groups: CategoryGroup[];
  defaultAccountId: string;
  onAdded: () => void;
}) {
  const [accountId, setAccountId] = useState(defaultAccountId || accounts[0]?.id || "");
  const [date, setDate] = useState(localToday());
  const [payee, setPayee] = useState("");
  const [outflow, setOutflow] = useState("");
  const [inflow, setInflow] = useState("");
  const [memo, setMemo] = useState("");
  const [categoryId, setCategoryId] = useState<string | null>(null);
  const dateRef = useRef<HTMLInputElement>(null);

  const account = accounts.find((a) => a.id === accountId) ?? accounts[0];
  const currency = account?.currency ?? household.base_currency;
  const payeeNames = useMemo(() => payees.map((one) => one.name), [payees]);

  const add = useMutation({
    mutationFn: () =>
      api.post<Transaction>(`/households/${household.id}/transactions`, {
        account_id: account?.id,
        date,
        amount: signedAmount ?? 0,
        payee_name: payee.trim() || null,
        category_id: categoryId,
        memo: memo.trim() || null,
      }),
    onSuccess: () => {
      // Keep the date: entering by hand is a run of rows on nearby days.
      setPayee("");
      setOutflow("");
      setInflow("");
      setMemo("");
      // The category is not kept. A payee rule may decide one, and holding the
      // last choice would silently override it on the next row.
      setCategoryId(null);
      dateRef.current?.focus();
      onAdded();
    },
  });

  // Whichever box has a number decides the sign, so nobody types a minus.
  const out = parse(outflow, currency);
  const inn = parse(inflow, currency);
  const signedAmount = out !== null ? -Math.abs(out) : inn !== null ? Math.abs(inn) : null;
  const ready = Boolean(account) && signedAmount !== null;

  function onKeyDown(event: React.KeyboardEvent) {
    if (event.key === "Enter" && ready && !add.isPending) {
      event.preventDefault();
      add.mutate();
    }
  }

  if (accounts.length === 0) {
    return (
      <p className="muted small">
        <Trans>Add an account before entering transactions.</Trans>
      </p>
    );
  }

  return (
    <div onKeyDown={onKeyDown}>
      <Problem error={add.error} />
      <div className="row">
        <Field label={t({ message: "Account", comment: "Label of a form field on the Register screen: noun, a bank or cash account. See GLOSSARY.md" })}>
          <select value={account?.id} onChange={(e) => setAccountId(e.target.value)}>
            {accounts.map((one) => (
              <option key={one.id} value={one.id}>
                {one.name}
              </option>
            ))}
          </select>
        </Field>
        <Field label={t({ message: "Date", comment: "Label of a form field on the Register screen: noun. See GLOSSARY.md" })}>
          <input ref={dateRef} type="date" value={date} onChange={(e) => setDate(e.target.value)} />
        </Field>
        <Field label={t({ message: "Payee", comment: "Label of a form field on the Register screen: noun, who was paid or who paid. See GLOSSARY.md" })}>
          <Combobox
            value={payee}
            onChange={setPayee}
            options={payeeNames}
            placeholder={t`Who was paid`}
            aria-label={t({ message: "Payee", comment: "Screen-reader name on the Register screen: noun, who was paid or who paid. See GLOSSARY.md" })}
          />
        </Field>
        {/* Beside the payee, because the two are chosen together and a rule may
            decide this one from that one. Same typing and the same resolution
            as the register's own cell -- a picker that behaves differently in
            the panel from the list is two things to learn. */}
        <Field label={t({ message: "Category", comment: "Label of a form field on the Register screen: noun, what a transaction was for. See GLOSSARY.md" })}>
          <CategoryChooser groups={groups} value={categoryId} onPick={setCategoryId} />
        </Field>
        <Field label={t({ message: `Out (${currency})`, comment: "Label of a form field on the Register screen" })}>
          <input
            value={outflow}
            onChange={(e) => {
              setOutflow(e.target.value);
              if (e.target.value) setInflow("");
            }}
            placeholder={t`12,34`}
            inputMode="decimal"
          />
        </Field>
        <Field label={t({ message: `In (${currency})`, comment: "Label of a form field on the Register screen" })}>
          <input
            value={inflow}
            onChange={(e) => {
              setInflow(e.target.value);
              if (e.target.value) setOutflow("");
            }}
            placeholder={t`12,34`}
            inputMode="decimal"
          />
        </Field>
        <Field label={t({ message: "Memo", comment: "Label of a form field on the Register screen: noun, the free-text line of a transaction. See GLOSSARY.md" })}>
          <input value={memo} onChange={(e) => setMemo(e.target.value)} />
        </Field>
        <button className="primary" disabled={!ready || add.isPending} onClick={() => add.mutate()}>
          <Trans comment="Button on the Register screen: verb">
            Add
          </Trans>
        </button>
      </div>
      <p className="small muted" style={{ marginTop: 8 }}>
        <Trans>
          Put the number in Out or In — no minus signs. Press Enter to add and go straight to
          the next row.
        </Trans>
      </p>
    </div>
  );
}

/**
 * Where an imported row came from, in the bank's own words.
 *
 * A transaction outlives the statement it arrived on. Once the file is gone
 * this is the only account of what the bank actually wrote -- which is the
 * difference between "why is this EUR 45 here" having an answer and not.
 */
export function Origin({ transactionId }: { transactionId: string }) {
  const [open, setOpen] = useState(false);
  const origin = useQuery({
    queryKey: ["origin", transactionId],
    queryFn: () => api.get<TransactionOrigin>(`/transactions/${transactionId}/origin`),
    enabled: open,
    retry: false,
  });

  if (!open) {
    return (
      <p className="small">
        <button className="link" onClick={() => setOpen(true)}>
          <Trans>
            Where did this come from?
          </Trans>
        </button>
      </p>
    );
  }

  if (origin.isLoading)
    return (
      <p className="small muted">
        <Trans comment="Sentence on the Register screen">Looking…</Trans>
      </p>
    );
  if (origin.error)
    return (
      <p className="small muted">
        <Trans>This one was entered by hand.</Trans>
      </p>
    );

  const found = origin.data!;
  if (found.kind === "one_time_import") return <OneTimeOrigin found={found} />;
  return (
    <div className="card" style={{ marginBottom: 12 }}>
      <p className="small muted" style={{ marginBottom: 6 }}>
        <Trans>
          Imported from <strong>{found.filename ?? t({ message: "a statement", comment: "Sentence on the Register screen" })}</strong>, line {found.line_no}, on{" "}
          {formatInstant(found.imported_at)}.
        </Trans>
      </p>
      {/* An agent import reaches here like any other -- it goes through the
          same staging path, which is the point of the agent API being a second
          front door rather than a second write path. The line above names the
          agent's own description of what it read, which is the closest thing
          to a file there is; this says who was holding the pen. Without it a
          row a program created and a row somebody uploaded read identically.
          Issue #57. */}
      {found.via ? (
        <p className="small muted" style={{ marginBottom: 6 }}>
          <Trans>
            Staged through the agent API by <strong>{found.via}</strong>.
          </Trans>
        </p>
      ) : null}
      {found.payee_original ? (
        <p className="small muted" style={{ marginBottom: 6 }}>
          <Trans>
            The bank called it <span className="mono">{found.payee_original}</span>.
          </Trans>
        </p>
      ) : null}
      {found.bank ? (
        <dl className="origin">
          {Object.entries(found.bank).map(([key, value]) => (
            <div key={key} style={{ display: "contents" }}>
              <dt>{key}</dt>
              <dd className="mono">{String(value)}</dd>
            </div>
          ))}
        </dl>
      ) : null}
      <details>
        <summary className="small muted"><Trans>The line exactly as it arrived</Trans></summary>
        <p className="mono small" style={{ wordBreak: "break-all", marginTop: 6 }}>
          {found.raw}
        </p>
      </details>
    </div>
  );
}

/**
 * A row another app's history brought in (#183).
 *
 * A one-time import keeps no statement lines -- it reads a whole export once
 * -- so there is no "line 12" and no raw text to show. What there is: which
 * app, how it was read, the file or the plan, and when. Without this the panel
 * said such a row was entered by hand, which is the one thing it was not.
 * The bank's own text is shown when the other app kept it (YNAB's API does,
 * its CSV does not, #265).
 */
function OneTimeOrigin({ found }: { found: TransactionOrigin }) {
  const app = found.workflow ?? t({ message: "another app", comment: "Label on the Register screen" });
  const how =
    found.workflow_via === "api"
      ? t`${app}, via the ${app} API`
      : found.workflow_via === "csv"
        ? t`${app}, via its CSV export`
        : app;
  const what = found.filename ? (
    <Trans comment="Label on the Register screen">
      the file <strong>{found.filename}</strong>
    </Trans>
  ) : found.plan_name ? (
    <Trans comment="Label on the Register screen">
      the plan <strong>{found.plan_name}</strong>
    </Trans>
  ) : null;
  const when = formatInstant(found.imported_at);
  return (
    <div className="card" style={{ marginBottom: 12 }}>
      <p className="small muted" style={{ marginBottom: 6 }}>
        {what ? (
          <Trans>
            Brought in by the <strong>One-time Import</strong> from {how}, reading {what}, on{" "}
            {when}.
          </Trans>
        ) : (
          <Trans>
            Brought in by the <strong>One-time Import</strong> from {how}, on {when}.
          </Trans>
        )}
      </p>
      {found.payee_original ? (
        <p className="small muted" style={{ marginBottom: 6 }}>
          <Trans>
            The bank called it <span className="mono">{found.payee_original}</span>, as {app} kept
            it.
          </Trans>
        </p>
      ) : null}
      <p className="small muted" style={{ margin: 0 }}>
        <Trans>
          The whole import is one entry in History, and undoing it there takes every row it brought
          in back out.
        </Trans>
      </p>
    </div>
  );
}

/**
 * Everything that has ever happened to this one row.
 *
 * `Audit Log Decision.md` sold this as the headline capability -- *"why is this
 * EUR 45 here?"*, answered by walking `changes` for one `row_id` -- and
 * `Change.household_id` was denormalised with an index built for exactly this
 * query. It had an endpoint and no screen. This is the screen.
 *
 * The sentences come from the same engine as the History list, deliberately:
 * "what happened to this transaction" and "what happened to this household" are
 * the same question at two scopes, and two ways of putting a change into words
 * would eventually disagree about one.
 */
function TransactionHistory({
  householdId,
  transactionId,
}: {
  householdId: string;
  transactionId: string;
}) {
  const history = useQuery({
    queryKey: ["row-history", transactionId],
    queryFn: () =>
      api.get<Change[]>(
        `/households/${householdId}/changes?table=transactions&row_id=${transactionId}`,
      ),
  });

  const entries = history.data ?? [];

  return (
    <section>
      <h3 className="section-title"><Trans>What has happened to this</Trans></h3>
      <Problem error={history.error} />
      {history.isLoading ? (
        <p className="muted small"><Trans>Reading the log…</Trans></p>
      ) : entries.length === 0 ? (
        <p className="muted small" style={{ margin: 0 }}>
          <Trans>
            Nothing recorded. Rows created before the audit log existed have no history.
          </Trans>
        </p>
      ) : (
        <ol className="row-history">
          {entries.map((entry) => (
            <li key={entry.seq}>
              <div className="small muted">
                {formatInstant(entry.at)}
                {entry.actor_name || entry.via ? (
                  <>
                    {" · "}
                    <Actor name={entry.actor_name} via={entry.via} />
                  </>
                ) : null}
              </div>
              <div className="small">{summaryOf(entry)}</div>
            </li>
          ))}
        </ol>
      )}
    </section>
  );
}

/**
 * Dividing one transaction into the parts it was really made of.
 *
 * Built around the same number the reconciliation screen is: what is left to
 * account for. A split that does not add up is not a split -- it is an edit and
 * a new transaction sharing a name, and it would move the account's balance
 * while looking like a reclassification. So the button stays off until the
 * remainder is zero, and the service refuses it as well.
 *
 * The original is replaced rather than kept as a parent. Every part is an
 * ordinary transaction, so nothing in the register, no balance and no future
 * report has to know a split happened -- which is exactly what the previous
 * build got wrong by keeping a parent row that was itself a transaction.
 */
export function SplitPanel({
  txn,
  currency,
  groups,
  onClose,
  onDone,
}: {
  txn: Transaction;
  currency: string;
  groups: CategoryGroup[];
  onClose: () => void;
  onDone: () => void;
}) {
  type Part = { amount: string; categoryId: string; memo: string };
  const blank = (): Part => ({ amount: "", categoryId: "", memo: "" });

  // Opens split evenly, because that is the common case and it means the
  // panel arrives already adding up. It used to open with the whole amount on
  // part one and part two empty, so the first thing it said was "one part is
  // still empty" -- the screen telling you off for its own starting state.
  const spread = (count: number, keep: Part[] = []): Part[] => {
    const figures = equalParts(txn.amount, count);
    return figures.map((figure, index) => ({
      amount: toInput(figure, currency),
      // The original's category rides on the first part; anything already
      // chosen on a part that still exists stays where it was put.
      categoryId: keep[index]?.categoryId ?? (index === 0 ? (txn.category_id ?? "") : ""),
      memo: keep[index]?.memo ?? "",
    }));
  };

  const [parts, setParts] = useState<Part[]>(() => spread(2));
  // What the panel opened with. Anything else is work that closing would throw
  // away, so the backdrop stops closing it and Escape, the cross and "Not now"
  // ask first (#28).
  const [opened] = useState(() => JSON.stringify(parts));
  const dirty = JSON.stringify(parts) !== opened;
  const [asking, setAsking] = useState(false);
  const leave = () => (dirty ? setAsking(true) : onClose());

  const save = useMutation({
    mutationFn: () =>
      api.post<Transaction[]>(`/transactions/${txn.id}/split`, {
        parts: parts.map((part, index) => ({
          amount: amounts[index],
          category_id: part.categoryId || null,
          memo: part.memo.trim() || null,
        })),
      }),
    onSuccess: onDone,
  });

  // Magnitudes, with the direction taken from the row being split. The rest of
  // the app never asks anyone to type a minus sign -- quick entry has separate
  // Out and In boxes for exactly that reason -- and `toInput` returns an
  // absolute value to match, so reading these as signed turned a -22.48 into a
  // +22.48 and told the user they were 44.96 out.
  const sign = txn.amount < 0 ? -1 : 1;

  // An empty part is not a typo, it is a part you have not filled in yet --
  // the panel opens with one, and greeting somebody with "that isn't an amount"
  // before they have typed anything is the screen telling them off for its own
  // starting state.
  const amounts = parts.map((part) => {
    if (part.amount.trim() === "") return null;
    const magnitude = parse(part.amount, currency);
    return magnitude === null ? null : sign * Math.abs(magnitude);
  });
  const anyUnreadable = parts.some(
    (part, index) => part.amount.trim() !== "" && amounts[index] === null,
  );
  const anyBlank = parts.some((part) => part.amount.trim() === "");
  const assigned = amounts.reduce((sum: number, one) => sum + (one ?? 0), 0);
  const left = txn.amount - assigned;
  const balanced =
    !anyUnreadable && !anyBlank && left === 0 && amounts.every((one) => one !== 0);

  function change(index: number, patch: Partial<Part>) {
    setParts(parts.map((part, at) => (at === index ? { ...part, ...patch } : part)));
  }

  // Two or three parts get the bar. Past that the segments are too thin to
  // grab, and the typed amounts work the way they always have.
  const barred = parts.length <= 3;
  const magnitudes = amounts.map((one) => (one === null ? null : Math.abs(one)));
  const drawable = balanced ? magnitudes.map((one) => one ?? 0) : null;

  // With the bar, typing one part moves its neighbour by the same amount, so
  // the parts keep adding up while the figure is still being typed. When the
  // neighbour cannot cover it, what was typed stays and the remainder shows.
  function typeAmount(index: number, text: string) {
    const typed = text.trim() === "" ? null : parse(text, currency);
    const moved =
      barred && typed !== null
        ? retype(magnitudes, Math.abs(txn.amount), index, Math.abs(typed))
        : null;
    setParts(
      parts.map((part, at) =>
        at === index
          ? { ...part, amount: text }
          : moved && moved[at] !== magnitudes[at]
            ? { ...part, amount: toInput(moved[at], currency) }
            : part,
      ),
    );
  }

  function drag(sizes: number[]) {
    setParts(parts.map((part, at) => ({ ...part, amount: toInput(sizes[at], currency) })));
  }

  return (
    <Panel title={t`Split this transaction`} onClose={leave} dirty={dirty} wide>
      <Problem error={save.error} />
      <p className="muted small" style={{ marginTop: 0 }}>
        {txn.payee_name
          ? t`${format(txn.amount, currency)} · ${txn.payee_name} on ${formatDate(txn.date)}. The parts replace it, so they have to come to the same amount. No minus signs — every part goes the same way the original did.`
          : t`${format(txn.amount, currency)} on ${formatDate(txn.date)}. The parts replace it, so they have to come to the same amount. No minus signs — every part goes the same way the original did.`}
      </p>

      <div className={balanced ? "difference agreed" : "difference apart"}>
        <div>
          <strong>
            {anyUnreadable
              ? t`That isn't an amount in ${currency}`
              : left === 0 && anyBlank
                ? t`One part is still empty`
                : left === 0
                  ? t`It adds up`
                  : t`${format(Math.abs(left), currency)} left to account for`}
          </strong>
          <span className="small">
            {balanced
              ? t`Every part of the original is accounted for.`
              : t`Change a part, or add another.`}
          </span>
        </div>
      </div>

      {barred ? (
        drawable ? (
          <SplitBar magnitudes={drawable} currency={currency} onChange={drag} />
        ) : (
          <p className="small muted split-bar-help">
            <Trans>
              The bar comes back once the parts add up.
            </Trans>
          </p>
        )
      ) : null}

      <div className="split-parts">
        {parts.map((part, index) => (
          <div className="split-part" key={index}>
            <Field
              label={
                <>
                  {barred ? (
                    <span className={`split-swatch split-seg-${index + 1}`} aria-hidden="true" />
                  ) : null}
                  {t({ message: `Part ${index + 1} (${currency})`, comment: "Text on the Register screen" })}
                </>
              }
            >
              <input
                value={part.amount}
                inputMode="decimal"
                autoFocus={index === 1}
                onChange={(e) => typeAmount(index, e.target.value)}
              />
            </Field>
            <Field label={t({ message: "Category", comment: "Label of a form field on the Register screen: noun, what a transaction was for. See GLOSSARY.md" })}>
              {/* A select whose only option is "Uncategorised" looks like a
                  broken picker rather than an empty ledger, and that is how
                  this screen was read. Say which it is. */}
              {groups.length === 0 ? (
                <p className="small muted" style={{ margin: "6px 0 0" }}>
                  <Trans>
                    No categories yet — add some on the Categories screen.
                  </Trans>
                </p>
              ) : (
                <select
                  value={part.categoryId}
                  onChange={(e) => change(index, { categoryId: e.target.value })}
                >
                  <option value=""><Trans comment="Option in a dropdown on the Register screen: having no category. See GLOSSARY.md">Uncategorised</Trans></option>
                  {groups.map((group) => (
                    <optgroup key={group.id} label={group.name}>
                      {group.categories.map((one) => (
                        <option key={one.id} value={one.id}>
                          {one.name}
                        </option>
                      ))}
                    </optgroup>
                  ))}
                </select>
              )}
            </Field>
            <Field label={t({ message: "Memo", comment: "Label of a form field on the Register screen: noun, the free-text line of a transaction. See GLOSSARY.md" })}>
              <input
                value={part.memo}
                placeholder={txn.memo ?? ""}
                onChange={(e) => change(index, { memo: e.target.value })}
              />
            </Field>
            <button
              className="link"
              disabled={parts.length <= 2}
              title={parts.length <= 2 ? t`A split needs at least two parts` : t`Remove this part`}
              onClick={() => {
                const kept = parts.filter((_, at) => at !== index);
                setParts(spread(kept.length, kept));
              }}
            >
              <Trans comment="Button on the Register screen: verb">
                Remove
              </Trans>
            </button>
          </div>
        ))}
      </div>

      <div className="row" style={{ marginTop: 12 }}>
        <button
          disabled={parts.length >= 5}
          title={parts.length >= 5 ? t`Five parts is the most` : ""}
          onClick={() => setParts(spread(parts.length + 1, parts))}
        >
          <Trans>
            Add a part
          </Trans>
        </button>
        {/* Adding a part re-divides evenly, so the usual case needs no
            arithmetic from anybody. This puts it back after hand-editing,
            which is the only way to undo a typo without reopening the panel. */}
        <button onClick={() => setParts(spread(parts.length, parts))}>
          <Trans comment="Button on the Register screen: verb, divide a transaction into equal parts">Split equally</Trans>
        </button>
        {left !== 0 && !anyUnreadable && parts.length < 5 ? (
          <button
            onClick={() =>
              setParts([...parts, { ...blank(), amount: toInput(left, currency) }])
            }
          >
            {t`Add a part for the ${format(left, currency)}`}
          </button>
        ) : null}
      </div>

      <div className="row" style={{ marginTop: 16 }}>
        <button className="primary" disabled={!balanced || save.isPending} onClick={() => save.mutate()}>
          {save.isPending ? t({ message: "Splitting…", comment: "Button on the Register screen" }) : t({ message: `Split into ${parts.length}`, comment: "Button on the Register screen" })}
        </button>
        <button onClick={leave}><Trans comment="Button on the Register screen">Not now</Trans></button>
      </div>
      <p className="small muted" style={{ marginTop: 10 }}>
        <Trans>
          This is one act: the original goes, the parts arrive, and History undoes the whole thing
          in one click. The parts stay marked as belonging together.
        </Trans>
      </p>

      {asking ? (
        <Dialog title={t`Discard this split?`} onClose={() => setAsking(false)}>
          <p className="small">
            <Trans>
              The parts you have set up have not been saved. Discarding leaves the transaction as it
              was.
            </Trans>
          </p>
          <div className="dialog-choices">
            <button className="primary" autoFocus onClick={() => setAsking(false)}>
              <Trans comment="Button on the Register screen">
                Keep editing
              </Trans>
            </button>
            <button className="danger" onClick={onClose}>
              <Trans comment="Button on the Register screen: verb, throw away what was not saved">
                Discard
              </Trans>
            </button>
          </div>
        </Dialog>
      ) : null}
    </Panel>
  );
}

/** Everything there is to know about one transaction, and everything editable. */
/**
 * A field that will not be edited by accident.
 *
 * The date and the amount are the two facts on a row that every other number
 * depends on: change an amount and the account balance moves, change a date
 * and it moves in a different month and out of whatever was reconciled. In a
 * panel that saves on blur, brushing either of them with a stray keystroke is
 * a silent correction to the ledger.
 *
 * So they are shown rather than presented for editing, and it takes a
 * deliberate act to open one: a double click, or Enter twice. Once open it is
 * an ordinary field and leaving it saves like any other.
 *
 * They are also last in the DOM, which is what puts them last in the tab
 * order. Tabbing through a row lands on the things that are usually being
 * corrected -- payee, category, memo -- and never reaches these without being
 * aimed at them.
 */
function Guarded({
  label,
  display,
  disabled,
  onDone,
  children,
}: {
  label: string;
  display: string;
  disabled?: boolean;
  onDone: () => void;
  children: ReactNode;
}) {
  const [open, setOpen] = useState(false);
  const [armed, setArmed] = useState(false);

  if (!open) {
    return (
      <Field label={label}>
        <button
          type="button"
          className="guarded"
          disabled={disabled}
          aria-label={t`${label} — ${display}. Double click, or press Enter twice, to edit.`}
          title={t`Double click, or press Enter twice, to edit`}
          onDoubleClick={() => setOpen(true)}
          onBlur={() => setArmed(false)}
          onKeyDown={(event) => {
            if (event.key !== "Enter") return;
            event.preventDefault();
            // First Enter arms, second opens. The label says so in between, so
            // the second press is something you chose rather than discovered.
            if (armed) {
              setArmed(false);
              setOpen(true);
            } else {
              setArmed(true);
            }
          }}
        >
          <span>{display}</span>
          <span className="small muted">
            {armed ? t`Enter again to edit` : t`double click to edit`}
          </span>
        </button>
      </Field>
    );
  }

  return (
    <Field label={label}>
      <div
        onBlur={(event) => {
          // Only when focus has actually left this field, not while moving
          // between the two boxes an amount is made of.
          if (event.currentTarget.contains(event.relatedTarget as Node)) return;
          setOpen(false);
          onDone();
        }}
      >
        {children}
      </div>
    </Field>
  );
}

/** Whether two versions of a row agree on every fact the panel edits. */
export function sameFacts(a: Transaction, b: Transaction): boolean {
  return (
    a.date === b.date &&
    (a.payee_name ?? null) === (b.payee_name ?? null) &&
    a.amount === b.amount &&
    (a.memo ?? null) === (b.memo ?? null) &&
    a.cleared === b.cleared &&
    (a.category_id ?? null) === (b.category_id ?? null)
  );
}

/** What the transaction panel's fields hold, as typed. */
type PanelFields = {
  date: string;
  payee: string;
  outflow: string;
  inflow: string;
  memo: string;
  cleared: Transaction["cleared"];
  categoryId: string | null;
};

/**
 * The PATCH body for what the fields say differently from `base`, and nothing
 * else (#445). Empty when they agree, which is what "dirty" means.
 */
export function panelChanges(
  base: Transaction,
  fields: PanelFields,
  currency: string,
  isTransfer: boolean,
): Record<string, unknown> {
  const body: Record<string, unknown> = {};
  if (fields.date !== base.date) body.date = fields.date;
  const out = parse(fields.outflow, currency);
  const into = parse(fields.inflow, currency);
  const amount = out !== null ? -Math.abs(out) : into !== null ? Math.abs(into) : base.amount;
  if (amount !== base.amount) body.amount = amount;
  const payee = fields.payee.trim() || null;
  if (payee !== (base.payee_name ?? null)) {
    if (payee) body.payee_name = payee;
    else body.clear_payee = true;
  }
  // Nothing about the category on a transfer leg: the server refuses one, and
  // the field is not offered, so there is nothing to say.
  if (!isTransfer && fields.categoryId !== (base.category_id ?? null)) {
    if (fields.categoryId) body.category_id = fields.categoryId;
    else body.clear_category = true;
  }
  const memo = fields.memo.trim() || null;
  if (memo !== (base.memo ?? null)) {
    if (memo) body.memo = memo;
    else body.clear_memo = true;
  }
  if (fields.cleared !== base.cleared) body.cleared = fields.cleared;
  return body;
}

export function TransactionPanel({
  txn,
  household,
  accountNameOf,
  householdId,
  currency,
  accountName,
  payees,
  groups,
  onClose,
  onChanged,
  onSaved,
}: {
  txn: Transaction;
  household: Household;
  //: For the payment a work expense was repaid by, which is in another
  //: account more often than not.
  accountNameOf: (accountId: string) => string;
  //: The row's own history is a household-scoped read -- that is what stops a
  //: member of one household walking another's audit log -- and a transaction
  //: does not carry its household over the wire.
  householdId: string;
  currency: string;
  accountName: string;
  payees: Payee[];
  groups: CategoryGroup[];
  onClose: () => void;
  //: Closes the panel. For the acts that end it: delete, duplicate.
  onChanged: () => void;
  //: Refreshes the register behind the panel and leaves it open, which is what
  //: an autosave wants -- closing the panel on every field would make editing
  //: two things a matter of opening it twice.
  onSaved: () => void;
}) {
  const [date, setDate] = useState(txn.date);
  const [payee, setPayee] = useState(txn.payee_name ?? "");
  const [outflow, setOutflow] = useState(txn.amount < 0 ? toInput(txn.amount, currency) : "");
  const [inflow, setInflow] = useState(txn.amount > 0 ? toInput(txn.amount, currency) : "");
  const [memo, setMemo] = useState(txn.memo ?? "");
  const [cleared, setCleared] = useState(txn.cleared);
  const [categoryId, setCategoryId] = useState<string | null>(txn.category_id ?? null);
  const [splitting, setSplitting] = useState(false);

  //: The row as the server last confirmed it. Autosaving keeps the panel open
  //: across a save, so "what has changed" has to be measured against the last
  //: answer rather than against the row that was clicked minutes ago.
  const [row, setRow] = useState(txn);
  //: A newer version of the row that arrived while there were unsaved edits
  //: here -- somebody else changed it (#369). Held rather than applied, and
  //: autosave waits, so neither their change nor this one is lost silently.
  const [theirs, setTheirs] = useState<Transaction | null>(null);

  /** Put the row's facts into the fields, as opening the panel does. */
  function adopt(next: Transaction) {
    setDate(next.date);
    setPayee(next.payee_name ?? "");
    setOutflow(next.amount < 0 ? toInput(next.amount, currency) : "");
    setInflow(next.amount > 0 ? toInput(next.amount, currency) : "");
    setMemo(next.memo ?? "");
    setCleared(next.cleared);
    setCategoryId(next.category_id ?? null);
    setRow(next);
    setTheirs(null);
  }

  // The register refetches when another member, an agent or another tab
  // changes the ledger, and hands the panel the newer row. This panel's own
  // save already set `row` to the answer, so an arrival with the same facts is
  // that save coming back; anything else was changed elsewhere. With nothing
  // typed here the fields simply follow it; with edits in hand it is said,
  // and the person chooses.
  useEffect(() => {
    if (sameFacts(txn, row)) {
      setRow(txn);
      return;
    }
    if (dirty) setTheirs(txn);
    else adopt(txn);
    // `row` and `dirty` are read as they are when the new row arrives; this
    // runs for the arrival, not for every keystroke.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [txn]);

  const locked = row.cleared === "reconciled";

  //: One side of a transfer: no category, and the amount moves both legs.
  const isTransfer = isTransferLeg(txn);

  //: What the fields hold, as of the last render. A save's answer arrives
  //: later than the render that sent it, and has to know what was typed since.
  const fields: PanelFields = { date, payee, outflow, inflow, memo, cleared, categoryId };
  const live = useRef(fields);
  live.current = fields;

  const client = useQueryClient();
  const save = useMutation({
    //: Only what differs from the row as last confirmed (#445). Sending every
    //: fact each time put back, on a date edit, the memo or category another
    //: member had changed since this panel last heard from the server.
    mutationFn: ({ body }: { body: Record<string, unknown>; sent: PanelFields }) =>
      api.patch<Transaction>(`/transactions/${txn.id}`, body),
    onSuccess: (updated, { sent }) => {
      // A field the person has not touched since this save started takes the
      // server's answer, which may carry somebody else's change to it. One
      // they have typed in since keeps what they typed: it is the next save.
      const now = live.current;
      if (now.date === sent.date) setDate(updated.date);
      if (now.payee === sent.payee) setPayee(updated.payee_name ?? "");
      if (now.outflow === sent.outflow && now.inflow === sent.inflow) {
        setOutflow(updated.amount < 0 ? toInput(updated.amount, currency) : "");
        setInflow(updated.amount > 0 ? toInput(updated.amount, currency) : "");
      }
      if (now.memo === sent.memo) setMemo(updated.memo ?? "");
      if (now.cleared === sent.cleared) setCleared(updated.cleared);
      if (now.categoryId === sent.categoryId) setCategoryId(updated.category_id ?? null);
      setRow(updated);
      rememberSavedRow(client, householdId, updated);
      onSaved();
    },
  });


  const remove = useMutation({
    mutationFn: () => api.del(`/transactions/${txn.id}`),
    onSuccess: onChanged,
  });
  //: Delete asks first, naming the row (#199). The panel closes on a delete,
  //: and Undo in History is four steps away from a stray click.
  const [confirming, setConfirming] = useState(false);

  const copy = useMutation({
    mutationFn: () => api.post(`/transactions/${txn.id}/duplicate`, { date: localToday() }),
    onSuccess: onChanged,
  });

  const panelOut = parse(outflow, currency);
  const panelIn = parse(inflow, currency);
  const panelAmount =
    panelOut !== null ? -Math.abs(panelOut) : panelIn !== null ? Math.abs(panelIn) : txn.amount;

  const changed = panelChanges(row, fields, currency, isTransfer);
  const dirty = Object.keys(changed).length > 0;
  //: A field left while a save was in flight (#445). Nothing re-ran the save
  //: when the first one settled, so the second edit was never sent.
  const again = useRef(false);
  //: Asked to close, and waiting for what is unsaved to be answered. The panel
  //: used to go at once, and a save the server then refused went with it: no
  //: message, and the edit gone.
  const [leaving, setLeaving] = useState(false);
  //: Whether to discard, asked when closing would lose something.
  const [asking, setAsking] = useState(false);

  /**
   * Save on the way out of a field.
   *
   * The panel is a set of facts about one row rather than a form you submit:
   * you open it to change one of them, and an explicit Save was one more thing
   * to remember on the way past. Leaving the field is the moment the change is
   * finished -- which is the same moment `CategoryCell` in the list has always
   * saved on, so the two now agree.
   *
   * Guarded by `dirty` rather than fired on every blur: tabbing through the
   * panel without touching anything must not write a batch to the audit log
   * and leave an entry in History saying nothing happened.
   *
   * The split panel is deliberately not like this. A half-entered split does
   * not add up, and saving one on the way past is the one thing the service
   * refuses outright.
   *
   * Says whether a save went, or waits for the one in flight.
   */
  function autoSave(next: PanelFields = fields): boolean {
    // `next` is for a change made in this same event, which the render's
    // fields do not hold yet: a category picked (#462).
    const body = panelChanges(row, next, currency, isTransfer);
    if (Object.keys(body).length === 0 || theirs !== null) return false;
    // A locked row takes one edit: setting it back to cleared, alone, which is
    // how it is unlocked.
    if (locked && !(Object.keys(body).length === 1 && body.cleared && body.cleared !== "reconciled")) {
      return false;
    }
    if (save.isPending) {
      again.current = true;
      return true;
    }
    save.mutate({ body, sent: next });
    return true;
  }

  // A save has settled: send what was left while it was out, measured against
  // its answer. Not after a failure -- the error is on screen, the edit is
  // still in its field, and leaving one saves it. Somebody closing the panel
  // is let go once nothing is left unsaved, and asked if something is.
  useEffect(() => {
    if (save.isPending || save.isIdle) return;
    const more = again.current || leaving;
    again.current = false;
    if (save.isSuccess && more && autoSave()) return;
    if (!leaving) return;
    if (save.isSuccess && !dirty) {
      onClose();
      return;
    }
    setLeaving(false);
    setAsking(true);
    // Runs when a save settles, with this render's fields and row. The time it
    // was sent tells two saves apart that settle between two renders.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [save.status, save.submittedAt]);

  /**
   * Escape, the cross, the backdrop and Done. Each sends what is still unsaved,
   * as leaving a field would -- including an edit made while a save was in
   * flight (#445) -- and the panel goes when that is saved. What cannot be
   * saved is asked about instead of dropped: a save refused, an edit held back
   * because the row changed somewhere else, or one typed into a locked row. So
   * is a second try at closing while a save hangs.
   */
  function finish() {
    // Leaving with a clean form and a save in flight only waits for it.
    if (!dirty && !save.isPending) {
      onClose();
      return;
    }
    if (leaving || (dirty && !autoSave())) setAsking(true);
    else setLeaving(true);
  }

  function stay() {
    setAsking(false);
    setLeaving(false);
  }

  if (splitting) {
    return (
      <SplitPanel
        txn={txn}
        currency={currency}
        groups={groups}
        onClose={() => setSplitting(false)}
        onDone={onChanged}
      />
    );
  }

  return (
    <Panel title={`${formatDate(txn.date)} · ${accountName}`} onClose={finish}>
      <Problem error={save.error ?? (confirming ? null : remove.error) ?? copy.error} />
      {theirs ? (
        <div className="banner warn changed-elsewhere" role="alert">
          <p style={{ marginTop: 0 }}>
            <Trans>
              This transaction was changed somewhere else while you were editing it. Nothing has
              been saved over it.
            </Trans>
          </p>
          <div className="row">
            <button className="primary" onClick={() => adopt(theirs)}>
              <Trans>Show the new version</Trans>
            </button>
            <button
              onClick={() => {
                // Measured against their version from now on, and saved.
                setRow(theirs);
                setTheirs(null);
                save.mutate({ body: panelChanges(theirs, fields, currency, isTransfer), sent: fields });
              }}
            >
              <Trans>Keep my changes</Trans>
            </button>
          </div>
        </div>
      ) : null}
      {txn.split_id ? (
        <div className="banner info">
          <Trans>
            One part of a split. The others are in the register on the same date, and the
            transaction they replaced is in History.
          </Trans>
        </div>
      ) : null}

      {isTransfer && (
        <div className="banner warn">
          <Trans>
            This is one leg of a transfer. Changing the amount changes the other side too, so the two
            can never disagree.
          </Trans>
        </div>
      )}
      {txn.cleared === "reconciled" && (
        <div className="banner warn">
          <Trans>
            This row is locked, so nothing here can be changed and an import will not
            match against it. Set it back to cleared to edit it.
          </Trans>
        </div>
      )}

      {/* The order is the tab order, and it is deliberate: the things usually
          being corrected come first, and the two that move money come last,
          behind a guard. */}
      <div onBlur={() => autoSave()}>
        <Field label={t({ message: "Payee", comment: "Label of a form field on the Register screen: noun, who was paid or who paid. See GLOSSARY.md" })}>
          <Combobox
            value={payee}
            onChange={setPayee}
            options={payees.map((one) => one.name)}
            aria-label={t({ message: "Payee", comment: "Screen-reader name on the Register screen: noun, who was paid or who paid. See GLOSSARY.md" })}
          />
        </Field>
      </div>
      <p />
      <Field label={t({ message: "Category", comment: "Label of a form field on the Register screen: noun, what a transaction was for. See GLOSSARY.md" })}>
        {isTransfer ? (
          /* Disabled and greyed rather than missing, so the panel keeps its
             shape and says why there is nothing to choose (#124). Unlinking
             the transfer makes the row ordinary and the chooser comes back. */
          <input
            className="no-category"
            disabled
            value={t`No category needed`}
            aria-label={t`Category: no category needed, this is one leg of a transfer`}
            title={t`A transfer moves money between your own accounts, so it is not spending and has no category`}
            readOnly
          />
        ) : (
          /* Picking is the whole act, so it saves then rather than waiting
             for the field to be left -- nothing else about the category is
             left to type (#462). */
          <CategoryChooser
            groups={groups}
            value={categoryId}
            onPick={(id) => {
              setCategoryId(id);
              autoSave({ ...fields, categoryId: id });
            }}
          />
        )}
      </Field>
      <p />
      <div onBlur={() => autoSave()}>
        <Field label={t({ message: "Memo", comment: "Label of a form field on the Register screen: noun, the free-text line of a transaction. See GLOSSARY.md" })}>
          <textarea rows={2} value={memo} onChange={(e) => setMemo(e.target.value)} />
        </Field>
      </div>
      <p />
      {txn.import_id ? <Origin transactionId={txn.id} /> : null}

      <ReceiptSection householdId={householdId} txn={txn} />

      <ReimbursementSection
        household={household}
        txn={txn}
        currency={currency}
        accountNameOf={accountNameOf}
        onSaved={onSaved}
      />

      <div onBlur={() => autoSave()}>
        <Field label={t({ message: "Cleared", comment: "Label of a form field on the Register screen: state, the bank has the row. See GLOSSARY.md" })}>
          <select
            value={cleared}
            onChange={(e) => setCleared(e.target.value as Transaction["cleared"])}
          >
            <option value="uncleared"><Trans>Not seen by the bank yet</Trans></option>
            <option value="cleared"><Trans>Cleared — the bank has it</Trans></option>
            <option value="reconciled">
              <Trans>
                Locked — checked against the bank, refuse every change
              </Trans>
            </option>
          </select>
        </Field>
      </div>

      {/* Last, and guarded. Everything above is a description of the row;
          these two are the row's effect on a balance. */}
      <hr className="rule" />
      <Guarded label={t({ message: "Date", comment: "Label on the Register screen: noun. See GLOSSARY.md" })} display={formatDate(date)} disabled={locked} onDone={() => autoSave()}>
        <input
          type="date"
          value={date}
          autoFocus
          onChange={(e) => setDate(e.target.value)}
        />
      </Guarded>
      <p />
      <Guarded
        label={t({ message: `Amount (${currency})`, comment: "Label on the Register screen" })}
        display={format(panelAmount, currency)}
        disabled={locked || isTransfer}
        onDone={() => autoSave()}
      >
        <div className="row">
          <Field label={t({ message: `Out (${currency})`, comment: "Label of a form field on the Register screen" })}>
            <input
              value={outflow}
              autoFocus
              onChange={(e) => {
                setOutflow(e.target.value);
                if (e.target.value) setInflow("");
              }}
              inputMode="decimal"
            />
          </Field>
          <Field label={t({ message: `In (${currency})`, comment: "Label of a form field on the Register screen" })}>
            <input
              value={inflow}
              onChange={(e) => {
                setInflow(e.target.value);
                if (e.target.value) setOutflow("");
              }}
              inputMode="decimal"
            />
          </Field>
        </div>
      </Guarded>

      {txn.import_id && (
        <p className="small muted" style={{ marginTop: 12 }}>
          <Trans>
            Came from a statement. Its line key is <span className="mono">{txn.import_id}</span>,
            which is what stops the same line being imported twice.
          </Trans>
        </p>
      )}

      <div className="row" style={{ marginTop: 16 }}>
        {/* Not "Save" any more -- the panel saves on the way out of each
            field, so a Save button would be a promise that the thing you just
            typed had *not* been saved. It flushes anything still pending and
            closes. */}
        <button
          className="primary"
          disabled={leaving}
          onClick={finish}
        >
          <Trans comment="Button on the Register screen: finish and close">
            Done
          </Trans>
        </button>
        {save.isPending ? <span className="small muted">{t({ message: "saving…", comment: "Text on the Register screen" })}</span> : null}
        {!isTransfer && (
          <button disabled={copy.isPending} onClick={() => copy.mutate()}>
            <Trans comment="Button on the Register screen: verb, make a copy of this transaction">
              Duplicate
            </Trans>
          </button>
        )}
        {/* Not on a transfer leg: one movement of money recorded twice, and
            splitting one side would desynchronise the pair. */}
        {!isTransfer && txn.cleared !== "reconciled" && (
          <button onClick={() => setSplitting(true)}>
            <Trans comment="Button on the Register screen: verb, divide one transaction into parts. See GLOSSARY.md">Split</Trans>
          </button>
        )}
        <button
          className="danger"
          disabled={remove.isPending}
          onClick={() => {
            remove.reset();
            setConfirming(true);
          }}
        >
          <Trans comment="Button on the Register screen: verb">
            Delete
          </Trans>
        </button>
      </div>
      {confirming && (
        <Dialog title={t`Delete this transaction?`} onClose={() => setConfirming(false)}>
          <p style={{ marginTop: 0 }}>
            {formatDate(row.date)} · {row.payee_name ?? t({ message: "No payee", comment: "Sentence on the Register screen" })} · {format(row.amount, currency)}
            {txn.split_id ? ` — ${t`one part of a split; the other parts stay.`}` : null}
          </p>
          <p className="small muted"><Trans>Undo in History brings it back.</Trans></p>
          <div className="dialog-choices">
            <button className="danger" disabled={remove.isPending} onClick={() => remove.mutate()}>
              {remove.isPending ? t({ message: "Deleting…", comment: "Button on the Register screen" }) : t`Yes, delete it`}
            </button>
            <button disabled={remove.isPending} onClick={() => setConfirming(false)}>
              <Trans comment="Button on the Register screen">
                Keep it
              </Trans>
            </button>
          </div>
          <Problem error={remove.error} />
        </Dialog>
      )}
      {asking && (
        <Dialog title={t`Close without saving your changes?`} onClose={stay}>
          <Problem error={save.error} />
          <p className="small">
            <Trans>Your last changes to this transaction have not been saved.</Trans>
          </p>
          <div className="dialog-choices">
            <button className="primary" autoFocus onClick={stay}>
              <Trans comment="Button on the Register screen">
                Keep editing
              </Trans>
            </button>
            <button className="danger" onClick={onClose}>
              <Trans comment="Button on the Register screen: verb, throw away what was not saved">
                Discard
              </Trans>
            </button>
          </div>
        </Dialog>
      )}
      <hr className="rule" />
      <TransactionHistory householdId={householdId} transactionId={txn.id} />

      <p className="small muted" style={{ marginTop: 10 }}>
        <Trans>
          Anything you change here is recorded, and can be put back from the History screen.
        </Trans>
      </p>
    </Panel>
  );
}


/** How far either side of an expense "Find the payment…" looks. Wider than
 *  a receipt's ten days: an employer's expense run is monthly at best, and an
 *  advance arrives before the spending it covers. */
export const PAYMENT_PICKER_DAYS = 45;

/** What the panel's select sends to move a row from one state to another. */
export function reimbursementChange(
  from: Pick<Transaction, "reimbursement" | "reimbursed_by_id">,
  to: "" | ReimbursementState,
): Record<string, unknown> | null {
  // Landing on the value it already had sends nothing: an empty batch would
  // reach the audit log and leave History saying something happened.
  if ((from.reimbursement ?? "") === to) return null;
  if (to === "") return { clear_state: true };
  // Written off and linked is a combination the server refuses, so moving a
  // repaid row to written off says in the same request that the link goes.
  if (to === "written_off" && from.reimbursed_by_id)
    return { state: "written_off", clear_settlement: true };
  return { state: to };
}

/**
 * Whether work owes you for this row, and what paid it back.
 *
 * Between the receipt and Cleared, because a claim is read together with its
 * receipt -- the receipt is very often why the panel was opened, and whether
 * work pays for it is the next question about the same piece of paper.
 *
 * Three shapes, by what the row is:
 *
 * - **Money out, not a transfer:** the select, and under it either the
 *   payment that repaid it or how long it has been waiting.
 * - **A payment something points at:** what it repaid, and whether the
 *   figures agree -- or, across two currencies, that they are not compared.
 * - **Anything else:** nothing. A transfer leg can never be a work expense,
 *   and an ordinary payment in has nothing to say here.
 *
 * Its own save, straight to the reimbursement endpoint, rather than a field in
 * the panel's autosave: flagging works on a locked row (whether work pays for
 * something is not a fact about the bank), and the panel's own PATCH refuses
 * every change to one of those.
 */
function ReimbursementSection({
  household,
  txn,
  currency,
  accountNameOf,
  onSaved,
}: {
  household: Household;
  txn: Transaction;
  currency: string;
  accountNameOf: (accountId: string) => string;
  onSaved: () => void;
}) {
  const [current, setCurrent] = useState<Row>(txn);
  useEffect(() => {
    setCurrent(txn);
  }, [txn]);
  const [picking, setPicking] = useState(false);

  const state = workState(current);
  const expense = current.amount < 0 && !isTransferLeg(current);
  const maybePayment = current.amount > 0 && !isTransferLeg(current) && !current.reimbursement;

  // The repaid expenses and their payments, whole-household. The register's
  // own `paid` view, keyed under the register so every refresh reaches it,
  // and filtered here by who points at whom: there is no endpoint for one
  // payment's expenses, and one is not needed for a list this short.
  const links = useQuery({
    queryKey: ["register", household.id, "reimbursement-links"],
    queryFn: () =>
      api.get<RegisterRows>(`/households/${household.id}/transactions?reimbursement=paid`),
    enabled: state === "paid" || maybePayment,
  });

  const change = useMutation({
    mutationFn: (body: Record<string, unknown>) =>
      api.patch<Row>(`/transactions/${current.id}/reimbursement`, body),
    onSuccess: (updated) => {
      setCurrent(updated);
      setPicking(false);
      onSaved();
    },
  });

  const linked = links.data?.transactions ?? [];

  if (maybePayment) {
    const repays = linked
      .filter((one) => one.reimbursed_by_id === current.id)
      .sort((a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : 0));
    if (repays.length === 0) return null;
    const currencies = new Set([currency, ...repays.map((one) => one.currency ?? currency)]);
    const mixed = currencies.size > 1;
    const covered = repays.reduce((all, one) => all - one.amount, 0);
    const difference = current.amount - covered;
    return (
      <div className="reimbursement-section">
        <h3 className="section-title">
          {plural(repays.length, {
            one: `Repays ${repays.length} expense`,
            other: `Repays ${repays.length} expenses`,
          })}
        </h3>
        <table className="work-repays">
          <tbody>
            {repays.map((one) => (
              <tr key={one.id}>
                <td className="mono">{formatDate(one.date)}</td>
                <td>{one.payee_name ?? <span className="muted">—</span>}</td>
                <td className="small muted">{accountNameOf(one.account_id)}</td>
                <td className="amount">{format(-one.amount, one.currency ?? currency)}</td>
              </tr>
            ))}
          </tbody>
        </table>
        <dl className="difference-sum work-sum">
          <dt><Trans comment="Name of a fact on the Register screen: money that came in">Received</Trans></dt>
          <dd className="amount">{format(current.amount, currency)}</dd>
          <dt><Trans comment="Name of a fact on the Register screen: how much of the payment the expenses account for">Covered</Trans></dt>
          <dd className="amount">
            {mixed
              ? repays.map((one) => format(-one.amount, one.currency ?? currency)).join(" + ")
              : format(covered, currency)}
          </dd>
          <dt><Trans comment="Name of a fact on the Register screen: noun, what is left after subtracting">Difference</Trans></dt>
          <dd className="amount">
            {mixed ? (
              <span className="work-waiting"><Trans>mixed currencies, not compared</Trans></span>
            ) : difference === 0 ? (
              format(0, currency)
            ) : (
              <span className="work-waiting">{format(difference, currency)}</span>
            )}
          </dd>
        </dl>
        {!mixed && difference > 0 ? (
          <p className="small muted">
            {t`${format(difference, currency)} of this payment is not matched to an expense yet. For an advance, that is the part still unspent.`}
          </p>
        ) : null}
        {!mixed && difference < 0 ? (
          <p className="small muted">
            {t`Work paid ${format(-difference, currency)} less than these expenses. If it will not pay the rest, split that part off and write it off.`}
          </p>
        ) : null}
      </div>
    );
  }

  if (!expense) return null;

  const payment = linked.find((one) => one.id === current.reimbursed_by_id);
  const waited = Math.max(0, ageInDays(current.date, localToday()));

  return (
    <div className="reimbursement-section">
      <Problem error={change.error} />
      <Field label={t({ message: "Reimbursement", comment: "Label of a form field on the Register screen: noun, being paid back by work" })}>
        <select
          value={current.reimbursement ?? ""}
          disabled={change.isPending}
          onChange={(e) => {
            const body = reimbursementChange(current, e.target.value as "" | ReimbursementState);
            if (body) change.mutate(body);
          }}
        >
          {(Object.keys(REIMBURSEMENT_LABELS) as ("" | ReimbursementState)[]).map((value) => (
            <option key={value} value={value}>
              {REIMBURSEMENT_LABELS[value]}
            </option>
          ))}
        </select>
      </Field>

      {state === "paid" ? (
        <>
          <p className="small" style={{ marginBottom: 4 }}>
            <span className="muted">{t({ message: "Reimbursed by", comment: "Sentence on the Register screen" })} </span>
            {payment ? (
              <>
                {formatDate(payment.date)} · {accountNameOf(payment.account_id)} ·{" "}
                <span className="amount pos">
                  {format(payment.amount, payment.currency ?? currency)}
                </span>
                {payment.payee_name ? ` · ${payment.payee_name}` : ""}
              </>
            ) : links.isLoading ? (
              <span className="muted">…</span>
            ) : (
              <span className="muted"><Trans>a payment outside what the register can show</Trans></span>
            )}
          </p>
          <div className="row">
            <button disabled={change.isPending} onClick={() => setPicking(true)}>
              <Trans comment="Button on the Register screen: verb">
                Change
              </Trans>
            </button>
            <button
              disabled={change.isPending}
              onClick={() => change.mutate({ clear_settlement: true })}
            >
              <Trans>
                Not reimbursed after all
              </Trans>
            </button>
          </div>
        </>
      ) : null}

      {state === "owed" ? (
        <>
          <p className="small work-waiting" style={{ marginBottom: 4 }}>
            {plural(waited, {
              one: `Not reimbursed yet · ${waited} day`,
              other: `Not reimbursed yet · ${waited} days`,
            })}
          </p>
          <button disabled={change.isPending} onClick={() => setPicking(true)}>
            <Trans>
              Find the payment…
            </Trans>
          </button>
        </>
      ) : null}

      {state === "off" ? (
        <p className="small muted"><Trans>Work will not pay this. It counts as your spending.</Trans></p>
      ) : null}

      {picking ? (
        <RowPicker
          household={household}
          title={t`Which payment repaid this?`}
          anchor={current.date}
          days={PAYMENT_PICKER_DAYS}
          intro={
            t`Money in within ${PAYMENT_PICKER_DAYS} days either side of ${formatDate(current.date)}. Either side, because an advance arrives before the spending it covers.`
          }
          accept={(one) =>
            one.amount > 0 && !isTransferLeg(one) && !one.reimbursement && one.id !== current.id
          }
          action={t({ message: "Link", comment: "Button on the Register screen: verb, link two rows as one transfer" })}
          busy={change.isPending}
          error={change.error}
          empty={t`No money in between those dates. Widen them above — a repayment can take weeks.`}
          onPick={(one) => change.mutate({ settled_by_id: one.id })}
          onClose={() => setPicking(false)}
        />
      ) : null}
    </div>
  );
}

/**
 * The receipts on one transaction.
 *
 * Between Memo and Cleared, because checking the receipt is very often the
 * reason the panel was opened at all — putting it under the delete button
 * would mean scrolling past every control to see a picture.
 */
function ReceiptSection({ householdId, txn }: { householdId: string; txn: Transaction }) {
  const client = useQueryClient();
  const [shown, setShown] = useState(0);
  const [enlarged, setEnlarged] = useState<Receipt | null>(null);
  const [replacing, setReplacing] = useState(false);
  const [warning, setWarning] = useState<string | null>(null);

  const query = useQuery(receiptsOf(householdId, txn.id));
  const list = query.data ?? [];
  const current = list[Math.min(shown, Math.max(list.length - 1, 0))] ?? null;

  function refresh(message: string | null) {
    setWarning(message);
    void client.invalidateQueries({ queryKey: ["receipts", householdId, txn.id] });
    void client.invalidateQueries({ queryKey: ["register"] });
  }

  //: Asked first (#199), naming the file.
  const [detaching, setDetaching] = useState<Receipt | null>(null);
  const detach = useMutation({
    mutationFn: (id: string) => api.patch(`/receipts/${id}`, { detach: true }),
    onSuccess: () => {
      setDetaching(null);
      setReplacing(false);
      refresh(null);
    },
  });

  return (
    <div className="receipt-section">
      <h3 className="section-title">
        {list.length > 1 ? t({ message: `Receipts (${list.length})`, comment: "Heading on the Register screen" }) : t({ message: "Receipt", comment: "Heading on the Register screen: noun, a photo or PDF of a receipt. See GLOSSARY.md" })}
      </h3>

      {warning ? <div className="banner warn">{warning}</div> : null}

      <ReceiptFrame
        receipt={current}
        onEnlarge={current ? () => setEnlarged(current) : undefined}
      />

      {list.length > 1 ? (
        <div className="thumb-strip">
          {list.map((one, index) => (
            <button
              key={one.id}
              type="button"
              className={index === shown ? "thumb chosen" : "thumb"}
              aria-pressed={index === shown}
              onClick={() => setShown(index)}
            >
              <img src={`/api/receipts/${one.id}/thumb`} alt="" loading="lazy" />
            </button>
          ))}
        </div>
      ) : null}

      {current ? (
        <>
          <p className="small muted" style={{ marginTop: 8 }}>
            <span className="mono">{current.download_name.split("/").pop()}</span> ·{" "}
            {sizeText(current.download_bytes)}
            {" · "}
            <a href={`/api/receipts/${current.id}/${current.has_original ? "original" : "display"}`}>
              <Trans comment="Link on the Register screen">
                Download
              </Trans>
            </a>
          </p>
          {/* Detaching one part of a split does not detach the others — they
              are independent attachments now. Saying so beats pretending. */}
          {current.also_on > 0 ? (
            <p className="small muted">
              {plural(current.also_on, {
                one: `Also on ${current.also_on} other transaction — the same file, stored once.`,
                other: `Also on ${current.also_on} other transactions — the same file, stored once.`,
              })}
            </p>
          ) : null}
          <MoreInfo receipt={current} />
        </>
      ) : null}

      <div className="row" style={{ marginTop: 10 }}>
        <ReceiptDrop
          target={{ householdId, transactionId: txn.id }}
          label={list.length ? t({ message: "Add more", comment: "Text on the Register screen" }) : t({ message: "Attach receipts", comment: "Text on the Register screen" })}
          primary={list.length === 0}
          listenForPaste
          onDone={(result) => refresh(result.warning)}
        />
        {/* Replace detaches the current one to the inbox rather than deleting
            it: one undo puts both back, and a destructive default on a button
            in a panel people open all day is how the refund funded the wrong
            card. */}
        {current && !replacing ? (
          <button onClick={() => setReplacing(true)}>
            <Trans comment="Button on the Register screen: verb">Replace</Trans>
          </button>
        ) : null}
        {current ? (
          <button
            disabled={detach.isPending}
            onClick={() => {
              detach.reset();
              setDetaching(current);
            }}
            title={t`Send it to the inbox. It stays there until you delete it.`}
          >
            <Trans comment="Button on the Register screen: verb, take the receipt off the transaction">
              Detach
            </Trans>
          </button>
        ) : null}
      </div>

      {replacing && current ? (
        <div className="banner info">
          <Trans>
            The one on screen goes to the inbox, and the new file takes its place. One undo puts
            both back.
          </Trans>
          <ReceiptDrop
            target={{ householdId, transactionId: txn.id, replacesId: current.id }}
            label={t`Choose the replacement`}
            primary
            onDone={(result) => refresh(result.warning)}
            // Not on the first one up: closing this drops the files behind it.
            onSettled={() => setReplacing(false)}
          />
          <button onClick={() => setReplacing(false)}>
            <Trans comment="Button on the Register screen">Cancel</Trans>
          </button>
        </div>
      ) : null}

      {detaching ? (
        <Dialog title={t`Detach this receipt?`} onClose={() => setDetaching(null)}>
          <p style={{ marginTop: 0 }}>
            <Trans>
              <span className="mono">{detaching.download_name.split("/").pop()}</span> goes to the
              receipts inbox and stays there until it is attached again or deleted.
            </Trans>
          </p>
          <div className="dialog-choices">
            <button
              className="danger"
              disabled={detach.isPending}
              onClick={() => detach.mutate(detaching.id)}
            >
              {detach.isPending ? t({ message: "Detaching…", comment: "Button on the Register screen" }) : t`Yes, detach it`}
            </button>
            <button disabled={detach.isPending} onClick={() => setDetaching(null)}>
              <Trans>
                Keep it here
              </Trans>
            </button>
          </div>
          <Problem error={detach.error} />
        </Dialog>
      ) : null}

      {enlarged ? <Lightbox receipt={enlarged} onClose={() => setEnlarged(null)} /> : null}
    </div>
  );
}
