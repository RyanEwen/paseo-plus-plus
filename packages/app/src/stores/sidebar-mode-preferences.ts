import { z } from "zod";
import { DEFAULT_SIDEBAR_ROW_ITEMS } from "@/components/sidebar/display-preferences/row-items";
import type { AppSettings } from "@/hooks/use-settings/storage";
import type { WorkspaceSort } from "@/projects/workspace-structure";
import { DEFAULT_SIDEBAR_INITIAL_WORKSPACE_COUNT } from "@/components/sidebar/workspace-limit";

/** Persisted sidebar-view envelope version; e2e fixtures seed the same version. */
export const SIDEBAR_VIEW_STORE_VERSION = 12;

export const SidebarModePreferencesSchema = z.object({
  sortMode: z.enum(["project", "status", "custom"]),
  workspaceSortMode: z.enum(["name", "status", "custom"]),
  // COMPAT(sidebarWorkspaceTimeSort): older profiles predate this leaf; remove after 2027-11-12.
  workspaceTimeSort: z.enum(["created", "lastPrompt"]).nullable().default(null),
  projectVisibility: z.enum(["all", "unarchived"]),
  groupEmptyProjects: z.boolean(),
  // COMPAT(sidebarOneProject): existing mode profiles predate this leaf; remove after 2027-10-16.
  oneProjectAtATime: z.boolean().default(false),
  emptyProjectSortMode: z.enum(["project", "custom"]),
  showBackground: z.boolean(),
  labelFilter: z.object({ labels: z.array(z.string()) }),
  workspaceTitleSource: z.enum(["title", "branch"]),
  sidebarRowItems: z.object({
    project: z.boolean(),
    branch: z.boolean(),
    host: z.boolean(),
    changeRequest: z.boolean(),
    services: z.boolean(),
    labels: z.boolean(),
  }),
  sidebarChecksDisplay: z.enum(["iconAndText", "icon", "none"]),
  sidebarWorkspaceTrailing: z.enum(["diff", "timestamp", "both", "none"]),
  initialWorkspaceCount: z.number().int().positive().nullable(),
  workspaceUpdatedWithinDays: z.number().int().positive().nullable(),
});
export type SidebarModePreferences = z.infer<typeof SidebarModePreferencesSchema>;
export const SidebarModeProfilesSchema = z.object({
  project: SidebarModePreferencesSchema,
  status: SidebarModePreferencesSchema,
});
export type SidebarModeProfiles = z.infer<typeof SidebarModeProfilesSchema>;
export const SidebarLocalFiltersSchema = z.object({
  hostFilters: z.array(z.string()),
  projectFilters: z.array(z.string()),
});
export const SidebarLocalModeFiltersSchema = z.object({
  project: SidebarLocalFiltersSchema,
  status: SidebarLocalFiltersSchema,
});
export type SidebarLocalModeFilters = z.infer<typeof SidebarLocalModeFiltersSchema>;

export function defaultSidebarModePreferences(mode: "project" | "status"): SidebarModePreferences {
  return {
    sortMode: mode === "status" ? "status" : "custom",
    workspaceSortMode: mode === "status" ? "status" : "custom",
    workspaceTimeSort: null,
    projectVisibility: mode === "status" ? "unarchived" : "all",
    groupEmptyProjects: true,
    oneProjectAtATime: false,
    emptyProjectSortMode: "custom",
    showBackground: false,
    labelFilter: { labels: [] },
    workspaceTitleSource: "title",
    sidebarRowItems: { ...DEFAULT_SIDEBAR_ROW_ITEMS },
    sidebarChecksDisplay: "iconAndText",
    sidebarWorkspaceTrailing: "timestamp",
    initialWorkspaceCount: DEFAULT_SIDEBAR_INITIAL_WORKSPACE_COUNT,
    workspaceUpdatedWithinDays: null,
  };
}
export function defaultSidebarModeProfiles(): SidebarModeProfiles {
  return {
    project: defaultSidebarModePreferences("project"),
    status: defaultSidebarModePreferences("status"),
  };
}
export function defaultSidebarLocalModeFilters(): SidebarLocalModeFilters {
  return {
    project: { hostFilters: [], projectFilters: [] },
    status: { hostFilters: [], projectFilters: [] },
  };
}

/** COMPAT(sidebarModeProfiles): preserve the active legacy view once; remove after 2027-10-16. */
export function legacySidebarPresentation(
  settings: AppSettings,
): Pick<
  SidebarModePreferences,
  | "workspaceTitleSource"
  | "sidebarRowItems"
  | "sidebarChecksDisplay"
  | "sidebarWorkspaceTrailing"
  | "initialWorkspaceCount"
> {
  return {
    workspaceTitleSource: settings.workspaceTitleSource,
    sidebarRowItems: settings.sidebarRowItems,
    sidebarChecksDisplay: settings.sidebarChecksDisplay,
    sidebarWorkspaceTrailing: settings.sidebarWorkspaceTrailing,
    initialWorkspaceCount: settings.sidebarInitialWorkspaceCount,
  };
}

