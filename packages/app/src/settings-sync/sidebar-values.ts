import { isSettingsObject } from "@getpaseo/protocol/app-settings-values";
import {
  legacySidebarPresentation,
  SidebarModePreferencesSchema,
  type SidebarModePreferences,
  type SidebarModeProfiles,
} from "@/stores/sidebar-mode-preferences";
import { normalizeSidebarModeState, projectSidebarMode } from "@/stores/sidebar-view-store";
import type { AppSettings } from "@/hooks/use-settings/storage";

/**
 * Wire documents preserve unknown leaves; the strict local storage envelope has a different owner.
 *
 * @param deviceProfiles this device's profiles, so a leaf an older host document lacks keeps the
 *   device's value instead of the schema default.
 */
export function normalizeRemoteSidebarModes(
  value: unknown,
  legacyApp: AppSettings,
  deviceProfiles?: SidebarModeProfiles,
) {
  const raw = isSettingsObject(value) ? value : {};
  const known: Record<string, unknown> = {};
  for (const key of [
    "groupMode",
    "sortMode",
    "workspaceSortMode",
    "projectVisibility",
    "groupEmptyProjects",
    "emptyProjectSortMode",
    "showBackground",
    "labelFilter",
  ] as const) {
    if (key in raw) known[key] = raw[key];
  }
  const state = normalizeSidebarModeState(known);
  state.modeProfiles[state.groupMode] = {
    ...state.modeProfiles[state.groupMode],
    ...legacySidebarPresentation(legacyApp),
  };
  const remoteProfiles: Record<string, unknown> = isSettingsObject(raw.modeProfiles)
    ? raw.modeProfiles
    : {};
  for (const mode of ["project", "status"] as const) {
    const remote = remoteProfiles[mode];
    const parsed = SidebarModePreferencesSchema.safeParse(remote);
    // A host without mode profiles keeps the seeded profile, so it also keeps this device's sort.
    const profile = parsed.success ? parsed.data : state.modeProfiles[mode];
    state.modeProfiles[mode] = keepDeviceTimeSort(profile, remote, deviceProfiles?.[mode]);
  }
  return projectSidebarMode(state);
}

/**
 * COMPAT(sidebarWorkspaceTimeSort): a host document written before the time sort leaf existed,
 * or one without mode profiles at all, has no such key. Keep this device's choice then, so
 * adoption cannot erase a migrated sort.
 */
function keepDeviceTimeSort(
  profile: SidebarModePreferences,
  remote: unknown,
  device: SidebarModePreferences | undefined,
): SidebarModePreferences {
  if (!device || (isSettingsObject(remote) && "workspaceTimeSort" in remote)) return profile;
  return { ...profile, workspaceTimeSort: device.workspaceTimeSort };
}
