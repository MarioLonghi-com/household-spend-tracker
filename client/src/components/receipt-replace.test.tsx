// @vitest-environment jsdom

/**
 * Replacing a receipt replaces it, whichever file the server accepts first.
 *
 * Only the very first file a drop ever took said which receipt it replaced.
 * When the server refused that one, the next went up as an extra receipt and
 * the old one stayed. Asserted on the uploads: which file named which receipt.
 */

import { useState } from "react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";

vi.mock("../lib/api", () => ({
  api: { get: vi.fn(), post: vi.fn(), patch: vi.fn(), put: vi.fn(), del: vi.fn(), upload: vi.fn() },
  ApiError: class ApiError extends Error {},
}));

import { api } from "../lib/api";
import { TransactionPanel } from "../screens/Register";
import type { Household, Receipt, Transaction } from "../lib/types";
import { ReceiptDrop } from "./Receipts";

URL.createObjectURL = vi.fn(() => "blob:test");
URL.revokeObjectURL = vi.fn();

afterEach(() => {
  cleanup();
  vi.clearAllMocks();
});

const file = (name: string) => new File([name], name);
const drop = (zone: Element, ...names: string[]) =>
  fireEvent.drop(zone, { dataTransfer: { files: names.map(file) } });

/** Every upload so far, as [file, the receipt it replaces]. */
const sent = () =>
  vi.mocked(api.upload).mock.calls.map(([, form]) => [
    ((form as FormData).get("file") as File).name,
    (form as FormData).get("replaces_id"),
  ]);

/** A server that refuses .txt, and answers with a receipt named for the file. */
function serve() {
  vi.mocked(api.upload).mockImplementation(async (_path, form) => {
    const { name } = (form as FormData).get("file") as File;
    if (name.endsWith(".txt")) throw new Error(`${name} is not a picture`);
    return { receipt: { id: `receipt-${name}` }, warning: null } as never;
  });
}

/** The drop as the panel uses it: once replaced, the new receipt is current. */
function Drop() {
  const [current, setCurrent] = useState("receipt-old");
  return (
    <ReceiptDrop
      target={{ householdId: "h1", transactionId: "t1", replacesId: current }}
      label="Choose the replacement"
      onDone={(result) => setCurrent(result.receipt.id)}
    />
  );
}

/** A receipt the transaction already has. */
const held = (id: string): Receipt => ({
  id, household_id: "h1", transaction_id: "t1", content_sha256: `sha-of-${id}`, original_filename: null,
  media_type: "image/jpeg", byte_size: 10, width: null, height: null, page_count: null, captured_at: null,
  captured_at_is_local: false, gps_lat: null, gps_lon: null, gps_accuracy_m: null, gps_bearing: null,
  camera: null, exif: null, client_encoded: false, note: null, uploaded_by_id: null, uploaded_by_name: null,
  created_at: "2026-07-03T10:00:00Z", download_name: `${id}.jpg`, has_original: false, download_bytes: 10,
  also_on: 0,
});

const zone = () => document.querySelector(".receipt-drop")!;

describe("a replacement", () => {
  it("is made by the file picked after one the server refused", async () => {
    serve();
    render(<Drop />);
    drop(zone(), "bad.txt");
    await screen.findByText(/bad\.txt is not a picture/);

    drop(zone(), "good.jpg");
    await waitFor(() => expect(sent()).toHaveLength(2));
    expect(sent()).toEqual([["bad.txt", "receipt-old"], ["good.jpg", "receipt-old"]]);
  });

  it("is made once when several are picked, by the first one accepted", async () => {
    serve();
    render(<Drop />);
    drop(zone(), "bad.txt", "one.jpg", "two.jpg");
    await waitFor(() => expect(sent()).toHaveLength(3));
    expect(sent()).toEqual([["bad.txt", "receipt-old"], ["one.jpg", "receipt-old"], ["two.jpg", null]]);

    // Retried afterwards, the refused one is an extra: the old one has gone.
    fireEvent.click(await screen.findByRole("button", { name: "Retry" }));
    await waitFor(() => expect(sent()).toHaveLength(4));
    expect(sent()[3]).toEqual(["bad.txt", null]);
  });

  it("replaces the new one when it is replaced in turn", async () => {
    serve();
    render(<Drop />);
    drop(zone(), "one.jpg");
    await waitFor(() => expect(sent()).toHaveLength(1));
    await screen.findByRole("button", { name: "Choose the replacement" });
    drop(zone(), "two.jpg");
    await waitFor(() => expect(sent()).toHaveLength(2));
    expect(sent()[1]).toEqual(["two.jpg", "receipt-one.jpg"]);
  });
});

it("sends every file picked in a transaction's panel, not only the first", async () => {
  serve();
  vi.mocked(api.get).mockImplementation(async (path: string) =>
    path.includes("/receipts")
      ? ([held("receipt-old"), held("receipt-other")] as never)
      : ([] as never),
  );
  const row = {
    id: "t1", account_id: "a1", date: "2026-07-03", amount: -1850, payee_name: "Corner Shop",
    cleared: "uncleared", has_receipt: true,
  } as Transaction;
  render(
    <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
      <TransactionPanel
        txn={row} household={{ id: "h1" } as Household} accountNameOf={() => "Current"} householdId="h1"
        currency="EUR" accountName="Current" payees={[]} groups={[]}
        onClose={() => undefined} onChanged={() => undefined} onSaved={() => undefined}
      />
    </QueryClientProvider>,
  );
  fireEvent.click(await screen.findByRole("button", { name: "Replace" }));
  const button = screen.getByRole("button", { name: "Choose the replacement" });
  drop(button.closest(".receipt-drop")!, "1.jpg", "2.jpg", "3.jpg", "4.jpg", "5.jpg");

  await waitFor(() => expect(sent()).toHaveLength(5));
  expect(sent()).toEqual([
    ["1.jpg", "receipt-old"], ["2.jpg", null], ["3.jpg", null], ["4.jpg", null], ["5.jpg", null],
  ]);
  // And the banner goes once they are all up.
  await waitFor(() => expect(screen.queryByRole("button", { name: "Choose the replacement" })).toBeNull());
});
