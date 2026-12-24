import type { MenuItemConstructorOptions } from "electron";
import { describe, expect, it, vi } from "vitest";

// Electron's binary is not there under vitest; the template is what is checked.
vi.mock("electron", () => ({ Menu: { buildFromTemplate: (template: unknown) => template } }));

import { PRIVACY_POLICY } from "../src/licences";
import { build, IDS } from "../src/menu";

function actions() {
  return {
    backUpNow: vi.fn(),
    restore: vi.fn(),
    chooseFolder: vi.fn(),
    showBackups: vi.fn(),
    showLedger: vi.fn(),
    about: vi.fn(),
    licences: vi.fn(),
    privacy: vi.fn(),
  };
}

/** The top-level menus, and the ones holding the item with this id. */
function menusWith(platform: NodeJS.Platform, id: string, given = actions()) {
  const menus = build(given, platform) as unknown as MenuItemConstructorOptions[];
  const holding = menus.flatMap((menu, at) =>
    (menu.submenu as MenuItemConstructorOptions[]).filter((item) => item.id === id).map((item) => ({ at, last: menus.length - 1, item })),
  );
  return { holding, given };
}

describe("the privacy policy in the menu bar (#63)", () => {
  it("is in the app menu on a Mac and in Help on Windows, once each", () => {
    const mac = menusWith("darwin", IDS.privacy).holding;
    expect(mac.map((found) => found.at)).toEqual([0]);
    const windows = menusWith("win32", IDS.privacy).holding;
    expect(windows.map((found) => found.at)).toEqual([windows[0].last]);
  });

  it("opens the policy and not the licences beside it", () => {
    for (const platform of ["darwin", "win32"] as const) {
      const { holding, given } = menusWith(platform, IDS.privacy);
      (holding[0].item.click as () => void)();
      expect(given.privacy).toHaveBeenCalledTimes(1);
      expect(given.licences).not.toHaveBeenCalled();
    }
  });

  it("is the address both store records hold", () => {
    expect(PRIVACY_POLICY).toBe("https://mariolonghi.com/spend-tracker/spend-tracker-policy.htm");
  });
});
