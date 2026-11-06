import { verifySettingsExamplesHelp } from "../support/helpers/settings-example-help";
import {
  capturePreviousAgentsExample,
  captureExplorerExample,
  captureStickyExample,
  captureSidebarControlsExample,
  captureWorkspacePositionsExample,
} from "../support/helpers/settings-example-scenes";
import {
  openMobileAgentSidebar,
  closeSidebarDisplayPreferences,
  closeMobileAgentSidebar,
  expectMobileAgentSidebarVisible,
  seedLegacyCompactTabSwitcher,
} from "../support/helpers/sidebar";
import { mkdirSync } from "node:fs";
import { resolve } from "node:path";
import { createMockIdleAgent, openWorkspaceWithAgents } from "../support/helpers/archive-tab";
import { seedWorkspace } from "../support/helpers/seed-client";
import { test, expect } from "../support/fixtures";
import { DEFAULT_PASEO_PLUS_PLUS_PREFERENCES } from "@/paseo-plus-plus/preferences";
import {
  buildHostWorkspaceRoute,
  buildOpenProjectRoute,
  buildSettingsHostSectionRoute,
  buildSettingsRoute,
  buildSettingsSectionRoute,
} from "@/utils/host-routes";
import { gotoAppShell, openSettings } from "../support/helpers/app";
import { getE2EDaemonPort } from "../support/helpers/daemon-port";
import {
  closeCompactSettings,
  scrollSettingsSidebarToEnd,
  revealSettingsSidebarSection,
  expectSettingsSidebarScrollSettled,
  scrollSettingsSidebarUp,
  changeSettingsInterfaceFontSize,
  selectSettingsHostSectionsRapidly,
  expectSettingsSidebarScrollOffset,
  scrollSettingsDetailDown,
  expectSettingsDetailScrollOffset,
  openSettingsSection,
  expectSettingsHeader,
  openAddHostFlow,
  selectHostConnectionType,
  toggleHostAdvanced,
  openCompactSettings,
  expectCompactSettingsList,
  expectSettingsSidebarVisible,
  expectSettingsSidebarHidden,
  expectSettingsSidebarSections,
  goBackInSettings,
  expectSettingsBackButton,
  clickSettingsBackToWorkspace,
  verifyLegacyHostSettingsRedirect,
  openCompactSettingsHost,
  expectAddHostMethodOptions,
  fillDirectHostUri,
  expectDirectHostFormValues,
  expectDirectHostSslEnabled,
  expectDirectHostSslDisabled,
  fillDirectHostAddress,
  toggleDirectHostSsl,
  expectDirectHostUriValue,
  expectDirectHostUriHidden,
  expectDiagnosticsContent,
  expectAboutContent,
  expectGeneralContent,
  expectAppearanceContent,
  seedSavedSettingsHosts,
  selectSettingsHost,
  expectSettingsHostPickerLabel,
  openSettingsHostSection,
  removeCurrentHostFromSettings,
} from "../support/helpers/settings";
import { getServerId } from "../support/helpers/server-id";
import { expectAppRoute } from "../support/helpers/route-assertions";
import { clickNewChat, gotoWorkspace } from "../support/helpers/launcher";
import { openAgentRoute, seedMockAgentWorkspace } from "../support/helpers/mock-agent";

/** Fail only this fixture’s settings writes; restore before retrying the same control. */
async function failSettingsWrites(page: import("@playwright/test").Page) {
  await page.evaluate(() => {
    const original = Storage.prototype.setItem;
    Storage.prototype.setItem = function (key, value) {
      if (key === "@paseo:app-settings") throw new Error("Owned fixture storage failure");
      original.call(this, key, value);
    };
    window.addEventListener(
      "fork-restore-storage",
      () => {
        Storage.prototype.setItem = original;
      },
      { once: true },
    );
  });
}

async function openWorkspace(
  page: import("@playwright/test").Page,
  workspace: { workspaceId: string },
) {
  await page.goto(buildHostWorkspaceRoute(getServerId(), workspace.workspaceId));
  await expect(page.getByTestId("menu-button")).toBeVisible();
}

/** Inspect the rendered swatches without changing the selected preference. */
function readOptionBackgrounds(buttons: Element[]): string[] {
  return buttons.map((button) => getComputedStyle(button).backgroundColor);
}

