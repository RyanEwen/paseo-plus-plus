import { isSyncedSettingsPath as isProtocolSyncedSettingsPath } from "@getpaseo/protocol/app-settings-values";
import type { AppSettingsPatch } from "@getpaseo/protocol/app-settings";
import { isSettingsObject } from "@getpaseo/protocol/app-settings-values";

/** Physical display, installed fonts, input hardware and local window capabilities differ by device. */
export const DEVICE_LOCAL_APP_SETTING_KEYS = [
  "uiFontFamily",
  "monoFontFamily",
  "uiBaseFontSize",
  "contentFontSize",
  "codeFontSize",
  "contentMaxWidth",
  "terminalScrollbackLines",
  "useLegacyTerminalRenderer",
  "serviceUrlBehavior",
  "vimKeybindings",
  "openInSidePane",
  "pullRequestOpenLocation",
  "autoOpenExplorerSidebar",
] as const;

export const DEVICE_LOCAL_FORK_SETTING_KEYS = [
  "mobileWorkspaceTabs",
  "widerWorkspaceTabs",
  "explorerIconOnlyTabs",
  "splitLayoutPresets",
  "androidAutomaticUpdateChecks",
] as const;

/** Keep old host documents readable; clients stop sending and applying device-specific leaves. */
export function isSyncedSettingsPath(path: readonly string[]): boolean {
  if (!isProtocolSyncedSettingsPath(path)) return false;
  if (path[0] !== "app") return true;
  if (DEVICE_LOCAL_APP_SETTING_KEYS.some((key) => key === path[1])) return false;
  return !(
    path[1] === "paseoPlusPlus" &&
    (path.length === 2 || DEVICE_LOCAL_FORK_SETTING_KEYS.some((key) => key === path[2]))
  );
}

/** Old outboxes may contain whole-object replacements; keep their shared siblings and revision fences. */
export function syncedSettingsPatches(patches: readonly AppSettingsPatch[]): AppSettingsPatch[] {
  const result: AppSettingsPatch[] = [];
  function visit(patch: AppSettingsPatch): void {
    if (isSettingsObject(patch.value)) {
      for (const [key, value] of Object.entries(patch.value))
        visit({ ...patch, path: [...patch.path, key], value });
    } else if (isSyncedSettingsPath(patch.path)) result.push(patch);
  }
  for (const patch of patches) visit(patch);
  return result;
}
