import { settingsDiff } from "@getpaseo/protocol/app-settings-values";
import type { SidebarPreferenceUpdate, SidebarViewStoreState } from "@/stores/sidebar-view-store";
import { projectSidebarPreferences } from "./sidebar-values";
import type { SettingsSyncModel } from "./model";

/** Shared commands are evaluated in the model queue, after preceding durable host updates. */
export function createSyncedSidebarSettingsSave(
  model: SettingsSyncModel,
  store: {
    getState(): SidebarViewStoreState;
    setState(patch: Partial<SidebarViewStoreState>): void;
  },
) {
  return async (update: SidebarPreferenceUpdate): Promise<void> => {
    if (model.getState().status === "local" && model.getState().selectedHost === null) {
      const current = store.getState();
      store.setState(typeof update === "function" ? update(current) : update);
      return;
    }
    await model.edit((snapshot) => {
      const before = projectSidebarPreferences(snapshot.values.sidebar);
      const patch = typeof update === "function" ? update(before) : update;
      const after = projectSidebarPreferences({ ...before, ...patch });
      return settingsDiff({ sidebar: before }, { sidebar: after }, snapshot);
    });
  };
}