test.describe("Settings sidebar navigation", () => {
  test("accent choices are previewed only in Paseo++ settings", async ({ page }) => {
    await gotoAppShell(page);
    await openSettings(page);
    await openSettingsSection(page, "appearance");
    await expect(page.getByTestId("accent-color-settings")).toHaveCount(0);
    await openSettingsSection(page, "paseo-plus-plus");
    const accents = page.getByTestId("accent-color-settings");
    const original = await accents
      .getByRole("radio", { checked: true })
      .getAttribute("data-testid");
    if (!original) throw new Error("Expected original accent choice");
    const colors = accents.getByRole("radio");
    await expect(colors).toHaveCount(7);
    await expect(accents.getByRole("radio", { name: "Blue", exact: true })).toBeEnabled();
    const fills = await colors.evaluateAll(readOptionBackgrounds);
    expect(new Set(fills).size).toBe(7);
    const evidenceDir = resolve("../../docs/qa-evidence/paseo-plus-plus-settings");
    mkdirSync(evidenceDir, { recursive: true });
    for (const width of [1440, 390]) {
      await page.setViewportSize({ width, height: 900 });
      await accents.scrollIntoViewIfNeeded();
      await expect(colors).toHaveCount(7);
      await accents.screenshot({ path: resolve(evidenceDir, `accent-options-${width}.png`) });
    }
    await accents.getByRole("radio", { name: "Blue", exact: true }).click();
    await expect(accents.getByRole("radio", { name: "Blue", exact: true })).toBeChecked();
    await page.reload();
    await expect(accents.getByRole("radio", { name: "Blue", exact: true })).toBeChecked();
    await accents.getByTestId(original).click();
    await expect(accents.getByTestId(original)).toBeChecked();
  });

  test("clicking a sidebar section updates the URL and renders the section", async ({ page }) => {
    await gotoAppShell(page);
    await openSettings(page);

    await openSettingsSection(page, "diagnostics");
    await expectSettingsHeader(page, "Diagnostics");
    await expectDiagnosticsContent(page);

    await openSettingsSection(page, "about");
    await expectSettingsHeader(page, "About");
    await expectAboutContent(page);

    await openSettingsSection(page, "general");
    await expectSettingsHeader(page, "General");
    await expectGeneralContent(page);

    await openSettingsSection(page, "appearance");
    await expectSettingsHeader(page, "Appearance");
    await expectAppearanceContent(page);

    await clickSettingsBackToWorkspace(page);
    await expect(page).not.toHaveURL(/\/settings(\/|$)/);
  });

  test("host choice survives app sections and host screen replacements", async ({ page }) => {
    const primaryServerId = getServerId();
    const secondaryServerId = "srv_e2e_settings_secondary";
    const endpoint = `127.0.0.1:${getE2EDaemonPort()}`;
    await seedSavedSettingsHosts(page, [
      { serverId: primaryServerId, label: "First horse", endpoint },
      { serverId: secondaryServerId, label: "Stable horse", endpoint },
    ]);
    await gotoAppShell(page);
    await openSettings(page);
    await selectSettingsHost(page, secondaryServerId);
    await openSettingsHostSection(page, secondaryServerId, "connections");
    await openSettingsSection(page, "appearance");
    await expectSettingsHostPickerLabel(page, "Stable horse");
    await openSettingsSection(page, "general");
    await expectSettingsHostPickerLabel(page, "Stable horse");
    await openSettingsHostSection(page, secondaryServerId, "connections");
    await selectSettingsHost(page, primaryServerId);
    await openSettingsSection(page, "about");
    await expectSettingsHostPickerLabel(page, "First horse");
  });

  test("/h/[serverId]/settings redirects to the host connections section", async ({ page }) => {
    await gotoAppShell(page);
    await verifyLegacyHostSettingsRedirect(page);
  });

  test("direct connection advanced URI round-trips SSL and password into the form", async ({
    page,
  }) => {
    await gotoAppShell(page);
    await openSettings(page);
    await openAddHostFlow(page);
    await expectAddHostMethodOptions(page);
    await selectHostConnectionType(page, "direct");

    await fillDirectHostAddress(page, "example.paseo.test", "7443");
    await expectDirectHostSslDisabled(page);
    await toggleDirectHostSsl(page);
    await expectDirectHostSslEnabled(page);
    await toggleHostAdvanced(page);
    await expectDirectHostUriValue(page, "tcp://example.paseo.test:7443?ssl=true");
    await toggleHostAdvanced(page);
    await toggleDirectHostSsl(page);
    await expectDirectHostSslDisabled(page);

    await toggleHostAdvanced(page);
    await fillDirectHostUri(page, "tcp://example.paseo.test:7443?ssl=true&password=shared-secret");
    await toggleHostAdvanced(page);

    await expectDirectHostFormValues(page, {
      host: "example.paseo.test",
      port: "7443",
      password: "shared-secret",
    });
    await expectDirectHostSslEnabled(page);
    await expectDirectHostUriHidden(page);

    await toggleHostAdvanced(page);
    await expectDirectHostUriValue(
      page,
      "tcp://example.paseo.test:7443?ssl=true&password=shared-secret",
    );
    await toggleHostAdvanced(page);
    await expectDirectHostUriHidden(page);
  });

  test("Escape lets settings dropdowns and modals close before leaving settings", async ({
    page,
  }) => {
    await gotoAppShell(page);
    await openSettings(page);

    await test.step("a dropdown owns Escape", async () => {
      await openSettingsSection(page, "appearance");
      await page.getByLabel(/Highlight theme:/).click();
      await expect(page.getByRole("menuitem", { name: "GitHub", exact: true })).toBeVisible();

      await page.keyboard.press("Escape");

      await expect(page.getByRole("menuitem", { name: "GitHub", exact: true })).toHaveCount(0);
      await expect(page).toHaveURL(/\/settings(\/|$)/);
    });

    await test.step("a modal owns Escape", async () => {
      await openAddHostFlow(page);
      await expect(page.getByText("Add connection", { exact: true })).toBeVisible();

      await page.keyboard.press("Escape");

      await expect(page.getByText("Add connection", { exact: true })).toHaveCount(0);
      await expect(page).toHaveURL(/\/settings(\/|$)/);
    });

    await page.keyboard.press("Escape");
    await expect(page).not.toHaveURL(/\/settings(\/|$)/);
  });
});

