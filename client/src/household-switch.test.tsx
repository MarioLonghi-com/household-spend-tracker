// @vitest-environment jsdom

/**
 * Switching household starts the screen afresh.
 *
 * The household's settings are a form that copies the household into its own
 * state as it mounts. Carried across a switch it still held the first
 * household's name, note and currency, and Save wrote them over the second.
 * Asserted on the request that reached the API, and on what the register asks
 * for after a link had narrowed it to one of the first household's accounts.
 */

import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";

vi.mock("./lib/api", () => ({
  api: { get: vi.fn(), post: vi.fn(), patch: vi.fn(), put: vi.fn(), del: vi.fn(), upload: vi.fn() },
  ApiError: class ApiError extends Error {},
  setUnauthorizedHandler: () => {},
}));

import { api } from "./lib/api";
import { EVERYTHING } from "./lib/capabilities";
import { App } from "./App";

const HOUSEHOLDS = [
  {
    id: "household-a", name: "Alpha", colours: null, base_currency: "EUR", note: "note of A",
    theme: "teal", accent: null, week_start: "monday", receipts_keep_original: true,
  },
  {
    id: "household-b", name: "Beta", colours: null, base_currency: "GBP", note: "note of B",
    theme: "plum", accent: null, week_start: "sunday", receipts_keep_original: false,
  },
];

function boot(search: string) {
  window.history.replaceState(null, "", search);
  vi.mocked(api.get).mockImplementation((path: string) => {
    if (path === "/health") return Promise.resolve({ setup_required: false });
    if (path === "/capabilities") return Promise.resolve(EVERYTHING);
    if (path === "/me")
      return Promise.resolve({
        id: "user-a", email: "a@example.test", display_name: "Alice", role: "member", disabled_at: null,
      });
    if (path === "/households") return Promise.resolve(HOUSEHOLDS);
    if (path === "/themes") return Promise.resolve([]);
    return new Promise(() => {});
  });
  render(
    <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
      <App />
    </QueryClientProvider>,
  );
}

function switchTo(id: string) {
  fireEvent.change(document.querySelector(".nav-scroll select")!, { target: { value: id } });
}

beforeEach(() => {
  vi.mocked(api.get).mockReset();
  vi.mocked(api.patch).mockReset().mockResolvedValue({});
});

afterEach(() => {
  cleanup();
  window.history.replaceState(null, "", "/");
  window.localStorage.clear();
});

it("saves the second household's own settings, not the first one's", async () => {
  boot("/?open=household&household=household-a");
  await screen.findByDisplayValue("note of A");

  switchTo("household-b");
  await screen.findByRole("heading", { level: 1, name: "Beta" });
  fireEvent.click(screen.getAllByRole("button").filter((one) => /^save/i.test(one.textContent ?? ""))[0]);

  await waitFor(() => expect(api.patch).toHaveBeenCalled());
  const [path, body] = vi.mocked(api.patch).mock.calls[0];
  expect(path).toBe("/households/household-b");
  expect(body).toMatchObject({ name: "Beta", base_currency: "GBP", note: "note of B" });
});

it("does not ask the second household for the account a link named in the first", async () => {
  boot("/?open=register&household=household-a&txn=txn-a&account=account-a");
  const asked = (id: string) =>
    vi.mocked(api.get).mock.calls.map(([path]) => path).filter((path) => path.startsWith(`/households/${id}/transactions?`));
  await waitFor(() => expect(asked("household-a").length).toBeGreaterThan(0));
  expect(asked("household-a")[0]).toContain("account_id=account-a");

  switchTo("household-b");
  await waitFor(() => expect(asked("household-b").length).toBeGreaterThan(0));
  expect(asked("household-b").filter((path) => path.includes("account-a"))).toEqual([]);
});
