// @vitest-environment jsdom

/**
 * Screens arrive when they are opened, and one that cannot says so.
 *
 * A deploy replaces the files the screens are in, so a page left open since
 * before it asks for one that has gone. The menu stays, the message offers a
 * reload, and trying again really asks again -- `React.lazy` on its own keeps
 * the first failure for as long as the page lives.
 *
 * The screens are stand-ins whose fetching is counted and can be made to
 * fail: `load` below is what the browser fetching a screen's file is.
 */

import { Suspense, useState } from "react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";

const fetched = vi.hoisted(() => [] as string[]);
vi.mock("./screens/Rules", () => {
  fetched.push("rules");
  return { Rules: () => <h1>The rules screen</h1> };
});
vi.mock("./screens/Transfers", () => {
  fetched.push("transfers");
  return { Transfers: () => <h1>The transfers screen</h1> };
});
vi.mock("./help/HelpPanel", () => {
  throw new TypeError("Failed to fetch dynamically imported module");
});
vi.mock("./lib/api", () => ({
  api: { get: vi.fn(), post: vi.fn(), patch: vi.fn(), put: vi.fn(), del: vi.fn(), upload: vi.fn() },
  ApiError: class ApiError extends Error {},
  setUnauthorizedHandler: () => {},
}));

import { api } from "./lib/api";
import { EVERYTHING } from "./lib/capabilities";
import { App } from "./App";
import { ScreenBoundary } from "./components/ScreenBoundary";
import { lazyScreen } from "./components/lazyScreen";

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  window.localStorage.clear();
});

function boot() {
  vi.mocked(api.get).mockImplementation((path: string) => {
    if (path === "/health") return Promise.resolve({ setup_required: false });
    if (path === "/capabilities") return Promise.resolve(EVERYTHING);
    if (path === "/me")
      return Promise.resolve({
        id: "user-a", email: "a@example.test", display_name: "Alice", role: "owner", disabled_at: null,
      });
    if (path === "/households")
      return Promise.resolve([
        { id: "household-a", name: "Alpha", colours: null },
        { id: "household-b", name: "Beta", colours: null },
      ]);
    return new Promise(() => {});
  });
  render(
    <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
      <App />
    </QueryClientProvider>,
  );
}

it("fetches a screen when it is opened, and not before", async () => {
  boot();
  const menu = await screen.findByRole("button", { name: "Payee Naming Rules" });
  expect(fetched).toEqual([]);

  fireEvent.click(menu);
  await screen.findByRole("heading", { name: "The rules screen" });
  expect(fetched).toEqual(["rules"]);
});

it("says so in the help panel when that is what has gone, with the page still there", async () => {
  vi.spyOn(console, "error").mockImplementation(() => {});
  boot();
  fireEvent.click(await screen.findByRole("button", { name: "Help" }));
  const panel = await screen.findByRole("dialog", { name: "Ask how to…" });
  expect(panel.textContent).toContain("could not be fetched");

  fireEvent.click(screen.getAllByRole("button", { name: "Close" })[0]);
  expect(screen.queryByRole("dialog")).toBeNull();
  expect(screen.getByRole("button", { name: "Payee Naming Rules" })).toBeTruthy();
});

describe("a screen whose file has gone", () => {
  function mount() {
    vi.spyOn(console, "error").mockImplementation(() => {});
    let gone = true;
    const load = vi.fn(async () => {
      if (gone) throw new TypeError("Failed to fetch dynamically imported module");
      return ({ name }: { name: string }) => <h1>{name}</h1>;
    });
    const Payees = lazyScreen<{ name: string }>(load);
    function Shell() {
      const [page, setPage] = useState("payees");
      return (
        <>
          <button onClick={() => setPage("payees")}>Payees</button>
          <button onClick={() => setPage("other")}>Other</button>
          <ScreenBoundary resetKey={page}>
            <Suspense fallback={null}>{page === "payees" ? <Payees name="The payees" /> : <h1>Other page</h1>}</Suspense>
          </ScreenBoundary>
        </>
      );
    }
    render(<Shell />);
    return { load, back: () => (gone = false) };
  }

  it("says so, offers a reload, and leaves the menu", async () => {
    mount();
    expect((await screen.findByRole("alert")).textContent).toContain("could not be fetched");
    expect(screen.getByRole("button", { name: "Reload" })).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Other" }));
    expect(screen.getByRole("heading", { name: "Other page" })).toBeTruthy();
    expect(screen.queryByRole("alert")).toBeNull();
  });

  it("asks for it again on Try again, and shows it once it is there", async () => {
    const { load, back } = mount();
    await screen.findByRole("alert");
    fireEvent.click(screen.getByRole("button", { name: "Try again" }));
    await vi.waitFor(() => expect(load).toHaveBeenCalledTimes(2));
    await screen.findByRole("alert");

    back();
    fireEvent.click(screen.getByRole("button", { name: "Try again" }));
    await screen.findByRole("heading", { name: "The payees" });
  });

  it("asks for it again on coming back to it from another screen", async () => {
    const { back } = mount();
    await screen.findByRole("alert");
    fireEvent.click(screen.getByRole("button", { name: "Other" }));
    back();
    fireEvent.click(screen.getByRole("button", { name: "Payees" }));
    await screen.findByRole("heading", { name: "The payees" });
  });
});
