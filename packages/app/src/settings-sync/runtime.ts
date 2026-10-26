import { preserveDeviceAppSettings } from "./device-settings";
import type { QueryClient } from "@tanstack/react-query";
import { SYNC_APP_SETTING_KEYS, SYNC_SIDEBAR_SETTING_KEYS } from "@getpaseo/protocol/app-settings";
import { isSettingsObject } from "@getpaseo/protocol/app-settings-values";
import AsyncStorage from "@react-native-async-storage/async-storage";
import { queryClient } from "@/data/query-client";
import {
  APP_SETTINGS_QUERY_KEY,
  normalizeAppSettings,
  saveAppSettings,
  type AppSettings,
  type SettingsDeps,
} from "@/hooks/use-settings/storage";
import { loadAppSettingsFromStorage } from "@/hooks/use-settings";
import {
  useSidebarViewStore,
  installSidebarPreferenceCommitter,
} from "@/stores/sidebar-view-store";
import { DEFAULT_DESKTOP_SETTINGS } from "@/desktop/settings/desktop-settings";
import { SettingsSyncModel } from "./model";
import { createSyncedSidebarSettingsSave } from "./sidebar-edits";
import { projectSidebarPreferences } from "./sidebar-values";

const STORAGE_KEY = "app-settings-sync";
const deps: SettingsDeps = {
  storage: AsyncStorage,
  desktop: {
    isElectron: () => false,
    loadDesktopSettings: async () => DEFAULT_DESKTOP_SETTINGS,
    migrateLegacyDesktopSettings: async () => {},
  },
};

/** Both device stores must hydrate before a host can acquire authority over their values. */
export async function initializeDeviceSettings(): Promise<AppSettings> {
  await queryClient.getQueryCache().find({ queryKey: APP_SETTINGS_QUERY_KEY })?.promise;
  const settings =
    queryClient.getQueryData<AppSettings>(APP_SETTINGS_QUERY_KEY) ??
    (await loadAppSettingsFromStorage());
  if (!useSidebarViewStore.persist.hasHydrated()) await useSidebarViewStore.persist.rehydrate();
  if (!useSidebarViewStore.persist.hasHydrated())
    throw new Error("Unable to load saved sidebar preferences");
  return settings;
}

export async function getDeviceSettingsValues(
  _purpose: "backup" | "publish" = "backup",
): Promise<Record<string, unknown>> {
  const settings = await initializeDeviceSettings();
  const app: Record<string, unknown> = {};
  for (const key of SYNC_APP_SETTING_KEYS satisfies readonly (keyof AppSettings)[])
    app[key] = settings[key];
  app.usage = { displayAs: settings.usage.displayAs, pins: settings.usage.pins };
  const state = useSidebarViewStore.getState();
  const sidebar: Record<string, unknown> = {};
  for (const key of SYNC_SIDEBAR_SETTING_KEYS) sidebar[key] = state[key];
  return { app, sidebar };
}

async function applyValues(
  values: Record<string, unknown>,
  isCurrent: () => boolean,
): Promise<void> {
  await initializeDeviceSettings();
  if (!isCurrent()) return;
  const source = isSettingsObject(values.app) ? values.app : {};
  const known: Record<string, unknown> = {};
  for (const key of SYNC_APP_SETTING_KEYS) if (Object.hasOwn(source, key)) known[key] = source[key];
  const app = normalizeAppSettings(known);
  // Validate shared sidebar values before publishing any part of this projection.
  const sidebar = projectSidebarPreferences(values.sidebar);
  await saveAppSettings({
    queryClient,
    updates: (current) => preserveDeviceAppSettings(app, current),
    deps,
    isCurrent,
  });
  if (!isCurrent()) return;
  // Project shared fields only, preserving the latest local host/project filters.
  useSidebarViewStore.setState(sidebar);
}

export const settingsSync = new SettingsSyncModel({
  readLocal: async () => {
    const raw = await AsyncStorage.getItem(STORAGE_KEY);
    return raw === null ? null : JSON.parse(raw);
  },
  writeLocal: async (value) => AsyncStorage.setItem(STORAGE_KEY, JSON.stringify(value)),
  getDeviceValues: getDeviceSettingsValues,
  applyValues,
});

export function observeSidebarSettingsEdits(): () => void {
  return installSidebarPreferenceCommitter(
    createSyncedSidebarSettingsSave(settingsSync, useSidebarViewStore),
  );
}

/** The report host stays local even when the other Usage preferences synchronize. */
export async function saveLocalUsageHost(
  client: QueryClient,
  serverId: string | null,
  isCurrent: () => boolean,
): Promise<void> {
  await saveAppSettings({
    queryClient: client,
    updates: (current) => ({ usage: { ...current.usage, serverId } }),
    deps,
    isCurrent,
  });
}

/** Device-only edits use the existing durable local storage queue without a host write. */
export async function saveLocalDeviceSettings(
  client: QueryClient,
  updates: Partial<AppSettings>,
  isCurrent: () => boolean,
): Promise<void> {
  await saveAppSettings({ queryClient: client, updates, deps, isCurrent });
}
