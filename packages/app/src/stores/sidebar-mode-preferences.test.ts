import { describe, expect, it } from "vitest";
import {
  adoptLegacyWorkspaceSort,
  appliedWorkspaceSortChoice,
  defaultSidebarModeProfiles,
  effectiveWorkspaceSort,
  SidebarModePreferencesSchema,
  upstreamWorkspaceSort,
  workspaceSortChoice,
  workspaceSortChoices,
  workspaceSortPatch,
} from "./sidebar-mode-preferences";

describe("merged workspace sort choice", () => {
  it("stores a time sort on top of Custom order and clears it for any other choice", () => {
    expect(workspaceSortPatch("lastPrompt")).toEqual({
      workspaceSortMode: "custom",
      workspaceTimeSort: "lastPrompt",
    });
    expect(workspaceSortPatch("name")).toEqual({
      workspaceSortMode: "name",
      workspaceTimeSort: null,
    });
    expect(workspaceSortChoice(workspaceSortPatch("created"))).toBe("created");
    expect(workspaceSortChoice(workspaceSortPatch("status"))).toBe("status");
  });

  it("ignores a time sort paired with a non-Custom sort, in both the menu and the list", () => {
    const mixed = { workspaceSortMode: "name", workspaceTimeSort: "created" } as const;
    expect(workspaceSortChoice(mixed)).toBe("name");
    expect(upstreamWorkspaceSort(mixed)).toBe("manual");
    expect(upstreamWorkspaceSort(workspaceSortPatch("created"))).toBe("created");
  });

  it("offers time sorts in Project view only", () => {
    expect(workspaceSortChoices("project").timeSorts).toEqual(["created", "lastPrompt"]);
    expect(workspaceSortChoices("status").timeSorts).toEqual([]);
    expect(workspaceSortChoices("status").available).toEqual(["name", "status", "custom"]);
  });

  it("falls back to Custom order while a host lacks sort times or outside Project view", () => {
    expect(effectiveWorkspaceSort("created", false)).toBe("manual");
    expect(effectiveWorkspaceSort("created", true)).toBe("created");
    expect(effectiveWorkspaceSort("manual", false)).toBe("manual");
    expect(appliedWorkspaceSortChoice("lastPrompt", "project", false)).toBe("custom");
    expect(appliedWorkspaceSortChoice("lastPrompt", "status", true)).toBe("custom");
    expect(appliedWorkspaceSortChoice("lastPrompt", "project", true)).toBe("lastPrompt");
    expect(appliedWorkspaceSortChoice("name", "project", false)).toBe("name");
  });

  it("defaults the time sort leaf for profiles written before it existed", () => {
    const { workspaceTimeSort: _leaf, ...older } = defaultSidebarModeProfiles().project;
    expect(SidebarModePreferencesSchema.parse(older).workspaceTimeSort).toBeNull();
  });
});

describe("legacy workspace sort adoption", () => {
  it("moves a device-local time sort into a Custom Project profile only", () => {
    const profiles = defaultSidebarModeProfiles();
    expect(adoptLegacyWorkspaceSort(profiles, "created").project.workspaceTimeSort).toBe("created");
    expect(adoptLegacyWorkspaceSort(profiles, "manual")).toBe(profiles);
    expect(adoptLegacyWorkspaceSort(profiles, undefined)).toBe(profiles);

    const named = {
      ...profiles,
      project: { ...profiles.project, workspaceSortMode: "name" as const },
    };
    expect(adoptLegacyWorkspaceSort(named, "created")).toBe(named);

    const chosen = {
      ...profiles,
      project: { ...profiles.project, workspaceTimeSort: "lastPrompt" as const },
    };
    expect(adoptLegacyWorkspaceSort(chosen, "created")).toBe(chosen);
  });
});