/** Compatibility export for explicit initialization of a host that only stores the legacy view. */
export function exportLegacySidebarPresentation(profile: SidebarModePreferences) {
  return {
    workspaceTitleSource: profile.workspaceTitleSource,
    sidebarRowItems: profile.sidebarRowItems,
    sidebarChecksDisplay: profile.sidebarChecksDisplay,
    sidebarWorkspaceTrailing: profile.sidebarWorkspaceTrailing,
    sidebarInitialWorkspaceCount: profile.initialWorkspaceCount,
  };
}

/** Newest-first workspace sorts that need host sort times. They apply in Project view only. */
export type WorkspaceTimeSort = "created" | "lastPrompt";

/** One "Sort workspaces" choice: a profile sort, or Custom order plus a time sort. */
export type WorkspaceSortChoice = SidebarModePreferences["workspaceSortMode"] | WorkspaceTimeSort;

type WorkspaceSortLeaves = Pick<SidebarModePreferences, "workspaceSortMode" | "workspaceTimeSort">;

// Same order as the sibling sort pages: by name, by status, then the hand-kept order.
const VIEW_WORKSPACE_SORT_CHOICES: readonly WorkspaceSortChoice[] = ["name", "status", "custom"];
const WORKSPACE_TIME_SORTS: readonly WorkspaceTimeSort[] = ["created", "lastPrompt"];

/**
 * The time sort a profile applies. It sits on top of Custom order only, so a synced profile that
 * pairs it with Workspace name or Status ignores it rather than showing one order and applying
 * another.
 */
function activeTimeSort(profile: WorkspaceSortLeaves): WorkspaceTimeSort | null {
  return profile.workspaceSortMode === "custom" ? profile.workspaceTimeSort : null;
}

/** The choice a profile shows: its time sort when one applies, otherwise its workspace sort. */
export function workspaceSortChoice(profile: WorkspaceSortLeaves): WorkspaceSortChoice {
  return activeTimeSort(profile) ?? profile.workspaceSortMode;
}

/**
 * The profile leaves for a choice. A time sort keeps Custom order underneath, so clearing it
 * returns to the saved manual order.
 */
export function workspaceSortPatch(choice: WorkspaceSortChoice): WorkspaceSortLeaves {
  if (isWorkspaceTimeSort(choice))
    return { workspaceSortMode: "custom", workspaceTimeSort: choice };
  return { workspaceSortMode: choice, workspaceTimeSort: null };
}

/** The choices a view offers: time sorts only in Project view. */
export function workspaceSortChoices(mode: "project" | "status"): {
  available: readonly WorkspaceSortChoice[];
  timeSorts: readonly WorkspaceTimeSort[];
} {
  return {
    available: VIEW_WORKSPACE_SORT_CHOICES,
    timeSorts: mode === "project" ? WORKSPACE_TIME_SORTS : [],
  };
}

/** Whether a sort choice is one of the host-backed time sorts. */
export function isWorkspaceTimeSort(value: string): value is WorkspaceTimeSort {
  return value === "created" || value === "lastPrompt";
}

/**
 * Upstream's Project-view workspace sort, derived from the Project profile so upstream ordering
 * and its Manual drag gate keep reading one value.
 */
export function upstreamWorkspaceSort(projectProfile: WorkspaceSortLeaves): WorkspaceSort {
  return activeTimeSort(projectProfile) ?? "manual";
}

/**
 * The sort the list applies: a time sort falls back to Manual (Custom order) while any host
 * lacks sort times.
 */
export function effectiveWorkspaceSort(
  sort: WorkspaceSort,
  timeSortSupported: boolean,
): WorkspaceSort {
  return sort === "manual" || timeSortSupported ? sort : "manual";
}

/**
 * The choice the sidebar actually applies, for the menu to mark. A time sort shows as Custom order
 * outside Project view and while any host lacks sort times; the saved choice returns once they
 * update.
 */
export function appliedWorkspaceSortChoice(
  choice: WorkspaceSortChoice,
  mode: "project" | "status",
  timeSortSupported: boolean,
): WorkspaceSortChoice {
  if (!isWorkspaceTimeSort(choice)) return choice;
  return mode === "project" && timeSortSupported ? choice : "custom";
}

/**
 * COMPAT(sidebarWorkspaceTimeSort): carry the retired device-local Created or Last prompt choice
 * into the Project profile once, while that profile is still on Custom order with no time sort.
 */
export function adoptLegacyWorkspaceSort(
  profiles: SidebarModeProfiles,
  legacySort: WorkspaceSort | undefined,
): SidebarModeProfiles {
  const project = profiles.project;
  if (!legacySort || !isWorkspaceTimeSort(legacySort)) return profiles;
  if (project.workspaceSortMode !== "custom" || project.workspaceTimeSort !== null) return profiles;
  return { ...profiles, project: { ...project, workspaceTimeSort: legacySort } };
}
