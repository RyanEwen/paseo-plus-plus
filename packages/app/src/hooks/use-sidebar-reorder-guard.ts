import { useSidebarQuickFilterStore } from "@/stores/sidebar-quick-filter-store";
import { useCallback, useEffect, useMemo, useRef } from "react";
import { useSidebarViewStore } from "@/stores/sidebar-view-store";
import {
  canCommitSidebarReorder,
  sidebarReorderContext,
  sidebarReorderSort,
  type SidebarReorderDomain,
} from "@/utils/sidebar-reorder";

function currentReorderContext(domain: SidebarReorderDomain, timeSortSupported: boolean): string {
  const view = useSidebarViewStore.getState();
  return sidebarReorderContext(
    view,
    domain,
    useSidebarQuickFilterStore.getState().byMode[view.groupMode].text,
    timeSortSupported,
  );
}

/** Every directory host reports workspace sort times; the default for domains that never use them. */
const ALL_HOSTS_SORT_BY_TIME = () => true;

/** One drag's admission state for a sidebar domain, independent of React. */
export interface SidebarReorderGuard {
  /** Start a drag from the context the list rendered; a stale render admits nothing. */
  begin(renderedContext: string): void;
  /** Forget the started drag once grouping, sorting or filters left its context. */
  invalidate(): void;
  /** Whether the started drag may commit now; manual pins skip the Custom sorting rule. */
  canCommit(manualPins?: boolean): boolean;
}

/**
 * Create the guard for one domain. Call invalidate() on every sidebar view or quick filter
 * change, so a context that changes away and back still rejects the drop.
 *
 * @param readTimeSortSupported reads, at each check, whether every directory host reports
 *   workspace sort times; while one does not, a saved time sort counts as Custom order.
 */
export function createSidebarReorderGuard(
  domain: SidebarReorderDomain,
  readTimeSortSupported: () => boolean = ALL_HOSTS_SORT_BY_TIME,
): SidebarReorderGuard {
  let started: string | null = null;
  return {
    begin(renderedContext) {
      const current = currentReorderContext(domain, readTimeSortSupported());
      started = renderedContext === current ? current : null;
    },
    invalidate() {
      if (started !== currentReorderContext(domain, readTimeSortSupported())) started = null;
    },
    canCommit(manualPins = false) {
      const timeSortSupported = readTimeSortSupported();
      return canCommitSidebarReorder({
        startedContext: started,
        currentContext: currentReorderContext(domain, timeSortSupported),
        sort: sidebarReorderSort(useSidebarViewStore.getState(), domain, timeSortSupported),
        manualPins,
      });
    },
  };
}

/**
 * Reject a stale drop even if its sort/filter changes away and then back during the gesture.
 *
 * @param timeSortSupported whether every directory host reports workspace sort times. Project
 *   workspace lists pass the sidebar model's flag; other lists never apply a time sort.
 */
export function useSidebarReorderGuard(domain: SidebarReorderDomain, timeSortSupported = true) {
  const mode = useSidebarViewStore((state) => state.groupMode);
  const text = useSidebarQuickFilterStore((state) => state.byMode[mode].text);
  const context = useSidebarViewStore((state) =>
    sidebarReorderContext(state, domain, text, timeSortSupported),
  );
  const sort = useSidebarViewStore((state) => sidebarReorderSort(state, domain, timeSortSupported));
  // A ref, not a dependency: recreating the guard mid-drag would forget the started gesture.
  const timeSortSupportedRef = useRef(timeSortSupported);
  timeSortSupportedRef.current = timeSortSupported;
  const guard = useMemo(
    () => createSidebarReorderGuard(domain, () => timeSortSupportedRef.current),
    [domain],
  );
  useEffect(() => {
    const stopView = useSidebarViewStore.subscribe(guard.invalidate);
    const stopText = useSidebarQuickFilterStore.subscribe(guard.invalidate);
    return () => {
      stopView();
      stopText();
    };
  }, [guard]);
  const onDragBegin = useCallback(() => guard.begin(context), [context, guard]);
  return { disabled: sort !== "custom", onDragBegin, canCommit: guard.canCommit };
}