test.describe("Settings — compact master-detail", () => {
  test.use({ viewport: { width: 390, height: 844 } });

  test("the compact tab switcher reopens after Settings hides its workspace", async ({ page }) => {
    await seedLegacyCompactTabSwitcher(page);
    const workspace = await seedMockAgentWorkspace({
      repoPrefix: "settings-tab-switcher-",
      title: "Compact tab switcher",
    });
    try {
      await openAgentRoute(page, {
        workspaceId: workspace.workspaceId,
        agentId: workspace.agentId,
      });

      const switcher = page.getByTestId("workspace-tab-switcher-trigger").filter({ visible: true });
      const newAgent = page.getByTestId("workspace-tab-switcher-new-agent");
      await switcher.click();
      await expect(newAgent).toBeInViewport();

      // Navigate without dismissing the sheet through its backdrop first.
      await page
        .getByTestId("menu-button")
        .filter({ visible: true })
        .first()
        .dispatchEvent("click");
      await page.getByTestId("sidebar-settings").first().dispatchEvent("click");
      await expectAppRoute(page, buildSettingsSectionRoute("paseo-plus-plus"));
      await expect(newAgent).toHaveCount(0);

      await goBackInSettings(page);
      await expectAppRoute(page, buildSettingsRoute());
      await closeCompactSettings(page);
      await expect(switcher).toBeVisible();
      await expect(newAgent).toHaveCount(0);
      await switcher.click();
      await expect(newAgent).toBeInViewport();
    } finally {
      await workspace.cleanup();
    }
  });

  test("opens compact app and host details and returns through the settings list", async ({
    page,
  }) => {
    await gotoAppShell(page);
    await openCompactSettings(page, buildOpenProjectRoute());

    await expectSettingsSidebarSections(page, ["general", "diagnostics", "about"]);
    await expectCompactSettingsList(page);

    await test.step("open app details and return to the list", async () => {
      await openSettingsSection(page, "diagnostics");
      await expectAppRoute(page, buildSettingsSectionRoute("diagnostics"));
      await expectDiagnosticsContent(page);
      await expectSettingsSidebarHidden(page);
      await expectSettingsBackButton(page);
      await goBackInSettings(page);
      await expectCompactSettingsList(page);
    });

    await test.step("open host details and return through the list", async () => {
      await openCompactSettingsHost(page);
      await expectSettingsBackButton(page);
      await expectSettingsSidebarHidden(page);
      await goBackInSettings(page);
      await expectAppRoute(page, buildSettingsRoute());
      await expectSettingsSidebarVisible(page);
      await expectSettingsBackButton(page);
      await goBackInSettings(page);
      await expect(page).not.toHaveURL(/\/settings(\/|$)/);
    });
  });

  test("host picker settings opens Overview and backs through the settings list", async ({
    page,
    withWorkspace,
  }) => {
    const workspace = await withWorkspace({ prefix: "host-picker-settings-back-" });
    const workspaceRoute = buildHostWorkspaceRoute(getServerId(), workspace.workspaceId);

    await openWorkspace(page, workspace);
    await openMobileAgentSidebar(page);
    await page.getByTestId("sidebar-hosts-trigger").click();
    await page
      .getByTestId(`sidebar-host-row-${getServerId()}`)
      // Host selection and settings are sibling controls in the host row.
      .locator("../..")
      .getByRole("button", { name: "Open localhost settings", exact: true })
      .click();

    await expectAppRoute(page, buildSettingsHostSectionRoute(getServerId(), "host"));
    await expect(page.getByText("Overview", { exact: true })).toBeVisible();

    await goBackInSettings(page);
    await expectCompactSettingsList(page);

    await goBackInSettings(page);
    await expectAppRoute(page, workspaceRoute);
  });

  test("switching the host picker on the settings list scopes host rows without navigating", async ({
    page,
  }) => {
    const primaryServerId = getServerId();
    const secondaryServerId = "srv_e2e_settings_secondary";
    const secondaryHostLabel = "Stable horse";
    const endpoint = `127.0.0.1:${getE2EDaemonPort()}`;

    await seedSavedSettingsHosts(page, [
      { serverId: primaryServerId, label: "First horse", endpoint },
      { serverId: secondaryServerId, label: secondaryHostLabel, endpoint },
    ]);
    await gotoAppShell(page);
    await openCompactSettings(page, buildOpenProjectRoute());

    await selectSettingsHost(page, secondaryServerId);

    await expectAppRoute(page, buildSettingsRoute());
    await expectSettingsSidebarVisible(page);
    await expectSettingsHostPickerLabel(page, secondaryHostLabel);

    await openSettingsHostSection(page, secondaryServerId, "connections");
    await goBackInSettings(page);
    await expectSettingsHostPickerLabel(page, secondaryHostLabel);

    await openSettingsSection(page, "appearance");
    await goBackInSettings(page);
    await expectSettingsHostPickerLabel(page, secondaryHostLabel);
    await openSettingsHostSection(page, secondaryServerId, "connections");
    await goBackInSettings(page);
    await expectSettingsHostPickerLabel(page, secondaryHostLabel);
  });

  test("removing the last active host returns to welcome after settings closes", async ({
    page,
    withWorkspace,
  }) => {
    const workspace = await withWorkspace({ prefix: "remove-host-compact-" });

    await openWorkspace(page, workspace);
    await openCompactSettings(page, buildHostWorkspaceRoute(getServerId(), workspace.workspaceId));
    await openSettingsHostSection(page, getServerId(), "host");
    await removeCurrentHostFromSettings(page);
    await closeCompactSettings(page);

    await expect(page).toHaveURL(/\/welcome$/);
    await expect(page.getByTestId("welcome-direct-connection")).toBeVisible();
  });
});

