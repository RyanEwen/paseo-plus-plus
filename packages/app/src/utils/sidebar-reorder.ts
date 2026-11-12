import type { SidebarViewStoreState } from "@/stores/sidebar-view-store";
import type { DragReorderMove } from "@/components/drag-reorder/reorder-items";
import { effectiveWorkspaceSort } from "@/stores/sidebar-mode-preferences";

export function mergeWithRemainder(input: {
  currentOrder: string[];
  reorderedVisibleKeys: string[];
}): string[] {
  const reorderedSet = new Set(input.reorderedVisibleKeys);
  const remainder = input.currentOrder.filter((key) => !reorderedSet.has(key));
  return [...input.reorderedVisibleKeys, ...remainder];
}

export function hasVisibleOrderChanged(input: {
  currentOrder: string[];
  reorderedVisibleKeys: string[];
}): boolean {
  const visibleSet = new Set(input.reorderedVisibleKeys);
  const currentVisible = input.currentOrder.filter((key) => visibleSet.has(key));
  if (currentVisible.length !== input.reorderedVisibleKeys.length) {
    return true;
  }
  return input.reorderedVisibleKeys.some((key, index) => currentVisible[index] !== key);
}

/**
 * Resolve one project-workspace drop into the preference it should write.
 *
 * Persist only the actual dragged sibling; passive visible overflow is not a move. A dragged
 * project pin returns the new pin order (`pinOrder`) and leaves the saved workspace order alone;
 * an ordinary drag returns the new full workspace order and no pin order, so pins that were
 * never dragged keep their newest-first recency order. Both are null for an invalid drop.
 */
export function resolveProjectWorkspaceReorder(input: {
  currentVisibleKeys: string[];
  reorderedVisibleKeys: string[];
  projectPinnedKeys: ReadonlySet<string>;
  storedWorkspaceOrder: string[];
  move: DragReorderMove;
}): { pinOrder: string[] | null; workspaceOrder: string[] | null } {
  if (!isProjectWorkspaceMoveValid(input)) return { pinOrder: null, workspaceOrder: null };
  if (input.projectPinnedKeys.has(input.move.activeKey)) {
    const pinOrder = input.reorderedVisibleKeys.filter((key) => input.projectPinnedKeys.has(key));
    return { pinOrder, workspaceOrder: null };
  }
  // Manual reconciliation owns new ranks. A stale ordinary gesture cannot invent their order.
  const savedKeys = new Set(input.storedWorkspaceOrder);
  if (input.currentVisibleKeys.some((key) => !savedKeys.has(key)))
    return { pinOrder: null, workspaceOrder: null };
  return {
    pinOrder: null,
    workspaceOrder: moveProjectInFullOrder({
      currentOrder: input.storedWorkspaceOrder,
      knownProjectKeys: input.currentVisibleKeys,
      move: input.move,
    }),
  };
}

/**
 * The actual list owns the indices; absent or stale anchors cannot commit. The pin and ordinary
 * partitions are enforced where the drop ends (isDragGroupOrderValid), not here.
 */
function isProjectWorkspaceMoveValid(input: {
  currentVisibleKeys: string[];
  reorderedVisibleKeys: string[];
  move: DragReorderMove;
}): boolean {
  const { activeKey, overKey, from, to } = input.move;
  if (!Number.isInteger(from) || !Number.isInteger(to) || from === to) return false;
  const reorderedSet = new Set(input.reorderedVisibleKeys);
  if (reorderedSet.size !== input.reorderedVisibleKeys.length) return false;
  const original = input.currentVisibleKeys.filter((key) => reorderedSet.has(key));
  if (
    original.length !== input.reorderedVisibleKeys.length ||
    original[from] !== activeKey ||
    original[to] !== overKey
  )
    return false;
  const expected = original.slice();
  expected.splice(from, 1);
  expected.splice(to, 0, activeKey);
  return expected.every((key, index) => key === input.reorderedVisibleKeys[index]);
}

/** Move only the dragged project relative to its actual anchor; all other siblings stay ordered. */
export function moveProjectInFullOrder({
  currentOrder,
  knownProjectKeys,
  move,
}: {
  currentOrder: readonly string[];
  knownProjectKeys: readonly string[];
  move: DragReorderMove;
}): string[] | null {
  if (move.from === move.to || move.activeKey === move.overKey) return null;
  const order = [...new Set([...currentOrder, ...knownProjectKeys])];
  if (!order.includes(move.activeKey) || !order.includes(move.overKey)) return null;
  const remaining = order.filter((key) => key !== move.activeKey);
  const anchorIndex = remaining.indexOf(move.overKey);
  remaining.splice(anchorIndex + (move.from < move.to ? 1 : 0), 0, move.activeKey);
  return remaining;
}

export type SidebarReorderDomain = "project" | "workspace";
type SidebarReorderView = Pick<
  SidebarViewStoreState,
  | "groupMode"
  | "sortMode"
  | "emptyProjectSortMode"
  | "workspaceSortMode"
  | "workspaceSort"
  | "hostFilters"
  | "projectFilters"
  | "labelFilter"
  | "showBackground"
  | "projectVisibility"
  | "groupEmptyProjects"
>;

/**
 * The sort that owns a reorder domain right now.
 *
 * @param timeSortSupported whether every directory host reports workspace sort times. A saved
 *   time sort counts as Custom order until they all do, matching what the list renders. Callers
 *   that never see Project workspace sorting can rely on the default.
 */
export function sidebarReorderSort(
  view: SidebarReorderView,
  domain: SidebarReorderDomain,
  timeSortSupported = true,
): string {
  if (domain === "workspace") {
    // In Project grouping an applied time sort (Created, Last prompt) owns ordinary rows, so it
    // wins over Custom; none of its values equal "custom", which keeps ordinary drops off while
    // manual pins still pass canCommitSidebarReorder. A time sort an old host cannot apply is
    // Custom order, so it does not block drops the list offers.
    const workspaceSort = effectiveWorkspaceSort(view.workspaceSort, timeSortSupported);
    if (view.groupMode === "project" && workspaceSort !== "manual") return workspaceSort;
    return view.workspaceSortMode;
  }
  return view.groupMode === "project" ? view.sortMode : view.emptyProjectSortMode;
}

/** The rendered domain must still own a drop; cached directory additions are not a filter change. */
export function sidebarReorderContext(
  view: SidebarReorderView,
  domain: SidebarReorderDomain,
  quickFilterText = "",
  timeSortSupported = true,
): string {
  return JSON.stringify([
    view.groupMode,
    quickFilterText.trim().toLowerCase(),
    sidebarReorderSort(view, domain, timeSortSupported),
    view.hostFilters,
    view.projectFilters,
    view.labelFilter,
    view.showBackground,
    view.projectVisibility,
    view.groupEmptyProjects,
  ]);
}

export function canCommitSidebarReorder(input: {
  startedContext: string | null;
  currentContext: string;
  sort: string;
  manualPins?: boolean;
}): boolean {
  return (
    input.startedContext !== null &&
    input.startedContext === input.currentContext &&
    (input.manualPins === true || input.sort === "custom")
  );
}
