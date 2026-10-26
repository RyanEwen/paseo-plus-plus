import type { QueryClient } from "@tanstack/react-query";
import {
  APP_SETTINGS_QUERY_KEY,
  normalizeAppSettings,
  type AppSettings,
  type AppSettingsUpdate,
} from "@/hooks/use-settings/storage";
import { SYNC_APP_SETTING_KEYS, type AppSettingsSnapshot } from "@getpaseo/protocol/app-settings";
import { settingsDiff, isSettingsObject } from "@getpaseo/protocol/app-settings-values";
import { deviceAppSettingsUpdate, preserveDeviceAppSettings } from "./device-settings";
import { isSyncedSettingsPath } from "./scope";
import type { SettingsSyncModel, PreparedSettingsCommand } from "./model";

/** Shared updates use the model queue; local preferences never require host write authority. */
export function createSyncedAppSettingsSave(
  model: SettingsSyncModel,
  loadSettings: () => Promise<AppSettings>,
  saveLocalUsageHost?: (
    queryClient: QueryClient,
    serverId: string | null,
    isCurrent: () => boolean,
  ) => Promise<void>,
  saveLocalSettings?: (
    queryClient: QueryClient,
    updates: Partial<AppSettings>,
    isCurrent: () => boolean,
  ) => Promise<void>,
) {
  let localQueue: Promise<unknown> = Promise.resolve();
  return async (queryClient: QueryClient, updates: AppSettingsUpdate): Promise<boolean> => {
    if (model.getState().status === "local") return false;
    const generation = model.getGeneration();
    const isCurrent = () => model.getGeneration() === generation;
    const load = async () => {
      const current =
        queryClient.getQueryData<AppSettings>(APP_SETTINGS_QUERY_KEY) ?? (await loadSettings());
      if (!isCurrent()) throw new Error("Settings host changed while loading preferences");
      return current;
    };
    if (!["ready", "offline", "readonly", "conflict"].includes(model.getState().status)) {
      const result = localQueue.then(async () => {
        const command = prepare(await load(), model.getSnapshot(), queryClient, updates);
        if (command.saveDeviceSettings) await command.saveDeviceSettings(isCurrent);
        if (command.patches.length)
          throw new Error("Load the selected host's settings before editing");
        return true;
      });
      localQueue = result.catch(() => undefined);
      await result;
      return true;
    }
    await model.executeCommand(async (snapshot) => {
      const local = await load();
      const raw = isSettingsObject(snapshot.values.app) ? snapshot.values.app : {};
      const known: Record<string, unknown> = {};
      for (const key of SYNC_APP_SETTING_KEYS) if (Object.hasOwn(raw, key)) known[key] = raw[key];
      return prepare(
        preserveDeviceAppSettings(normalizeAppSettings(known), local),
        snapshot,
        queryClient,
        updates,
      );
    });
    return true;
  };

  function prepare(
    current: AppSettings,
    snapshot: AppSettingsSnapshot,
    queryClient: QueryClient,
    updates: AppSettingsUpdate,
  ): PreparedSettingsCommand {
    const patch = typeof updates === "function" ? updates(current) : updates;
    const next = { ...current, ...patch };
    const before: Record<string, unknown> = {};
    const after: Record<string, unknown> = {};
    for (const key of SYNC_APP_SETTING_KEYS) {
      before[key] = current[key];
      after[key] = next[key];
    }
    const patches = settingsDiff({ app: before }, { app: after }, snapshot).filter((item) =>
      isSyncedSettingsPath(item.path),
    );
    const localUpdates = deviceAppSettingsUpdate(current, next);
    if (Object.keys(localUpdates).length && !saveLocalSettings)
      throw new Error("Local device preferences are unavailable");
    const changedUsageHost = next.usage.serverId !== current.usage.serverId;
    if (changedUsageHost && !saveLocalUsageHost)
      throw new Error("Local Usage preferences are unavailable");
    return {
      patches,
      saveDeviceSettings: async (owns) => {
        if (Object.keys(localUpdates).length)
          await saveLocalSettings!(queryClient, localUpdates, owns);
        if (changedUsageHost && owns())
          await saveLocalUsageHost!(queryClient, next.usage.serverId, owns);
      },
    };
  }
}
