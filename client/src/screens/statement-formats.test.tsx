// @vitest-environment jsdom

/**
 * Taught statement formats (#79): what a choice on the teaching panel does to
 * the format, and that the list of formats sorts at its headings.
 *
 * Two formats, two banks, two accounts: one of each is how a picker that
 * moved the *other* column's job would go unnoticed.
 */

import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";

vi.mock("../lib/api", () => ({
  api: { get: vi.fn(), post: vi.fn(), patch: vi.fn(), put: vi.fn(), del: vi.fn(), upload: vi.fn() },
  ApiError: class ApiError extends Error {},
}));

import { api } from "../lib/api";
import { TeachFormat, withRole } from "../components/TeachFormat";
import { StatementFormats } from "./StatementFormats";
import type { Account, FormatSpec, Household, StatementFormat, StatementLesson } from "../lib/types";

afterEach(cleanup);

const HOUSEHOLD = { id: "house-1", name: "Ours", base_currency: "EUR" } as Household;

const NOORD: FormatSpec = {
  version: 1,
  headers: ["Boekdatum", "Omschrijving", "Bedrag", "Af Bij", "Status"],
  columns: { date: "Boekdatum", amount: "Bedrag", direction: "Af Bij", state: "Status" },
  date_format: "%d-%m-%Y",
  decimal_separator: ",",
  direction: { out: ["Af"], in: ["Bij"] },
  states: { happened: ["Verwerkt"], did_not_happen: [], not_yet: [] },
};
const WISLA: FormatSpec = {
  version: 1,
  headers: ["Dzień operacji", "Tytuł", "Kwota", "Stan po operacji"],
  columns: { date: "Dzień operacji", amount: "Kwota" },
  date_format: "%d.%m.%Y",
  decimal_separator: ",",
};

describe("withRole", () => {
  it("gives a column a job and takes that job from the column that had it", () => {
    const next = withRole(WISLA, "Stan po operacji", "amount");
    expect(next.columns).toEqual({ date: "Dzień operacji", amount: "Stan po operacji" });
    // The format it was made from is not changed under the caller.
    expect(WISLA.columns.amount).toBe("Kwota");
  });

  it("gives a column one job: a new one replaces the old", () => {
    expect(withRole(WISLA, "Kwota", "balance").columns).toEqual({
      date: "Dzień operacji",
      balance: "Kwota",
    });
    expect(withRole(WISLA, "Kwota", "").columns).toEqual({ date: "Dzień operacji" });
  });

  it("lets go of the signed column, its direction and their words when money is split in two", () => {
    const next = withRole(NOORD, "Omschrijving", "outflow");
    expect(next.columns).toEqual({ date: "Boekdatum", state: "Status", outflow: "Omschrijving" });
    expect(next.direction).toBeUndefined();
    // The status words are about another column, and stay.
    expect(next.states).toEqual(NOORD.states);
  });

  it("lets go of money out and money in when one signed column is chosen", () => {
    const split = withRole(withRole(WISLA, "Kwota", "outflow"), "Tytuł", "inflow");
    expect(split.columns).toEqual({ date: "Dzień operacji", outflow: "Kwota", inflow: "Tytuł" });
    expect(withRole(split, "Stan po operacji", "amount").columns).toEqual({
      date: "Dzień operacji",
      amount: "Stan po operacji",
    });
  });

  it("forgets the status words with the status column", () => {
    expect(withRole(NOORD, "Status", "").states).toBeUndefined();
  });
});

function lessonOf(spec: FormatSpec, more: Partial<StatementLesson> = {}): StatementLesson {
  return {
    rows: [spec.headers, ["13.02.2026", "Piekarnia", "-8,40", "991,60"]],
    row_count: 2,
    header_row: 0,
    spec,
    invalid: null,
    date_formats: [{ format: "%d.%m.%Y", reads: 1, of: 1, text: "13.02.2026", date: "2026-02-13" }],
    suggested: {},
    state_values: [],
    direction_values: [],
    result: [
      { line_no: 2, date: "2026-02-13", amount: "-8.40", payee: "Piekarnia", memo: null, balance: null, currency: null, problem: null },
    ],
    readable: 1,
    problems: 0,
    warnings: [],
    ...more,
  };
}

