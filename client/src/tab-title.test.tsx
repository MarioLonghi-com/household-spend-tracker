import { describe, expect, it } from "vitest";
import { menu, menuEntryFor, pageLabel, tabTitle } from "./App";

/** #189: every tab says which page it holds, in the menu's own words. */
describe("the tab title", () => {
  const sections = menu("Casa Doe");

  it("is the app's name, the page, then the household", () => {
    expect(tabTitle("Accounts", "Casa Doe")).toBe("Spend Tracker - Accounts - Casa Doe");
    expect(tabTitle("Accounts", "Flat 2")).toBe("Spend Tracker - Accounts - Flat 2");
    expect(tabTitle("Sign in")).toBe("Spend Tracker - Sign in");
    expect(tabTitle(null)).toBe("Spend Tracker");
  });

  it("keeps a household's name even when it matches a page's", () => {
    expect(tabTitle("Transfers", "Transfers")).toBe("Spend Tracker - Transfers - Transfers");
  });

  it("names a page as the menu does, at every depth", () => {
    expect(pageLabel(sections, "register")).toBe("Transactions");
    expect(pageLabel(sections, "rules")).toBe("Payee Naming Rules");
    // How import works is a help article since #460: no page, no menu entry.
    expect(pageLabel(sections, "import-guide")).toBeNull();
    expect(pageLabel(sections, "dashboard")).toBe("Dashboard");
    expect(pageLabel(sections, "reports")).toBe("All reports");
    // Opened from the Dashboard, and not in the menu.
    expect(pageLabel(sections, "report-builder")).toBe("Report builder");
    expect(menuEntryFor("report-builder")).toBe("dashboard");
    expect(pageLabel(sections, "admin")).toBe("Admin");
  });

  it("names the household page after the household", () => {
    expect(pageLabel(sections, "household")).toBe("Casa Doe");
    expect(pageLabel(menu("Flat 2"), "household")).toBe("Flat 2");
  });

  it("names Statement formats, which Import opens and the menu leaves out (#519)", () => {
    const entries = sections.flatMap((one) => one.children.map((child) => ("key" in child ? child.key : null)));
    expect(entries).not.toContain("statement-formats");
    expect(pageLabel(sections, "statement-formats")).toBe("Statement formats");
    // The menu still says where you are; any other screen marks itself.
    expect(menuEntryFor("statement-formats")).toBe("import");
    expect(menuEntryFor("receipts")).toBe("receipts");
  });

  it("names each report", () => {
    const reports = sections.find((one) => one.id === "reports")!;
    for (const child of reports.children) {
      if ("key" in child) expect(pageLabel(sections, child.key)).toBe(child.label);
    }
  });
});
