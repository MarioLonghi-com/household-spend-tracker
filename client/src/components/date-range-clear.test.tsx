// @vitest-environment jsdom

/** The date range's *Clear* is in the language chosen, and empties both ends. */

import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import { activate } from "../lib/i18n";
import { ALL_DATES, DateRange } from "./DateRange";

afterEach(async () => {
  cleanup();
  await activate("en");
});

it.each([
  ["en", "Clear"],
  ["pt-BR", "Limpar"],
  ["es-ES", "Borrar"],
  ["sv-SE", "Rensa"],
])("in %s the button reads %s and clears the range", async (locale, word) => {
  await activate(locale);
  const onChange = vi.fn();
  render(<DateRange value={{ since: "2026-01-01", until: "2026-02-28" }} onChange={onChange} />);
  fireEvent.click(screen.getByRole("button", { name: word }));
  expect(onChange).toHaveBeenCalledExactlyOnceWith(ALL_DATES);
});