function specSent(call: unknown[]): FormatSpec | null {
  const form = call[1] as FormData;
  const text = form.get("spec");
  return typeof text === "string" ? (JSON.parse(text) as FormatSpec) : null;
}

describe("the teaching panel", () => {
  const account = { id: "acc-1", name: "Checking", currency: "EUR" } as Account;
  const file = new File(["x"], "wisla.csv");

  function open(formats: StatementFormat[] = []) {
    const onSaved = vi.fn();
    render(
      <TeachFormat
        household={HOUSEHOLD}
        account={account}
        file={file}
        pasted=""
        reading={null}
        formats={formats}
        onClose={() => {}}
        onSaved={onSaved}
      />,
    );
    return onSaved;
  }

  it("adopts what the chosen columns say about how they are written", async () => {
    const guess: FormatSpec = { ...WISLA, columns: {}, date_format: "%Y-%m-%d", decimal_separator: "." };
    const pointed = { ...guess, columns: { amount: "Kwota" } };
    vi.mocked(api.upload)
      .mockResolvedValueOnce(lessonOf(guess, { invalid: { reason: "no_date", field: "date" }, result: [], readable: 0 }))
      .mockResolvedValueOnce(lessonOf(pointed, { suggested: { decimal_separator: "," } }))
      .mockResolvedValueOnce(lessonOf({ ...pointed, decimal_separator: "," }));
    open();
    fireEvent.change(await screen.findByLabelText("What the column Kwota is"), {
      target: { value: "amount" },
    });
    await waitFor(() => expect(api.upload).toHaveBeenCalledTimes(3));
    const calls = vi.mocked(api.upload).mock.calls;
    expect(specSent(calls[1])?.columns).toEqual({ amount: "Kwota" });
    // The separator guessed for another column is not carried to this one.
    expect(specSent(calls[2])?.decimal_separator).toBe(",");
    expect((screen.getByLabelText("The amounts are written like") as HTMLSelectElement).value).toBe(",");
  });

  it("does not overrule a separator the person chose", async () => {
    vi.mocked(api.upload)
      .mockResolvedValueOnce(lessonOf(WISLA))
      .mockResolvedValue(lessonOf({ ...WISLA, decimal_separator: "." }, { suggested: { decimal_separator: "," } }));
    open();
    fireEvent.change(await screen.findByLabelText("The amounts are written like"), {
      target: { value: "." },
    });
    await waitFor(() => expect(api.upload).toHaveBeenCalledTimes(2));
    await new Promise((done) => setTimeout(done, 20));
    expect(api.upload).toHaveBeenCalledTimes(2);
    expect(specSent(vi.mocked(api.upload).mock.calls[1])?.decimal_separator).toBe(".");
  });

  it("saves a new format under its name, for the account, and hands it back", async () => {
    vi.mocked(api.upload).mockResolvedValue(lessonOf(WISLA));
    const saved = { id: "fmt-1", name: "Wisła", version: 1, spec: WISLA, versions: [], imports: 0, account_ids: ["acc-1"] };
    vi.mocked(api.post).mockResolvedValue(saved);
    const onSaved = open();
    const save = await screen.findByRole("button", { name: "Save and read the file again" });
    // A format with no name is not saved.
    expect((save as HTMLButtonElement).disabled).toBe(true);
    fireEvent.change(screen.getByLabelText("Name, such as the bank and the kind of export"), {
      target: { value: "Wisła" },
    });
    fireEvent.click(save);
    await waitFor(() => expect(onSaved).toHaveBeenCalledWith(saved));
    expect(api.post).toHaveBeenCalledWith("/households/house-1/statement-formats", {
      spec: WISLA,
      account_id: "acc-1",
      name: "Wisła",
    });
  });

  it("says what is missing rather than offering to save", async () => {
    vi.mocked(api.upload).mockResolvedValue(
      lessonOf({ ...WISLA, columns: { amount: "Kwota" } }, { invalid: { reason: "no_date", field: "date" }, result: [], readable: 0 }),
    );
    open();
    expect(await screen.findByText("Say which column is the date.")).toBeTruthy();
    const save = screen.getByRole("button", { name: "Save and read the file again" });
    expect((save as HTMLButtonElement).disabled).toBe(true);
  });
});

