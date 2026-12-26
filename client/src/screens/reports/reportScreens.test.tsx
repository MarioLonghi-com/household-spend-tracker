// @vitest-environment jsdom

/**
 * The Dashboard, the builder, All reports, Recurring payments and Ledger
 * health, against answers written here.
 *
 * Each test looks at what was sent or what is on screen afterwards: which
 * tiles in which order, which definition, which filters. The arithmetic is the
 * server's and is tested there.
 */

import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import type { ReactElement } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { api } from "../../lib/api";
import type { Household } from "../../lib/types";
import type {
  AccountHealth,
  Definition,
  HealthMonth,
  RecurringStream,
  ReportAnswer,
  ReportCatalogue,
  ReportRows,
  ReportShape,
} from "../../reports/types";
import { AllReports } from "./AllReports";
import { Dashboard, moved } from "./Dashboard";
import { LedgerHealth } from "./LedgerHealth";
import { RecurringPayments } from "./RecurringPayments";
import { ReportBuilder } from "./ReportBuilder";

vi.mock("../../lib/api", () => ({
  api: { get: vi.fn(), post: vi.fn(), patch: vi.fn(), put: vi.fn(), del: vi.fn(), upload: vi.fn() },
  ApiError: class ApiError extends Error {},
}));

const HOUSEHOLD = { id: "house-1", name: "Ours", base_currency: "EUR" } as unknown as Household;

const SHAPES: ReportShape[] = [
  { measure: "spend", by: "month", split: null, views: ["bars", "line", "table", "count"] },
  { measure: "spend", by: "month", split: "group", views: ["stacked", "table"] },
  { measure: "spend", by: "category", split: null, views: ["bars", "table"] },
];

function definition(over: Partial<Definition> = {}): Definition {
  return {
    schema_version: 1,
    kind: "report",
    measure: "spend",
    by: "category",
    split: null,
    range: { preset: "latest_12" },
    currency: "split",
    view: "bars",
    filters: { accounts: null, categories: null, payees: null, cleared: null },
    ...over,
  };
}

const CATALOGUE: ReportCatalogue = {
  schema_version: 1,
  measures: ["spend"],
  dimensions: ["month", "category", "payee"],
  ranges: ["latest_6", "latest_12"],
  cleared: ["uncleared", "cleared", "reconciled"],
  shapes: SHAPES,
  limits: { tiles: 24, span: 4, days: 731 },
  built_in: [
    { key: "spending-by-category", definition: definition() },
    { key: "spending-by-payee", definition: definition({ by: "payee", view: "table" }) },
    { key: "uncategorised", definition: definition({ by: "month", view: "count" }) },
  ],
};

/** Two currencies, two series in each, and none of the figures the same. */
function answer(): ReportAnswer {
  const series = (key: string, name: string, minor: number, count: number) => ({
    key, name, values: [minor], total_minor: minor, total: String(minor / 100), count,
  });
  const panel = (currency: string, one: number, two: number) => ({
    currency,
    series: [series("rent", "Rent", one, 3), series("food", "Food", two, 4)],
    total_minor: one + two,
    total: String((one + two) / 100),
    count: 7,
    missing_months: [],
    capped: false,
  });
  return {
    since: "2025-12-01",
    until: "2026-11-30",
    columns: ["total"],
    panels: [panel("EUR", 90_000, 12_000), panel("GBP", 45_000, 3_100)],
    transfers_counted: 0,
    excluded: { transfers: 0, opening_balances: 0, reimbursements: 0 },
    coverage: { months_in_range: 12, months_with_activity: 12 },
    unresolved: {},
    converted: false,
    rate_source: null,
    rates_used: [],
    not_converted: [],
    rates_status: null,
  };
}

function rows(over: Partial<ReportRows["register_filter"]> = {}): ReportRows {
  return {
    figure_minor: 1_500,
    figure: "15.00",
    total_minor: -1_500,
    total: "-15.00",
    currency: "GBP",
    converted: false,
    count: 1,
    capped: false,
    entries: [
      { id: "t1", date: "2026-11-02", payee_name: "Corner shop", account_id: "uk", account_name: "UK card", amount: -1_500, currency: "GBP", category_name: null, memo: null },
    ] as unknown as ReportRows["entries"],
    balances: [],
    register_filter: {
      since: null, until: null, accounts: ["uk"], categories: null, uncategorised: true, payees: null, cleared: null, currencies: ["GBP"],
      ...over,
    },
  };
}