for (const width of [1440, 390]) {
  test(`Paseo++ inventory and reversible opt-outs at ${width}px`, async ({ page }) => {
    test.setTimeout(150_000);
    // The existing tab-seeding helper owns the desktop tab bar; resize after setup.
    await page.setViewportSize({ width: 1440, height: 900 });
    const workspace = await seedWorkspace({ repoPrefix: "fork-settings-" });
    const first = await createMockIdleAgent(workspace.client, {
      cwd: workspace.repoPath,
      workspaceId: workspace.workspaceId,
      title: "Settings proof first",
    });
    const second = await createMockIdleAgent(workspace.client, {
      cwd: workspace.repoPath,
      workspaceId: workspace.workspaceId,
      title: "Settings proof second",
    });
    try {
      await openWorkspaceWithAgents(page, [first, second]);
      await page.goto(buildSettingsRoute());
      await openSettingsSection(page, "paseo-plus-plus");
      const section = page.getByTestId("paseo-plus-plus-settings");
      const previous = section.getByRole("switch", { name: "Previous agents", exact: true });
      const sticky = section.getByRole("switch", {
        name: "Keep user prompts in view",
        exact: true,
      });
      const switches = section.getByTestId("paseo-plus-plus-features").getByRole("switch");
      const features = Object.entries(DEFAULT_PASEO_PLUS_PLUS_PREFERENCES).filter(
        ([feature]) =>
          feature !== "androidAutomaticUpdateChecks" && feature !== "explorerIconOnlyTabs",
      );
      const featureSwitch = (feature: string) =>
        section.getByTestId(`paseo-plus-plus-${feature}`).getByRole("switch");
      await expect(switches).toHaveCount(features.length);
      await expect(section.getByTestId("paseo-plus-plus-androidAutomaticUpdateChecks")).toHaveCount(
        0,
      );
      await expect(section.getByTestId("paseo-plus-plus-sidebarProjectSelector")).toHaveCount(0);
      for (const [feature, defaultEnabled] of features) {
        expect(defaultEnabled, `${feature} must default on`).toBe(true);
        await expect(featureSwitch(feature)).toBeChecked();
      }
      const evidenceDir = resolve("../../docs/qa-evidence/paseo-plus-plus-settings");
      mkdirSync(evidenceDir, { recursive: true });
      // A fresh desktop checkpoint before changing width proves defaults independently of opt-outs.
      await page.screenshot({ path: resolve(evidenceDir, "settings-1440-fresh-all-on.png") });
      await page.setViewportSize({ width, height: 900 });
      await expect(section).toBeVisible();
      for (const [feature] of features) await expect(featureSwitch(feature)).toBeChecked();
      await page.screenshot({ path: resolve(evidenceDir, `settings-${width}-fresh-all-on.png`) });
      // Audit every canonical web feature, including additions from other feature branches.
      for (const [feature] of features) {
        await featureSwitch(feature).click();
        await expect(featureSwitch(feature)).not.toBeChecked();
      }
      await page.reload();
      await expect(switches).toHaveCount(features.length);
      for (const [feature] of features) await expect(featureSwitch(feature)).not.toBeChecked();
      const savedOff = await page.evaluate(() =>
        JSON.parse(localStorage.getItem("@paseo:app-settings") ?? "null"),
      );
      expect(savedOff.paseoPlusPlus).toMatchObject(
        Object.fromEntries(features.map(([feature]) => [feature, false])),
      );
      for (const [feature] of features) {
        await featureSwitch(feature).click();
        await expect(featureSwitch(feature)).toBeChecked();
      }
      await page.reload();
      await expect(switches).toHaveCount(features.length);
      for (const [feature] of features) await expect(featureSwitch(feature)).toBeChecked();
      const savedOn = await page.evaluate(() =>
        JSON.parse(localStorage.getItem("@paseo:app-settings") ?? "null"),
      );
      expect(savedOn.paseoPlusPlus).toMatchObject(
        Object.fromEntries(features.map(([feature]) => [feature, true])),
      );
      // The existing targeted consumer and save-failure proofs retain their original choices.
      await previous.click();
      await sticky.click();
      await expect(previous).not.toBeChecked();
      await expect(sticky).not.toBeChecked();
      await page.reload();
      await expect(previous).not.toBeChecked();
      await expect(sticky).not.toBeChecked();
      await expect(section.getByText("Android SSH hosts", { exact: true })).toHaveCount(1);
      await expect(section.getByText("Branch and worktree choices", { exact: true })).toHaveCount(
        1,
      );
      await expect(
        section.getByRole("switch", { name: /SSH|worktree choices|Background browser/ }),
      ).toHaveCount(0);
      await page.screenshot({ path: resolve(evidenceDir, `settings-${width}-saved-off.png`) });
      await section
        .getByText("Independent fork installations", { exact: true })
        .scrollIntoViewIfNeeded();
      await page.screenshot({ path: resolve(evidenceDir, `settings-${width}-bottom.png`) });
      const autoOpen = section.getByRole("switch", {
        name: "Open sidebar for new workspaces",
        exact: true,
      });
      await expect(autoOpen).not.toBeChecked();
      const savedBeforeExplorer = await page.evaluate(() =>
        localStorage.getItem("@paseo:app-settings"),
      );
      await failSettingsWrites(page);
      await autoOpen.click();
      await expect(section.getByRole("alert")).toHaveText("Unable to save. Try again.");
      await expect(autoOpen).not.toBeChecked();
      expect(await page.evaluate(() => localStorage.getItem("@paseo:app-settings"))).toBe(
        savedBeforeExplorer,
      );
      await page.screenshot({
        path: resolve(evidenceDir, `settings-${width}-explorer-save-failed.png`),
      });
      await page.evaluate(() => window.dispatchEvent(new Event("fork-restore-storage")));
      await autoOpen.click();
      await expect(autoOpen).toBeChecked();
      await expect(section.getByRole("alert")).toHaveCount(0);
      await page.reload();
      await expect(autoOpen).toBeChecked();
      const diffScope = section.getByRole("button", {
        name: "Clicking a file in Changes: All changed files",
        exact: true,
      });
      const savedBeforeSelect = await page.evaluate(() =>
        localStorage.getItem("@paseo:app-settings"),
      );
      await failSettingsWrites(page);
      await diffScope.click();
      await page.getByRole("menuitem", { name: "Selected file only", exact: true }).click();
      await expect(section.getByRole("alert")).toHaveText("Unable to save. Try again.");
      await expect(diffScope).toBeVisible();
      expect(await page.evaluate(() => localStorage.getItem("@paseo:app-settings"))).toBe(
        savedBeforeSelect,
      );
      await page.evaluate(() => window.dispatchEvent(new Event("fork-restore-storage")));
      await diffScope.click();
      await page.getByRole("menuitem", { name: "Selected file only", exact: true }).click();
      await expect(section.getByRole("alert")).toHaveCount(0);
      await page.reload();
      await expect(
        section.getByRole("button", {
          name: "Clicking a file in Changes: Selected file only",
          exact: true,
        }),
      ).toBeVisible();
      await expect(section.getByTestId("paseo-plus-plus-link-updates")).toHaveCount(0);
      await expect(section.getByTestId("paseo-plus-plus-updates-info")).toHaveCount(0);
      await expect(section.getByText("Preview updates", { exact: true })).toHaveCount(0);
      await expect(section.getByText("Workspace sidebar controls", { exact: true })).toBeVisible();
      await expect(section).toContainText("Each mode keeps its own preferences.");
      await expect(section).toContainText("Workspace limits sets count and age independently");
      await expect(section).toContainText("Empty projects offers Show, Group or Hide");
      await page.goto(buildSettingsSectionRoute("sidebar"));
      await expect(page.getByTestId("sidebar-nav-section-header")).toBeVisible();
      await expect(
        page.getByRole("switch", { name: "Open sidebar for new workspaces", exact: true }),
      ).toHaveCount(0);
      await expect(page.getByText("Default comparison", { exact: true })).toHaveCount(0);
      await page.goto(buildSettingsSectionRoute("paseo-plus-plus"));
      await expect(autoOpen).toBeChecked();
      await page.goto(buildHostWorkspaceRoute(getServerId(), workspace.workspaceId));
      const triggerId =
        width === 390 ? "workspace-header-menu-trigger" : "workspace-new-tab-button";
      const trigger = page.getByTestId(triggerId).filter({ visible: true }).first();
      await trigger.click();
      await expect(page.getByTestId("workspace-new-tab-menu-reopen-closed-agent")).toHaveCount(0);
      await page.keyboard.press("Escape");
      await page.goto(buildSettingsSectionRoute("paseo-plus-plus"));
      await expect(previous).not.toBeChecked();
      await failSettingsWrites(page);
      await previous.click();
      await expect(section.getByRole("alert")).toHaveText("Unable to save. Try again.");
      await expect(previous).not.toBeChecked();
      await page.evaluate(() => window.dispatchEvent(new Event("fork-restore-storage")));
      await previous.click();
      await expect(previous).toBeChecked();
      await expect(section.getByRole("alert")).toHaveCount(0);
      await expect(sticky).not.toBeChecked();
      await page.goto(buildHostWorkspaceRoute(getServerId(), workspace.workspaceId));
      await trigger.click();
      await expect(page.getByTestId("workspace-new-tab-menu-reopen-closed-agent")).toBeVisible();
      await page.screenshot({ path: resolve(evidenceDir, `settings-${width}-reenabled.png`) });
      await page.keyboard.press("Escape");
      await page.goto(buildSettingsSectionRoute("paseo-plus-plus"));
      await expect(
        section.getByRole("switch", { name: "Selected project in heading", exact: true }),
      ).toHaveCount(0);
      await page.goto(buildHostWorkspaceRoute(getServerId(), workspace.workspaceId));
      if (width === 390) {
        await openMobileAgentSidebar(page);
        await expectMobileAgentSidebarVisible(page);
      }
      const projectSelector = page.getByTestId("sidebar-project-selector");
      await expect(projectSelector).toHaveText("All Workspaces");
      await projectSelector.click();
      await expect(page.getByTestId("sidebar-project-selector-all")).toBeVisible();
      await closeSidebarDisplayPreferences(page);
      await expect(projectSelector).toHaveText("All Workspaces");
      await page.screenshot({
        path: resolve(evidenceDir, `settings-${width}-selector-always-available.png`),
      });
      if (width === 390) await closeMobileAgentSidebar(page);
      // Fail a genuine cold settings read, then recover through the page's shared Retry.
      await page.addInitScript(() => {
        if (sessionStorage.getItem("fork-settings-fail-read") !== "yes") return;
        const original = Storage.prototype.getItem;
        Storage.prototype.getItem = function (key) {
          if (key === "@paseo:app-settings") {
            const attempts = Number(
              original.call(sessionStorage, "fork-settings-read-attempts") ?? 0,
            );
            sessionStorage.setItem("fork-settings-read-attempts", String(attempts + 1));
            throw new Error("Owned fixture settings read failure");
          }
          return original.call(this, key);
        };
        window.addEventListener(
          "fork-restore-read",
          () => {
            Storage.prototype.getItem = original;
            sessionStorage.removeItem("fork-settings-fail-read");
          },
          { once: true },
        );
      });
      await page.evaluate(() => sessionStorage.setItem("fork-settings-fail-read", "yes"));
      await page.goto(buildSettingsSectionRoute("paseo-plus-plus"));
      await expect(
        section
          .getByRole("alert")
          .filter({ has: page.getByRole("button", { name: "Retry", exact: true }) }),
      ).toContainText("Unable to load saved preferences", {
        timeout: 30_000,
      });
      await expect(switches).toHaveCount(features.length);
      for (const [feature] of features) await expect(featureSwitch(feature)).toBeDisabled();
      await expect(autoOpen).toBeDisabled();
      await expect(
        section.getByRole("switch", { name: "Automatically switch comparison", exact: true }),
      ).toBeDisabled();
      await expect(
        section.getByRole("button", { name: /^Clicking a file in Changes:/ }),
      ).toBeDisabled();
      await expect(section.getByRole("button", { name: /^Default comparison:/ })).toBeDisabled();
      const failedReadAttempts = await page.evaluate(() =>
        Number(sessionStorage.getItem("fork-settings-read-attempts")),
      );
      expect(failedReadAttempts).toBeGreaterThan(0);
      // Cover the first automatic remount-retry interval; the error UI must remain available.
      const settledAttempts = await page.evaluate(async () => {
        await new Promise((finishWindow) => setTimeout(finishWindow, 1_200));
        return Number(sessionStorage.getItem("fork-settings-read-attempts"));
      });
      expect(settledAttempts).toBe(failedReadAttempts);
      await expect(
        section
          .getByRole("alert")
          .filter({ has: page.getByRole("button", { name: "Retry", exact: true }) }),
      ).toContainText("Unable to load saved preferences");
      await expect(autoOpen).toBeDisabled();
      await page.screenshot({ path: resolve(evidenceDir, `settings-${width}-read-failed.png`) });
      await page.evaluate(() => window.dispatchEvent(new Event("fork-restore-read")));
      await section.getByRole("button", { name: "Retry", exact: true }).click();
      await expect(section.getByRole("alert")).toHaveCount(0);
      await expect(autoOpen).toBeEnabled();
      await expect(autoOpen).toBeChecked();
      await expect(sticky).not.toBeChecked();
      await expect(previous).toBeChecked();
      await expect(
        section.getByRole("button", {
          name: "Clicking a file in Changes: Selected file only",
          exact: true,
        }),
      ).toBeEnabled();
    } finally {
      await workspace.cleanup();
    }
  });
}