describe("the list of formats", () => {
  const FORMATS: StatementFormat[] = [
    { id: "f-n", name: "Noordbank", version: 3, spec: NOORD, versions: [{ version: 3, taught_at: "2026-03-02T10:00:00" }], imports: 1, account_ids: ["acc-2"] },
    { id: "f-w", name: "Wisła", version: 1, spec: WISLA, versions: [{ version: 1, taught_at: "2026-01-05T10:00:00" }], imports: 7, account_ids: ["acc-1"] },
  ];
  const ACCOUNTS = [
    { id: "acc-1", name: "Checking" },
    { id: "acc-2", name: "Visa" },
  ] as Account[];

  beforeEach(() => {
    vi.mocked(api.get).mockImplementation(async (path: string) =>
      (path.endsWith("/statement-formats") ? FORMATS : ACCOUNTS) as never,
    );
  });

  function names(): string[] {
    return within(screen.getByRole("table"))
      .getAllByRole("row")
      .slice(1)
      .map((row) => within(row).getAllByRole("cell")[0].querySelector("strong")!.textContent!);
  }

  function show() {
    render(
      <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
        <StatementFormats household={HOUSEHOLD} />
      </QueryClientProvider>,
    );
  }

  it("sorts at every heading, on what the column means", async () => {
    show();
    await screen.findByText("Noordbank");
    expect(names()).toEqual(["Noordbank", "Wisła"]);
    fireEvent.click(screen.getByRole("button", { name: /Imports/ }));
    expect(names()).toEqual(["Noordbank", "Wisła"]);
    fireEvent.click(screen.getByRole("button", { name: /Imports/ }));
    expect(names()).toEqual(["Wisła", "Noordbank"]);
    fireEvent.click(screen.getByRole("button", { name: /Taught/ }));
    expect(names()).toEqual(["Wisła", "Noordbank"]);
    fireEvent.click(screen.getByRole("button", { name: /Version/ }));
    expect(names()).toEqual(["Wisła", "Noordbank"]);
    // By the account's name, not its id: Checking before Visa.
    fireEvent.click(screen.getByRole("button", { name: /Read first for/ }));
    expect(names()).toEqual(["Wisła", "Noordbank"]);
    fireEvent.click(screen.getByRole("button", { name: /Read first for/ }));
    expect(names()).toEqual(["Noordbank", "Wisła"]);
  });

  it("says what each format reads, column by column", async () => {
    show();
    expect(await screen.findByText("Date: Dzień operacji · Amount: Kwota")).toBeTruthy();
    expect(
      screen.getByText("Date: Boekdatum · Amount: Bedrag · In or out: Af Bij · Status: Status"),
    ).toBeTruthy();
  });

  it("links the ticked account to the format whose dialog is open", async () => {
    vi.mocked(api.put).mockResolvedValue(FORMATS[1]);
    show();
    await screen.findByText("Wisła");
    fireEvent.click(within(screen.getAllByRole("row")[2]).getByRole("button", { name: "Accounts" }));
    const dialog = await screen.findByRole("dialog");
    const visa = within(dialog).getByLabelText("Visa") as HTMLInputElement;
    expect(visa.checked).toBe(false);
    expect((within(dialog).getByLabelText("Checking") as HTMLInputElement).checked).toBe(true);
    fireEvent.click(visa);
    await waitFor(() =>
      expect(api.put).toHaveBeenCalledWith("/households/house-1/statement-formats/f-w/accounts/acc-2", {}),
    );
  });
});
