import type { AppSettings } from "@/hooks/use-settings/storage";
import { DEVICE_LOCAL_APP_SETTING_KEYS } from "./scope";
/** Remote defaults and historical device fields must never replace the current local choices. */
export function preserveDeviceAppSettings(
  incoming: AppSettings,
  current: AppSettings,
): AppSettings {
  const next = { ...incoming };
  for (const key of DEVICE_LOCAL_APP_SETTING_KEYS) Object.assign(next, { [key]: current[key] });
  next.usage = { ...incoming.usage, serverId: current.usage.serverId };
  return next;
}

/** Persist only changed local leaves; shared values still enter the durable host outbox. */
export function deviceAppSettingsUpdate(
  current: AppSettings,
  next: AppSettings,
): Partial<AppSettings> {
  const updates: Partial<AppSettings> = {};
  for (const key of DEVICE_LOCAL_APP_SETTING_KEYS) {
    if (JSON.stringify(current[key]) !== JSON.stringify(next[key]))
      Object.assign(updates, { [key]: next[key] });
  }
  return updates;
}
