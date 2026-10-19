import { z } from "zod";
import { workspaceLabelKey } from "@getpaseo/protocol/workspace-labels";
import { isSettingsObject } from "@getpaseo/protocol/app-settings-values";
import type { SyncedSidebarPreferences } from "@/stores/sidebar-view-store";

const KnownSidebarPreferences = z.object({
  groupMode: z.enum(["project", "status"]).optional(),
  showBackground: z.boolean().optional(),
  labelFilter: z.object({ labels: z.array(z.string()) }).optional(),
});

/** Host documents keep unknown siblings; project only the three upstream-supported fields. */
export function projectSidebarPreferences(value: unknown): SyncedSidebarPreferences {
  const source = isSettingsObject(value) ? value : {};
  const known = KnownSidebarPreferences.parse({
    groupMode: source.groupMode,
    showBackground: source.showBackground,
    labelFilter: source.labelFilter,
  });
  return {
    groupMode: known.groupMode ?? "project",
    showBackground: known.showBackground ?? false,
    labelFilter: { labels: [...new Set((known.labelFilter?.labels ?? []).map(workspaceLabelKey))] },
  };
}