const TILES = [
  { report: "builtin:spending-by-category", span: 2 },
  { report: "builtin:uncategorised", span: 1 },
  { report: "saved:own", span: 4 },
];

let answers: Record<string, unknown>;

function serve(method: "get" | "post") {
  vi.mocked(api[method]).mockImplementation(((path: string, body?: unknown) => {
    const tail = path.replace("/households/house-1/", "");
    if (tail === "reports/run") {
      const asks = (body as { reports: ({ report: string } | { definition: Definition })[] }).reports;
      return Promise.resolve({
        results: asks.map((ask) => {
          const reference = "report" in ask ? ask.report : null;
          const found = CATALOGUE.built_in.find((one) => `builtin:${one.key}` === reference);
          return {
            report: reference,
            name: reference === "saved:own" ? "Ours alone" : null,
            definition: "definition" in ask ? ask.definition : (found?.definition ?? definition()),
            answer: answer(),
            error: null,
          };
        }),
      });
    }
    const own = answers[`${method} ${tail}`];
    if (own) return Promise.resolve(own);
    const key = Object.keys(answers).find((one) => tail.startsWith(one));
    return key ? Promise.resolve(answers[key]) : Promise.resolve([]);
  }) as never);
}

beforeEach(() => {
  answers = {
    "reports/catalogue": CATALOGUE,
    "reports/saved": [{ id: "own", name: "Ours alone", definition: definition(), revision: 4 }],
    "reports/dashboard": { tiles: TILES, revision: 7 },
    "reports/behind": rows(),
  };
  serve("get");
  serve("post");
});

afterEach(() => {
  cleanup();
  window.localStorage.clear();
  vi.clearAllMocks();
});

function show(node: ReactElement) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(<QueryClientProvider client={client}>{node}</QueryClientProvider>);
}

const nothing = () => {};
const dashboard = (over: Partial<Parameters<typeof Dashboard>[0]> = {}) => (
  <Dashboard household={HOUSEHOLD} onOpenReport={nothing} onAllReports={nothing} onOpenRegister={nothing} {...over} />
);
const names = () => [...document.querySelectorAll(".dash > .tile h2")].map((one) => one.textContent);