// Capture cases stay separate so a failed locator never repeats already qualified scenes.
test.describe("Settings example captures", () => {
  const directory = process.env.PASEO_SETTINGS_EXAMPLE_CAPTURE_DIR;
  test.skip(!directory, "Only run under a coordinator-granted isolated capture slot.");

  test("capture only Previous agents example", async ({ page }) => {
    await page.setViewportSize({ width: 1440, height: 900 });
    await capturePreviousAgentsExample(page, directory!);
  });

  test("capture only Explorer and Changes examples", async ({ page }) => {
    await page.setViewportSize({ width: 1440, height: 900 });
    await captureExplorerExample(page, directory!);
  });

  test("capture only sticky prompt example", async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    await captureStickyExample(page, directory!);
  });
  test("capture only sidebar controls examples", async ({ page }) => {
    await page.setViewportSize({ width: 1440, height: 900 });
    await captureSidebarControlsExample(page, directory!);
  });

  test("capture only settled workspace positions example", async ({ page }) => {
    await page.setViewportSize({ width: 1440, height: 900 });
    await captureWorkspacePositionsExample(page, directory!);
  });
});

test.describe("Settings screenshot help", () => {
  test.use({ hasTouch: true });
  const directory = process.env.PASEO_SETTINGS_EXAMPLE_CAPTURE_DIR;
  test.skip(
    process.env.PASEO_SETTINGS_EXAMPLE_HELP_VERIFY !== "1" || !directory,
    "Needs a separate coordinator-granted image-help verification stage.",
  );
  for (const compact of [false, true]) {
    test(`real images and accessible disclosure at ${compact ? "390" : "1440"}`, async ({
      page,
    }) => {
      test.setTimeout(120_000);
      await verifySettingsExamplesHelp(page, compact, directory!);
    });
  }
});

