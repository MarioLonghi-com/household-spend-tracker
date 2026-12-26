import { defineConfig, devices } from "@playwright/test";

/**
 * End to end, against the built client and a real server.
 *
 * Two projects, because half of what this batch changed only exists at one
 * width: the nav is a drawer on a phone and a sidebar on a desktop, and a
 * suite that only ever looks at one of them would have passed throughout the
 * period when the phone layout was unusable.
 *
 * `webServer` seeds a throwaway instance on its own port -- see e2e/serve.sh.
 * The client must be built first, which is why the `e2e` script builds.
 */
/** 8850, unless E2E_PORT names another (`e2e/serve.sh` reads it too). */
const PORT = process.env.E2E_PORT ?? "8850";

/** The languages with drafts, each walked at both widths before review (#271). */
const DRAFTS = ["pt-BR", "es-ES", "sv-SE"];

/**
 * `E2E_PART` runs one half of the suite, for CI's two runners (tests.yml):
 * each seeds an instance of its own, and every project is in exactly one
 * half. Unset, as on a desk, everything runs on one instance, in the order
 * the projects' dependencies give.
 *
 *   english    the English specs at both widths, the pseudo-locale, review
 *              mode after them, and the wizard on its own instances
 *   languages  every screen in each draft language at both widths, and
 *              passkeys
 *
 * The per-language pass waits for the English specs only so that they never
 * see its accounts. On an instance the English specs do not run on, it
 * waits for the sign-in alone.
 */
const PARTS: Record<string, string[]> = {
  english: ["desktop", "mobile", "pseudo-locale", "review-desktop", "review-mobile", "wizard"],
  languages: [
    "l10n-setup",
    ...DRAFTS.flatMap((locale) => [`${locale}-desktop`, `${locale}-mobile`]),
    "passkey-setup",
    "passkeys-desktop",
    "passkeys-mobile",
  ],
};
const PART = process.env.E2E_PART;
if (PART && !PARTS[PART]) {
  throw new Error(`E2E_PART=${PART}: want one of ${Object.keys(PARTS).join(", ")}`);
}