describe("the Dashboard", () => {
  it("keeps each currency's figures apart", async () => {
    show(dashboard());
    const tile = await screen.findByRole("region", { name: "Spending by category" });
    await within(tile).findByText("€900.00");
    expect(within(tile).getByText("£450.00")).toBeTruthy();
    // 900 and 450 are never one figure.
    expect(tile.textContent).not.toMatch(/1,350/);
  });

  it("sends the tiles in their new order and width, with the revision it began from", async () => {
    vi.mocked(api.put).mockImplementation(((_: string, body: { tiles: unknown }) =>
      Promise.resolve({ ...body, revision: 8 })) as never);
    show(dashboard());
    await screen.findByRole("region", { name: "Ours alone" });
    fireEvent.click(screen.getByRole("button", { name: "Arrange tiles" }));
    fireEvent.click(screen.getByRole("button", { name: "Move Ours alone up" }));
    fireEvent.change(screen.getByLabelText("Width of Uncategorised"), { target: { value: "3" } });
    fireEvent.click(screen.getByRole("button", { name: "Remove Spending by category" }));
    fireEvent.change(screen.getByLabelText("Add a tile"), { target: { value: "builtin:spending-by-payee" } });
    expect(names()).toEqual(["Ours alone", "Uncategorised", "Spending by payee"]);
    expect(api.put).not.toHaveBeenCalled();

    fireEvent.click(screen.getByRole("button", { name: "Save" }));
    await waitFor(() =>
      expect(api.put).toHaveBeenCalledWith("/households/house-1/reports/dashboard", {
        revision: 7,
        tiles: [
          { report: "saved:own", span: 4 },
          { report: "builtin:uncategorised", span: 3 },
          { report: "builtin:spending-by-payee", span: 2 },
        ],
      }),
    );
  });

  it("goes back to what it was on Cancel", async () => {
    show(dashboard());
    await screen.findByRole("region", { name: "Ours alone" });
    const before = names();
    fireEvent.click(screen.getByRole("button", { name: "Arrange tiles" }));
    fireEvent.click(screen.getByRole("button", { name: "Remove Uncategorised" }));
    expect(names()).toHaveLength(2);
    fireEvent.click(screen.getByRole("button", { name: "Cancel" }));
    expect(names()).toEqual(before);
    expect(api.put).not.toHaveBeenCalled();
  });

  it("moves one tile and leaves the others in order", () => {
    const of = (order: string) => [...order].map((report) => ({ report, span: 1 }));
    expect(moved(of("abcd"), 0, 2).map((one) => one.report).join("")).toBe("bcad");
    expect(moved(of("abcd"), 3, 1).map((one) => one.report).join("")).toBe("adbc");
  });

  it("asks for the rows of the figure pressed, and opens Transactions on its filters", async () => {
    const onOpenRegister = vi.fn();
    show(dashboard({ onOpenRegister }));
    const tile = await screen.findByRole("region", { name: "Spending by category" });
    fireEvent.click(await within(tile).findByRole("button", { name: /£31\.00/ }));
    await waitFor(() =>
      expect(api.post).toHaveBeenCalledWith("/households/house-1/reports/behind", {
        report: "builtin:spending-by-category",
        currency: "GBP",
        series: "food",
        column: undefined,
      }),
    );
    fireEvent.click(await screen.findByRole("button", { name: "Open in Transactions" }));
    expect(onOpenRegister).toHaveBeenCalledWith(
      expect.objectContaining({ accounts: ["uk"], backlog: true, currencies: ["GBP"] }),
    );
  });
});

describe("the report builder", () => {
  const builder = (report: string, onOpenReport = nothing as (one: string) => void) => (
    <ReportBuilder
      household={HOUSEHOLD}
      report={report}
      onOpenReport={onOpenReport}
      onBack={nothing}
      onOpenRegister={nothing}
      onOpenExchangeRates={nothing}
    />
  );
  const lastAsk = () => {
    const runs = vi.mocked(api.post).mock.calls.filter(([path]) => String(path).endsWith("/run"));
    return (runs.at(-1)![1] as { reports: unknown[] }).reports[0];
  };

  it("asks for the changed report, and saves it as a new one under a name", async () => {
    const opened = vi.fn();
    show(builder("builtin:spending-by-category", opened));
    fireEvent.change(await screen.findByLabelText(/^For each/), { target: { value: "month" } });
    const changed = definition({ by: "month" });
    await waitFor(() => expect(lastAsk()).toEqual({ definition: changed }));
    expect(screen.getByText("Not saved")).toBeTruthy();
    // A built-in cannot be saved over.
    expect(screen.queryByRole("button", { name: "Save" })).toBeNull();

    answers["post reports/saved"] = { id: "new", name: "By month", definition: changed, revision: 1 };
    fireEvent.click(screen.getByRole("button", { name: "Save as…" }));
    // A changed built-in is not that report any more, so its name is not offered.
    const name = screen.getByLabelText<HTMLInputElement>("Name");
    expect(name.value).toBe("");
    fireEvent.change(name, { target: { value: " By month " } });
    fireEvent.click(screen.getByRole("button", { name: "Save report" }));
    await waitFor(() => expect(opened).toHaveBeenCalledWith("saved:new"));
    expect(api.post).toHaveBeenCalledWith("/households/house-1/reports/saved", { name: "By month", definition: changed });
  });

  it("saves over a report of the household's own, with the revision the changes began from", async () => {
    const changed = definition({ view: "table" });
    vi.mocked(api.put).mockResolvedValue({ id: "own", name: "Ours alone", definition: changed, revision: 5 });
    show(builder("saved:own"));
    fireEvent.change(await screen.findByLabelText(/^Shown as/), { target: { value: "table" } });
    fireEvent.click(screen.getByRole("button", { name: "Save" }));
    await waitFor(() =>
      expect(api.put).toHaveBeenCalledWith("/households/house-1/reports/saved/own", { revision: 4, definition: changed }),
    );
    await waitFor(() => expect(screen.queryByText("Not saved")).toBeNull());
  });

  it("throws the changes away on Revert", async () => {
    show(builder("saved:own"));
    const kind = await screen.findByLabelText<HTMLSelectElement>(/^Shown as/);
    fireEvent.change(kind, { target: { value: "table" } });
    expect(kind.value).toBe("table");
    fireEvent.click(screen.getByRole("button", { name: "Revert" }));
    expect(kind.value).toBe("bars");
    expect(screen.queryByText("Not saved")).toBeNull();
  });
});

