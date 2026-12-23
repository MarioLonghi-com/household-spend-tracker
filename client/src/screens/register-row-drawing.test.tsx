// @vitest-environment jsdom

/**
 * A change to one row draws that row, not the whole register.
 *
 * Every tick, and every key in the search box, drew every row on the page
 * again: about a tenth of a second at a thousand rows. Counted by the memos
 * drawn, since each row draws its own once. The rest holds the other half of
 * the bargain: a row left alone still shows and does the right thing.
 */

import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";

vi.mock("../lib/api", () => ({
  api: { get: vi.fn(), post: vi.fn(), patch: vi.fn(), put: vi.fn(), del: vi.fn(), upload: vi.fn() },
  ApiError: class ApiError extends Error {},
}));

/** The rows drawn, by transaction, as the mark beside each memo is looked up. */
const drawn: string[] = [];
vi.mock("../lib/reimbursement", async (original) => {
  const real = await original<typeof import("../lib/reimbursement")>();
  return {
    ...real,
    workState: (txn: Parameters<typeof real.workState>[0]) => {
      drawn.push((txn as { id: string }).id);
      return real.workState(txn);
    },
  };
});

import { api } from "../lib/api";
import { activate } from "../lib/i18n";
import { Register } from "./Register";
import type { Household } from "../lib/types";

const row = (n: number, over: Record<string, unknown> = {}) => ({
  id: `t${n}`, account_id: n % 2 ? "a1" : "a2", currency: n % 2 ? "EUR" : "GBP", date: `2026-07-0${n}`,
  amount: -100 * n, payee_id: null, payee_name: `Shop ${n}`, category_id: null, category_name: null,
  memo: `memo ${n}`, cleared: "cleared", transfer_account_id: null, transfer_transaction_id: null,
  import_id: null, split_id: null, running_balance: null, has_receipt: false, reimbursement: null,
  reimbursed_by_id: null, ...over,
});
let rows: ReturnType<typeof row>[];
let accounts: { id: string; name: string; currency: string }[];

beforeEach(() => {
  rows = [1, 2, 3, 4, 5, 6].map((n) => row(n));
  accounts = [{ id: "a1", name: "Current", currency: "EUR" }, { id: "a2", name: "Sterling", currency: "GBP" }];
  vi.stubGlobal("IntersectionObserver", class { observe() {} disconnect() {} });
  vi.mocked(api.get).mockImplementation(async (path: string) => {
    if (path.includes("/transactions?"))
      return { total: rows.length, needs_category: 0, has_running_balance: false, hidden_by_currency: 0, transactions: rows };
    if (path.endsWith("/accounts")) return accounts;
    if (path.endsWith("/reports/currencies")) return { currencies: ["EUR", "GBP"] };
    return [];
  });
});

afterEach(async () => {
  cleanup();
  window.localStorage.clear();
  await act(() => activate("en"));
});

async function mount() {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  render(
    <QueryClientProvider client={client}>
      <Register household={{ id: "h1", name: "Home", base_currency: "EUR" } as Household} />
    </QueryClientProvider>,
  );
  await waitFor(() => expect(line(6)?.textContent).toContain("Sterling"));
  drawn.length = 0;
  return client;
}

const line = (n: number) => document.querySelector(`tr[data-txn="t${n}"]`) as HTMLTableRowElement;
const box = (n: number) => line(n).querySelector("input[type=checkbox]") as HTMLInputElement;
const ticked = () => [1, 2, 3, 4, 5, 6].filter((n) => box(n).checked);

it("draws only the row that was ticked, and none for a key in the search box", async () => {
  await mount();
  fireEvent.click(box(2));
  expect(new Set(drawn)).toEqual(new Set(["t2"]));

  drawn.length = 0;
  fireEvent.change(screen.getByPlaceholderText(/payee, memo/), { target: { value: "s" } });
  expect(drawn).toEqual([]);
});

it("adds each tick to the ones before it, from rows not drawn since", async () => {
  await mount();
  fireEvent.click(box(2));
  fireEvent.click(box(5));
  expect(ticked()).toEqual([2, 5]);
  fireEvent.click(box(2));
  expect(ticked()).toEqual([5]);

  // And a Shift-click reaches from the last row clicked, over both.
  fireEvent.click(line(1).cells[3]);
  fireEvent.click(line(3).cells[3], { shiftKey: true });
  expect(ticked()).toEqual([1, 2, 3, 5]);
});

it("draws a row again when it, or its account's name, is changed elsewhere", async () => {
  const client = await mount();
  rows = rows.map((one) => (one.id === "t4" ? { ...one, memo: "their words" } : one));
  accounts = [accounts[0], { ...accounts[1], name: "Savings" }];
  await act(() => client.invalidateQueries());

  await waitFor(() => expect(line(4).textContent).toContain("their words"));
  await waitFor(() => expect(line(4).textContent).toContain("Savings"));
  expect(line(3).textContent).toContain("Current");
});

it("draws every row in the new language when it changes", async () => {
  await mount();
  expect(line(1).cells[3].dataset.label).toBe("Account");
  await act(() => activate("sv-SE"));
  expect([line(1), line(6)].map((one) => one.cells[3].dataset.label)).toEqual(["Konto", "Konto"]);
});