const config = defineConfig({
  testDir: "./e2e",
  fullyParallel: false,
  workers: 1,
  reporter: process.env.CI ? "list" : [["list"]],
  timeout: 30_000,
  use: {
    baseURL: `http://127.0.0.1:${PORT}`,
    trace: "retain-on-failure",
    // Pinned, so what a spec reads -- "€1,234.56", a date, a sort order -- does
    // not depend on the machine that runs it. The en-XA pass in #53 is the one
    // place another locale is meant to show. UTC, because the server under test
    // decides "today" in its own zone, and a browser a day ahead of it would
    // have a date refused as in the future.
    locale: "en-US",
    timezoneId: "UTC",
  },
  // Both projects are Chromium, deliberately. `Desktop Chrome` wants a real
  // Chrome install and `iPhone 13` wants WebKit, so the pair needed three
  // browser downloads to test one layout question. What is under test here is
  // the layout at a width -- the drawer, the sheets, the wrapping header --
  // and that is decided by viewport, touch and user agent, all of which the
  // Pixel 5 descriptor emulates on the engine already present.
  projects: [
    // Runs first and signs in once; see e2e/auth.setup.ts for why it has to.
    { name: "setup", testMatch: /auth\.setup\.ts/ },
    {
      name: "desktop",
      testIgnore: /(passkeys|pseudo-locale|review|locales|wizard)\.spec\.ts/,
      use: {
        browserName: "chromium",
        viewport: { width: 1280, height: 800 },
        storageState: "./e2e/.auth/state.json",
      },
      dependencies: ["setup"],
    },
    {
      name: "mobile",
      testIgnore: /(passkeys|pseudo-locale|review|locales|wizard)\.spec\.ts/,
      use: { ...devices["Pixel 5"], storageState: "./e2e/.auth/state.json" },
      dependencies: ["setup"],
    },
    // The en-XA pseudo-locale (#53): one pass, at the phone's width, where a
    // longer word is likeliest to break the layout. Every other project stays
    // pinned to English.
    {
      name: "pseudo-locale",
      testMatch: /pseudo-locale\.spec\.ts/,
      use: { ...devices["Pixel 5"], storageState: "./e2e/.auth/state.json" },
      dependencies: ["setup"],
    },
    // The drafts (#271): accounts with amounts worth formatting, made once
    // every English spec has run so none of them meets accounts it did not
    // expect; then every screen in each language, at both widths, with the
    // browser's own locale set to that language. Only a QA build can show a
    // draft at all (src/lib/i18n.ts), and `npm run e2e` is one.
    {
      name: "l10n-setup",
      testMatch: /l10n\.setup\.ts/,
      use: { storageState: "./e2e/.auth/state.json" },
      dependencies: PART === "languages" ? ["setup"] : ["desktop", "mobile", "pseudo-locale"],
    },
    ...DRAFTS.flatMap((locale) => [
      {
        name: `${locale}-desktop`,
        testMatch: /locales\.spec\.ts/,
        metadata: { locale },
        use: {
          browserName: "chromium" as const,
          viewport: { width: 1280, height: 800 },
          storageState: "./e2e/.auth/state.json",
          locale,
        },
        dependencies: ["l10n-setup"],
      },
      {
        name: `${locale}-mobile`,
        testMatch: /locales\.spec\.ts/,
        metadata: { locale },
        use: { ...devices["Pixel 5"], storageState: "./e2e/.auth/state.json", locale },
        dependencies: ["l10n-setup"],
      },
    ]),
    // Review mode (#272), at both widths, once the English specs have run:
    // it leaves a suggested wording behind, which History would show them.
    {
      name: "review-desktop",
      testMatch: /review\.spec\.ts/,
      use: {
        browserName: "chromium",
        viewport: { width: 1280, height: 800 },
        storageState: "./e2e/.auth/state.json",
      },
      dependencies: ["desktop", "mobile", "pseudo-locale"],
    },
    {
      name: "review-mobile",
      testMatch: /review\.spec\.ts/,
      use: { ...devices["Pixel 5"], storageState: "./e2e/.auth/state.json" },
      dependencies: ["review-desktop"],
    },
    // Passkeys (#121): registered once, after the sign-in above has spent its
    // code window, then signed in with at both widths -- signed out, so these
    // projects carry no stored session. Their own projects, so a passkey
    // failure never skips the rest of the suite.
    { name: "passkey-setup", testMatch: /passkey\.setup\.ts/, dependencies: ["setup"] },
    // The first-run wizard (#458): its own instances, never set up, one per
    // test on the next port up (e2e/wizard.spec.ts), so it needs nothing
    // from the shared one and leaves it alone.
    { name: "wizard", testMatch: /wizard\.spec\.ts/, timeout: 90_000 },
    {
      name: "passkeys-desktop",
      testMatch: /passkeys\.spec\.ts/,
      use: { browserName: "chromium", viewport: { width: 1280, height: 800 } },
      dependencies: ["passkey-setup"],
    },
    {
      name: "passkeys-mobile",
      testMatch: /passkeys\.spec\.ts/,
      use: { ...devices["Pixel 5"] },
      dependencies: ["passkey-setup"],
    },
  ],
  // `E2E_WIZARD_ONLY=1 npx playwright test --project=wizard` runs the wizard's
  // own instances without seeding the shared one.
  webServer: process.env.E2E_WIZARD_ONLY ? undefined : {
    command: "./e2e/serve.sh",
    url: `http://127.0.0.1:${PORT}/api/health`,
    reuseExistingServer: false,
    timeout: 120_000,
    stdout: "pipe",
    stderr: "pipe",
  },
});

// Every project is in exactly one half, or a new one would run in neither
// of CI's jobs and nobody would be told.
const dealt = Object.values(PARTS).flat();
for (const project of config.projects ?? []) {
  const times = dealt.filter((name) => name === project.name).length;
  if (project.name !== "setup" && times !== 1) {
    throw new Error(`playwright.config.ts: the project "${project.name}" is in ${times} of E2E_PART's halves; want exactly one`);
  }
}
if (PART) {
  config.projects = (config.projects ?? []).filter(
    (project) => project.name === "setup" || PARTS[PART].includes(project.name!),
  );
}

export default config;
