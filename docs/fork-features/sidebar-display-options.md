# Sidebar display options

Workspace hover details wait 250 ms before opening. Moving away cancels the popup before its content mounts. Keyboard activation stays immediate.

In Project mode, enable **Display → Expand one project at a time** to collapse other known project groups when you expand one. It starts off. Pinned and Status groups retain their existing behavior; **Expand all** still expands all visible groups.

Switch between Project and Status views with the bell beside the workspace heading. Each view keeps its own Display preferences and device-local host/project filters. Display includes sorting, labels, background workspaces, row details and activity. **Show background workspaces** reveals workspaces explicitly created for background work, which are normally hidden; it does not mean every workspace you are not currently viewing. Background visibility is retained across app reloads and reconnects. Project labels start visible; branch labels start hidden. A selected settings host must support separate sidebar modes before these synchronized controls can be edited.

Choose hosts and projects with the [project selector](project-selector.md). Host, project and label filters remain independent.

**Display → Sort workspaces** orders the workspaces in each group by **Workspace name**, **Status** or **Custom order**. Project view also offers **Created** and **Last prompt**, newest first. Each view keeps its own choice, which syncs through a settings host like the rest of Display. Created and Last prompt need sort times from every connected host; until each host is updated they stay disabled with an update hint, and the list uses Custom order. This one row replaces the separate **Sort** row. A Created or Last prompt choice saved on this device carries over once, when the Project view sort is still Custom order.

Dragging is available only when the applicable project or workspace sort is **Custom order**; it never changes the sort mode. Sorted workspace rows remain selectable and their action menus stay available. Filtered project and workspace drags move only the dragged row before or after its drop target. Hidden siblings and the open workspace’s overflow row keep their relative saved positions when another row moves. Pinned workspaces retain independent manual ordering. Project status sorting places **Done** before **No status**.

The filter icon beside the bell opens a quick text filter for the current mode. Match project or workspace names, titles and visible branches without changing the active workspace, saved order or sort. Project-name matches retain their scoped children; other matches retain the matching workspace and its project. Each mode keeps its own text for the current app session. Clear, close or press Escape to restore the list; collapsed sections keep their existing state.

In **Display → Empty projects**, choose **Show**, **Group**, or **Hide** for project groups with no visible workspaces.

In **Display → Workspace limits**, open **Count limit** or **Updated within** to choose each view’s limits independently. The count defaults to 20 and the age limit to All. Quick text matching runs before the count window, so a match beyond the first 20 can still appear. **Show more** reveals every matching workspace in that group, including older entries.

[Feature branch](https://github.com/RyanEwen/paseo-plus-plus/tree/feat/sidebar-display-preferences). The guide on `main` describes the integrated behavior.
