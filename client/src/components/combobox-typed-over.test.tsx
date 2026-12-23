// @vitest-environment jsdom

/**
 * A suggestion taken and then typed over commits what was typed.
 *
 * The value taken is kept for the blur that can follow it in the same tick.
 * Typing did not clear it, so taking "Tesco", carrying on to "Tesco Express"
 * and leaving the field saved "Tesco".
 */

import { useState } from "react";
import { afterEach, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { Combobox } from "./Combobox";

afterEach(cleanup);

function mount() {
  const committed = vi.fn();
  function Field() {
    const [value, setValue] = useState("");
    return (
      <Combobox value={value} onChange={setValue} options={["Tesco", "Lidl"]} onCommit={committed} aria-label="Payee" />
    );
  }
  render(<Field />);
  const input = screen.getByRole("combobox");
  fireEvent.focus(input);
  fireEvent.change(input, { target: { value: "Tes" } });
  fireEvent.keyDown(input, { key: "ArrowDown" });
  fireEvent.keyDown(input, { key: "Enter" });
  return { input, committed };
}

it("commits what was typed after the suggestion, and no longer names the option", () => {
  const { input, committed } = mount();
  fireEvent.change(input, { target: { value: "Tesco Express" } });
  fireEvent.blur(input);
  expect(committed.mock.calls).toEqual([["Tesco Express", undefined]]);
});

it("still commits the suggestion when nothing was typed after it", () => {
  const { input, committed } = mount();
  fireEvent.blur(input);
  expect(committed.mock.calls).toEqual([["Tesco", 0]]);
});