async function measureDockedNavigation(page: import("@playwright/test").Page, width: number) {
  await page.setViewportSize({ width, height: 951 });
  const history = page.getByRole("button", { name: /^History/ }).filter({ visible: true });
  const settings = page
    .getByRole("button", { name: "Settings", exact: true })
    .filter({ visible: true });
  await expect(history).toBeVisible();
  await expect(settings).toBeVisible();
  return {
    width,
    history: await history.evaluate((el) => el.getBoundingClientRect().height),
    settings: await settings.evaluate((el) => el.getBoundingClientRect().height),
  };
}

async function measureSettingsSplit(page: import("@playwright/test").Page, width: number) {
  await page.setViewportSize({ width, height: 951 });
  const sidebar = page.getByTestId("settings-sidebar");
  const detail = page.getByTestId("settings-detail-pane");
  await expect(sidebar).toBeVisible();
  await expect(detail).toBeVisible();
  return {
    width,
    sidebar: await sidebar.evaluate((el) => el.getBoundingClientRect().width),
    detail: await detail.evaluate((el) => el.getBoundingClientRect().width),
  };
}

async function expectConsistentDockedNavigation(page: import("@playwright/test").Page) {
  const wide = await measureDockedNavigation(page, 951);
  for (const width of [600, 669, 719, 720]) {
    const narrow = await measureDockedNavigation(page, width);
    expect
      .soft(narrow.history, `History keeps its wide-layout density at ${width}`)
      .toBeCloseTo(wide.history, 0);
    expect
      .soft(narrow.settings, `Settings keeps its wide-layout density at ${width}`)
      .toBeCloseTo(wide.settings, 0);
  }
}

