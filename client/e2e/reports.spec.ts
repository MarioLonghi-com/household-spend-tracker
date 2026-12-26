import { expect, test, type Page } from "@playwright/test";
import { go } from "./helpers";

/**
 * The Dashboard, the report builder, Recurring payments and Ledger health
 * (#511, #72, #83), against the seeded household, at both widths.
 *
 * Every name a test saves carries its project, because the two widths share
 * one ledger and run one after the other.
 */

const heading = (page: Page, name: string) => page.getByRole("heading", { name, level: 1 });
const tile = (page: Page, name: string) => page.getByRole("region", { name, exact: true });

/** The titles of the Dashboard's tiles, in the order they stand in the page. */
const titles = (page: Page) => page.locator(".dash > .tile h2").allInnerTexts();

test.beforeEach(async ({ page }) => {
  await page.goto("/");
  await page.locator(".register-card").waitFor();
});

/** Nothing on the screen pushes the page sideways. */
async function fits(page: Page) {
  const wider = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
  expect(wider).toBeLessThanOrEqual(0);
}

test("the Dashboard draws its tiles, and a figure opens its rows and then Transactions", async ({ page }) => {
  await go(page, "Dashboard");
  await expect(tile(page, "Cash flow").locator("svg").first()).toBeVisible();
  await expect(tile(page, "Spending by category").getByText("Rent / Mortgage")).toBeVisible();
  // Two currencies, two figures: never one sum of both.
  const position = tile(page, "Net position").locator(".big-figure");
  await expect(position).toHaveCount(2);
  await expect(position.first()).toContainText("€");
  await expect(position.last()).toContainText("£");
  await fits(page);

  // The number on the tile is the number of rows behind it, there and in Transactions.
  // One per currency that has any; the first is as good as the next.
  const figure = tile(page, "Uncategorised").locator("button.figure-open").first();
  const count = Number((await figure.innerText()).match(/\d+/)![0]);
  expect(count).toBeGreaterThan(0);
  await figure.click();
  const dialog = page.getByRole("dialog");
  await expect(dialog.locator("tbody tr")).toHaveCount(count);
  await dialog.getByRole("button", { name: "Open in Transactions" }).click();
  await expect(page.getByRole("heading", { name: "Transactions", exact: true })).toBeVisible();
  await expect(page.locator(".register-card tbody tr[data-row], .register-card tbody tr").first()).toBeVisible();
});

test("the tiles are arranged with buttons, saved, and put back", async ({ page }) => {
  await go(page, "Dashboard");
  await expect(tile(page, "Cash flow")).toBeVisible();
  const before = await titles(page);
  await page.getByRole("button", { name: "Arrange tiles" }).click();
  await page.getByRole("button", { name: `Move ${before[1]} up` }).click();
  await page.getByRole("button", { name: `Remove ${before[2]}` }).click();
  await page.getByLabel("Add a tile").selectOption({ label: "Spending by payee" });
  await fits(page);
  await page.getByRole("button", { name: "Save", exact: true }).click();
  await expect(page.getByText("The dashboard is saved.")).toBeVisible();

  const wanted = [before[1], before[0], ...before.slice(3), "Spending by payee"];
  expect(await titles(page)).toEqual(wanted);
  // Kept by the server, not by the page.
  await page.reload();
  await page.locator(".register-card").waitFor();
  await go(page, "Dashboard");
  await expect(tile(page, "Spending by payee")).toBeVisible();
  expect(await titles(page)).toEqual(wanted);

  await page.getByRole("button", { name: "Arrange tiles" }).click();
  await page.getByRole("button", { name: "Reset to default" }).click();
  await expect(tile(page, "Spending by payee")).toHaveCount(0);
  expect(await titles(page)).toEqual(before);
});

test("a report is built, saved, put on the Dashboard and deleted", async ({ page }, info) => {
  const name = `Bills by payee ${info.project.name}`;
  await go(page, "Dashboard");
  await page.getByRole("button", { name: "Report builder" }).click();
  await expect(heading(page, "Category mix over time")).toBeVisible();

  // On a phone the settings start folded above the answer.
  const settings = page.locator("details.build-settings");
  if (!(await settings.evaluate((el: HTMLDetailsElement) => el.open))) await settings.locator("summary").click();
  await page.getByLabel(/^For each/).selectOption({ label: "Payee" });
  await page.getByLabel(/^Shown as/).selectOption({ label: "Table" });
  await expect(page.getByText("Not saved")).toBeVisible();
  const answer = page.locator(".build-answer");
  await expect(answer.getByRole("rowheader", { name: "Landlord" })).toBeVisible();
  await fits(page);

  await page.getByRole("button", { name: "Save as…" }).click();
  await page.getByRole("dialog").getByLabel("Name").fill(name);
  await page.getByRole("button", { name: "Save report" }).click();
  await expect(heading(page, name)).toBeVisible();
  await expect(page.getByText("Not saved")).toHaveCount(0);

  await page.getByRole("button", { name: "Add to dashboard" }).click();
  await expect(page.getByText("Added at the end of the dashboard.")).toBeVisible();
  await go(page, "Dashboard");
  await expect(tile(page, name).getByRole("rowheader", { name: "Landlord" })).toBeVisible();

  // Deleted, it leaves the Dashboard too.
  await go(page, "All reports");
  await page.getByRole("button", { name: `Delete ${name}` }).click();
  await page.getByRole("button", { name: "Delete the report" }).click();
  await expect(page.getByRole("button", { name: `Delete ${name}` })).toHaveCount(0);
  await go(page, "Dashboard");
  await expect(tile(page, "Cash flow")).toBeVisible();
  await expect(tile(page, name)).toHaveCount(0);
});

test("Recurring payments lists the bills, what they come to, and what is expected", async ({ page }) => {
  await go(page, "Recurring payments");
  await expect(heading(page, "Recurring payments")).toBeVisible();
  const rent = page.getByRole("row", { name: /Landlord/ }).first();
  await expect(rent).toContainText("€850.00");
  await expect(rent).toContainText("Every month");
  await expect(rent).toContainText("€10,200.00");
  await expect(page.getByText("The dates and amounts are estimates, not scheduled payments.", { exact: false })).toBeVisible();
  await fits(page);

  await rent.getByRole("button").click();
  const dialog = page.getByRole("dialog");
  await expect(dialog.getByRole("heading", { name: "Landlord" })).toBeVisible();
  await expect(dialog.locator("tbody tr")).toHaveCount(3);
});

test("Ledger health names the months with nothing in them", async ({ page }) => {
  await go(page, "Ledger health");
  await expect(heading(page, "Ledger health")).toBeVisible();
  // The seed saves every other month, so the middle one of three is empty.
  const now = new Date();
  const missing = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() - 2, 1));
  const month = missing.toLocaleDateString("en-GB", { month: "short", timeZone: "UTC" });
  await expect(page.getByRole("row", { name: /UK Savings/ })).toContainText(`Missing: ${month.slice(0, 3)} ${missing.getUTCFullYear()}`);
  await fits(page);
});