describe("All reports", () => {
  it("adds a report from a file, and says which filters stayed behind", async () => {
    vi.mocked(api.post).mockResolvedValue({
      report: { id: "from", name: "Travel", definition: definition(), revision: 1 },
      removed_filters: ["accounts", "payees"],
    });
    show(<AllReports household={HOUSEHOLD} onOpen={nothing} onOpenReport={nothing} onDashboard={nothing} />);
    const file = new File(['{"name":"Travel"}'], "travel.json", { type: "application/json" });
    fireEvent.change(screen.getByLabelText("A report saved as a file"), { target: { files: [file] } });
    await screen.findByText(/Added Travel\. Its filter on accounts and payees was left out/);
    expect(api.post).toHaveBeenCalledWith("/households/house-1/reports/saved/file", { text: '{"name":"Travel"}' });
  });

  it("deletes only after a question", async () => {
    vi.mocked(api.del).mockResolvedValue(undefined);
    show(<AllReports household={HOUSEHOLD} onOpen={nothing} onOpenReport={nothing} onDashboard={nothing} />);
    fireEvent.click(await screen.findByRole("button", { name: "Delete Ours alone" }));
    expect(api.del).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole("button", { name: "Delete the report" }));
    await waitFor(() => expect(api.del).toHaveBeenCalledWith("/households/house-1/reports/saved/own"));
  });
});

function stream(over: Partial<RecurringStream> = {}): RecurringStream {
  return {
    key: "k1", payee_name: "Landlord", category_name: "Rent", currency: "EUR", income: false, cadence: "monthly", per_year: 12,
    typical_minor: -85_000, year_minor: -1_020_000, last: "2026-12-02", next: "2027-01-02", stopped: false, varies: false,
    seen_twice: false, change: null, count: 12, ...over,
  };
}

describe("Recurring payments", () => {
  beforeEach(() => {
    answers["reports/recurring"] = {
      streams: [
        stream(),
        stream({ key: "k2", payee_name: "Film club", currency: "GBP", typical_minor: -999, year_minor: -11_988, change: { from_minor: -799, since: "2026-06-11" } }),
        stream({ key: "k3", payee_name: "Employer", income: true, typical_minor: 210_000, year_minor: 2_520_000 }),
        stream({ key: "k4", payee_name: "Old gym", typical_minor: -2_500, stopped: true }),
      ],
      years: [
        { currency: "EUR", year_minor: -1_020_000, count: 1 },
        { currency: "GBP", year_minor: -11_988, count: 1 },
      ],
      expected: [{ date: "2027-01-02", key: "k1", payee_name: "Landlord", amount_minor: -85_000, currency: "EUR" }],
      until: "2027-03-26",
    };
  });

  it("puts each stream where it belongs, and a year's cost in each currency", async () => {
    show(<RecurringPayments household={HOUSEHOLD} onOpenRegister={nothing} />);
    const [bills, expected] = await screen.findAllByRole("table");
    const listed = within(bills).getAllByRole("rowheader").map((one) => one.textContent);
    expect(listed).toEqual(["LandlordRent", "Film clubRent"]);
    expect(within(bills).getByText(/Was £7\.99 before/)).toBeTruthy();
    expect(within(expected).getByText("€850.00")).toBeTruthy();
    const years = document.querySelector(".report-figures")!;
    expect(years.textContent).toContain("€10,200.00");
    expect(years.textContent).toContain("£119.88");
    expect(screen.getByText("Old gym").closest("li")!.textContent).toContain("€25.00");
  });
});