async function expectSettingsDetailKeepsReadingWidth(page: import("@playwright/test").Page) {
  const reference = await measureSettingsSplit(page, 720);
  for (const width of [600, 669, 719]) {
    const narrow = await measureSettingsSplit(page, width);
    expect
      .soft(narrow.detail, `Settings preserves its detail budget at ${width}`)
      .toBeGreaterThanOrEqual(reference.detail);
    expect
      .soft(narrow.sidebar, `Settings navigation yields width at ${width}`)
      .toBeLessThan(reference.sidebar);
  }
  const wide = await measureSettingsSplit(page, 951);
  expect(wide.sidebar).toBeCloseTo(reference.sidebar, 0);
  expect(wide.detail).toBeGreaterThan(reference.detail);
}

test("docked navigation keeps its density and Settings preserves reading width", async ({
  page,
  withWorkspace,
}) => {
  const workspace = await withWorkspace({ prefix: "narrow-wide-layout-" });
  await gotoWorkspace(page, workspace.workspaceId);
  await expectConsistentDockedNavigation(page);
  await openSettings(page);
  await openSettingsSection(page, "appearance");
  await expectAppearanceContent(page);
  await expectSettingsDetailKeepsReadingWidth(page);
  await page.setViewportSize({ width: 599, height: 951 });
  await expectSettingsSidebarHidden(page);
  await expectAppearanceContent(page);
});

