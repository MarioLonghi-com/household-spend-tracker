// @vitest-environment jsdom

/**
 * `/snap` when the phone's storage says no, and what it keeps hold of.
 *
 * - A phone with no room left aborts the write that parks a photo. The page
 *   waited for an answer that never came, so the photo was neither sent nor
 *   listed, and nor was any picked after it.
 * - Every use opened a connection and closed none, and an open connection
 *   blocks the database being deleted -- which is what signing out does.
 * - A photo landing rebuilt the whole list of sent ones, taking the note
 *   being typed into one of them with it.
 *
 * IndexedDB is a small stand-in that aborts and counts connections as a
 * browser does. What is asserted is what was sent, what is on the page, and
 * whether the database could be deleted.
 */

import { beforeAll, beforeEach, expect, it, vi } from "vitest";
import html from "../../app/static/snap/index.html?raw";

const SCRIPT = "../../app/static/snap/snap.js";

type Rec = { id: string; name: string };
const rows = new Map<string, Rec>();
let connections = 0;
/** Which kinds of write the storage refuses at the moment. */
let refuse: "put" | "delete" | null = null;

function fakeIndexedDb() {
  const later = (run: () => void) => setTimeout(run, 0);
  const connection = () => {
    let open = true;
    connections += 1;
    return {
      close: () => {
        if (open) connections -= 1;
        open = false;
      },
      transaction: () => {
        const tx: {
          error: Error | null;
          oncomplete?: () => void;
          onabort?: () => void;
          onerror?: () => void;
          objectStore: () => unknown;
        } = { error: null, objectStore: () => store };
        const write = (kind: "put" | "delete", change: () => void) => {
          // As a full disk does: the transaction aborts, no request errors.
          if (refuse === kind) tx.error = new Error("QuotaExceededError");
          else change();
          return { result: undefined };
        };
        const store = {
          getAll: () => ({ result: [...rows.values()] }),
          put: (one: Rec) => write("put", () => rows.set(one.id, one)),
          delete: (id: string) => write("delete", () => rows.delete(id)),
        };
        later(() => (tx.error ? tx.onabort?.() : tx.oncomplete?.()));
        return tx;
      },
    };
  };
  return {
    open: () => {
      const request: { result?: unknown; onsuccess?: () => void } = {};
      later(() => {
        request.result = connection();
        request.onsuccess?.();
      });
      return request;
    },
  };
}

const posted: string[] = [];

/** Pick files from the library, as the page's own input hands them over. */
function pick(...names: string[]) {
  const input = document.querySelector("input[type=file][multiple]") as HTMLInputElement;
  Object.defineProperty(input, "files", {
    value: names.map((name) => new File([name], name, { type: "text/plain" })),
    configurable: true,
  });
  input.dispatchEvent(new Event("change"));
}

const landed = () => [...document.querySelectorAll("#landed .name")].map((one) => one.textContent);
const queued = () => [...document.querySelectorAll("#queue .name")].map((one) => one.textContent);
const arrived = (name: string) => vi.waitFor(() => expect(landed()).toContain(name), { timeout: 3_000 });

beforeAll(async () => {
  document.body.innerHTML = html.slice(html.indexOf("<body"), html.lastIndexOf("</body>"));
  URL.createObjectURL = () => "blob:test";
  URL.revokeObjectURL = () => {};
  vi.stubGlobal("indexedDB", fakeIndexedDb());
  vi.stubGlobal("fetch", (url: string, init?: RequestInit) => {
    const json = (body: unknown, status = 200) =>
      Promise.resolve(new Response(JSON.stringify(body), { status }));
    if (url === "/api/households") {
      return json([
        { id: "house-a", name: "Ours", colours: null },
        { id: "house-b", name: "The flat", colours: null },
      ]);
    }
    if (url === "/api/me") return json({ id: "user-a", display_name: "Bea" });
    if (init?.method === "POST") {
      posted.push(((init.body as FormData).get("file") as File).name);
      return json({ receipt: { id: `r-${posted.length}` } }, 201);
    }
    return json({}, 200);
  });
  await import(/* @vite-ignore */ new URL(SCRIPT, import.meta.url).href);
  await vi.waitFor(() => expect(document.getElementById("house")!.textContent).toContain("Ours"));
});

beforeEach(() => {
  refuse = null;
});

it("sends a photo the phone has no room to keep, and the ones picked with it", async () => {
  refuse = "put";
  pick("one.jpg", "two.jpg");
  await arrived("two.jpg");
  expect(posted).toEqual(["one.jpg", "two.jpg"]);
  expect(queued()).toEqual([]);
});

it("does not call a photo that is in the inbox failed when its copy cannot be removed", async () => {
  refuse = "delete";
  pick("three.jpg");
  await arrived("three.jpg");
  expect(queued()).toEqual([]);
});

it("leaves no connection open, so signing out can delete the database", async () => {
  pick("four.jpg");
  await arrived("four.jpg");
  await vi.waitFor(() => expect(connections).toBe(0), { timeout: 1_000 });
});

it("leaves a note being typed alone when another photo lands", async () => {
  pick("five.jpg");
  await arrived("five.jpg");
  const note = document.querySelector("#landed .note-field") as HTMLInputElement;
  note.focus();
  note.value = "lunch with";

  pick("six.jpg");
  await arrived("six.jpg");

  expect(landed().slice(0, 2)).toEqual(["six.jpg", "five.jpg"]);
  const notes = [...document.querySelectorAll("#landed .note-field")] as HTMLInputElement[];
  expect(notes.slice(0, 2).map((one) => one.value)).toEqual(["", "lunch with"]);
  expect(document.activeElement).toBe(notes[1]);
});