describe("Ledger health", () => {
  const month = (at: string, state: HealthMonth["state"], count = 0): HealthMonth => ({ month: at, state, rows: count });
  const account = (over: Partial<AccountHealth>): AccountHealth => ({
    account_id: "visa", account_name: "Visa", currency: "EUR",
    months: [month("2026-10", "imported", 9), month("2026-11", "typed", 2), month("2026-12", "running", 1)],
    missing: [], last_import: null, last_row: "2026-12-01", reconciled_to: "2026-12-10", uncleared: 3, cleared: 5, reconciled: 8,
    spend_count: 10, spend_minor: 20_000, receipt_count: 4, receipt_minor: 15_000, uncategorised_count: 0, uncategorised_minor: 0,
    ...over,
  });

  beforeEach(() => {
    answers["reports/health/behind"] = rows();
    answers["reports/health"] = {
      today: "2026-12-26", since: "2026-01-01", until: "2026-12-31", imports: [],
      accounts: [
        account({}),
        account({
          account_id: "uk", account_name: "UK card", currency: "GBP", reconciled_to: null, uncategorised_count: 6, spend_count: 0,
          months: [month("2026-10", "missing"), month("2026-11", "missing"), month("2026-12", "running")],
          missing: ["2026-10", "2026-11"],
        }),
      ],
    };
  });

  it("names the missing months, and says a share only where something was spent", async () => {
    show(<LedgerHealth household={HOUSEHOLD} onOpenRegister={nothing} />);
    const visa = (await screen.findByRole("rowheader", { name: /Visa/ })).closest("tr")!;
    const uk = screen.getByRole("rowheader", { name: /UK card/ }).closest("tr")!;
    expect(visa.textContent).toContain("No gaps");
    expect(visa.textContent).toContain("16 days ago");
    expect(visa.textContent).toContain("40%");
    expect(visa.textContent).toContain("75% of the amount");
    expect(uk.textContent).toContain("Missing: Oct 2026 and Nov 2026");
    expect(uk.textContent).toContain("Never");
    expect(uk.textContent).not.toContain("%");
  });

  it("opens the rows of one check on one account", async () => {
    const onOpenRegister = vi.fn();
    show(<LedgerHealth household={HOUSEHOLD} onOpenRegister={onOpenRegister} />);
    const uk = (await screen.findByRole("rowheader", { name: /UK card/ })).closest("tr")!;
    fireEvent.click(within(uk).getByRole("button", { name: "6" }));
    fireEvent.click(await screen.findByRole("button", { name: "Open in Transactions" }));
    const asked = vi.mocked(api.get).mock.calls.map(([path]) => String(path)).find((path) => path.includes("health/behind"))!;
    const query = new URLSearchParams(asked.split("?")[1]);
    expect([query.get("account_id"), query.get("check")]).toEqual(["uk", "uncategorised"]);
    expect(onOpenRegister).toHaveBeenCalledWith(expect.objectContaining({ accounts: ["uk"], backlog: true }));
  });
});

describe("in en-XA, the new screens show no English", () => {
  const DATA = new Set(
    "Ours alone Rent Food Landlord Employer Film club Old gym Visa UK card Corner shop EUR GBP".split(" "),
  );

  it.each([
    ["the Dashboard", dashboard(), ".dash > .tile h2"],
    ["All reports", <AllReports household={HOUSEHOLD} onOpen={nothing} onOpenReport={nothing} onDashboard={nothing} />, ".report-card"],
    [
      "the builder",
      <ReportBuilder household={HOUSEHOLD} report="builtin:spending-by-category" onOpenReport={nothing} onBack={nothing} onOpenRegister={nothing} onOpenExchangeRates={nothing} />,
      ".build-answer header",
    ],
  ])("%s", async (_, node, there) => {
    const { activate } = await import("../../lib/i18n");
    const { untranslated } = await import("../../test-pseudo");
    await activate("en-XA");
    try {
      show(node);
      await waitFor(() => expect(document.querySelector(there)).toBeTruthy());
      // The definition is what a program reads, so it is not translated.
      document.querySelector(".build-definition pre")?.remove();
      expect(untranslated(document.body).filter((word) => !DATA.has(word))).toEqual([]);
    } finally {
      await activate("en");
    }
  });
});