test.describe("Settings sidebar scroll position", () => {
  test.use({ viewport: { width: 1000, height: 500 } });

  test("clamps after resizing and starts a fresh visit at the top", async ({ page }) => {
    await gotoAppShell(page);
    await openSettings(page);
    await scrollSettingsSidebarToEnd(page);
    await page.setViewportSize({ width: 1000, height: 1100 });
    await expectSettingsSidebarScrollOffset(page, 0);
    await page.setViewportSize({ width: 1000, height: 500 });
    await openSettingsSection(page, "appearance");
    await expectSettingsSidebarScrollOffset(page, 0);
    await scrollSettingsSidebarToEnd(page);
    await clickSettingsBackToWorkspace(page);
    await openSettings(page);
    await expectSettingsSidebarScrollOffset(page, 0);
  });

  test("keeps the sidebar position through interface font changes", async ({ page }) => {
    await gotoAppShell(page);
    await openSettings(page);
    await openSettingsSection(page, "appearance");
    const offset = await scrollSettingsSidebarToEnd(page);
    await changeSettingsInterfaceFontSize(page, 20);
    await expectSettingsSidebarScrollOffset(page, offset);
    await openSettingsHostSection(page, getServerId(), "providers");
    await expectSettingsSidebarScrollOffset(page, offset);
  });

  test("scrolls the sidebar and detail pane independently", async ({ page }) => {
    await gotoAppShell(page);
    await openSettings(page);
    const sidebarOffset = await scrollSettingsSidebarToEnd(page);
    await openSettingsHostSection(page, getServerId(), "providers");
    await expect(page.getByTestId("host-page-providers-card")).toBeVisible();
    const detailOffset = await scrollSettingsDetailDown(page);
    await expectSettingsSidebarScrollOffset(page, sidebarOffset);

    await scrollSettingsSidebarUp(page, 60);
    await expectSettingsSidebarScrollOffset(page, sidebarOffset - 60);
    await expectSettingsDetailScrollOffset(page, detailOffset);
  });

  test("keeps the sidebar position after rapid consecutive selections", async ({ page }) => {
    await gotoAppShell(page);
    await openSettings(page);

    const scrollTop = await scrollSettingsSidebarToEnd(page);

    await selectSettingsHostSectionsRapidly(page);
    await expectSettingsSidebarScrollOffset(page, scrollTop);

    await expectSettingsSidebarScrollSettled(page, scrollTop);
  });

  test("keeps the sidebar position when switching between app and host sections", async ({
    page,
  }) => {
    await gotoAppShell(page);
    await openSettings(page);

    const hostScrollTop = await scrollSettingsSidebarToEnd(page);
    await expect(page.getByTestId("settings-host-section-providers")).toBeInViewport();

    for (const section of [
      "providers",
      "terminals",
      "providers",
      "terminals",
      "providers",
    ] as const) {
      await openSettingsHostSection(page, getServerId(), section);
      await expect(page.getByTestId("page-title")).toHaveText(
        section === "providers" ? "Providers" : "Terminals",
      );
      await expectSettingsSidebarScrollOffset(page, hostScrollTop);
    }

    const sidebar = page.getByTestId("settings-sidebar");
    const appScrollTop = await revealSettingsSidebarSection(page, "diagnostics");
    await expect(sidebar.getByRole("button", { name: "About", exact: true })).toBeInViewport();

    await openSettingsSection(page, "about");
    await expectAboutContent(page);
    await expectSettingsSidebarScrollOffset(page, appScrollTop);

    await openSettingsSection(page, "diagnostics");
    await expectDiagnosticsContent(page);
    await expectSettingsSidebarScrollOffset(page, appScrollTop);
  });
});

test.describe("Settings sidebar navigation", () => {
  test("opening Settings closes the composer model selector until it is opened again", async ({
    page,
    withWorkspace,
  }, testInfo) => {
    const workspace = await withWorkspace({ prefix: "settings-model-selector-" });
    await gotoWorkspace(page, workspace.workspaceId);
    await clickNewChat(page);

    const selector = page.getByTestId("combined-model-selector").filter({ visible: true });
    const popover = page.getByTestId("combobox-desktop-container");
    await selector.click();
    await expect(popover).toBeVisible();

    const modifier = process.platform === "darwin" ? "Meta" : "Control";
    await page.keyboard.press(`${modifier}+,`);
    await expectAppRoute(page, buildSettingsSectionRoute("paseo-plus-plus"));
    await page.screenshot({ path: testInfo.outputPath("settings-after-model-selector.png") });
    await expect(popover).toHaveCount(0);

    await clickSettingsBackToWorkspace(page);
    await expect(selector).toBeVisible();
    await expect(popover).toHaveCount(0);

    await selector.click();
    await expect(popover).toBeVisible();
    await page.keyboard.press("Escape");
    await expect(popover).toHaveCount(0);
  });

  test("opening Settings closes an existing chat's model selector until it is opened again", async ({
    page,
  }, testInfo) => {
    const workspace = await seedMockAgentWorkspace({
      repoPrefix: "settings-existing-model-",
      title: "Settings model selector",
    });
    try {
      await openAgentRoute(page, {
        workspaceId: workspace.workspaceId,
        agentId: workspace.agentId,
      });

      const selector = page.getByTestId("combined-model-selector").filter({ visible: true });
      const popover = page.getByTestId("combobox-desktop-container");
      await selector.click();
      await expect(popover).toBeVisible();

      const modifier = process.platform === "darwin" ? "Meta" : "Control";
      await page.keyboard.press(`${modifier}+,`);
      await expectAppRoute(page, buildSettingsSectionRoute("paseo-plus-plus"));
      await page.screenshot({
        path: testInfo.outputPath("settings-after-existing-model-selector.png"),
      });
      await expect(popover).toHaveCount(0);

      await clickSettingsBackToWorkspace(page);
      await expect(selector).toBeVisible();
      await expect(popover).toHaveCount(0);

      await selector.click();
      await expect(popover).toBeVisible();
      await page.keyboard.press("Escape");
      await expect(popover).toHaveCount(0);
    } finally {
      await workspace.cleanup();
    }
  });
});
