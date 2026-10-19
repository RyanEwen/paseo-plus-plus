import { bindSettingsHost } from "./binding";
import { queryClient } from "@/data/query-client";
import { APP_SETTINGS_QUERY_KEY } from "@/hooks/use-settings/storage";
import { useEffect, useState, useSyncExternalStore } from "react";
import { useHostRuntimeClient, useHostRuntimeIsConnected } from "@/runtime/host-runtime";
import { loadAppSettingsFromStorage } from "@/hooks/use-settings";
import { createSyncedAppSettingsSave } from "./app-edits";
import {
  settingsSync,
  observeSidebarSettingsEdits,
  saveLocalUsageHost,
  saveLocalDeviceSettings,
  initializeDeviceSettings,
} from "./runtime";
import {
  installSettingsSyncSaveHandler,
  setSettingsEditingBlocked,
  setSettingsHostSelected,
  setSettingsAuthorityResolved,
} from "./save-handler";

let initializationError: string | null = null;
let retryInitialization: (() => void) | null = null;
const initializationListeners = new Set<() => void>();
function publishInitializationError(value: string | null) {
  initializationError = value;
  for (const listener of initializationListeners) listener();
}
function subscribeInitialization(listener: () => void) {
  initializationListeners.add(listener);
  return () => {
    initializationListeners.delete(listener);
  };
}
export function useSettingsInitialization() {
  const error = useSyncExternalStore(
    subscribeInitialization,
    () => initializationError,
    () => null,
  );
  return { error, retry: () => retryInitialization?.() };
}

export function useSettingsSyncState() {
  return useSyncExternalStore(settingsSync.subscribe, settingsSync.getState, settingsSync.getState);
}

/** One app-wide owner, independent of the active workspace or the settings screen's lifetime. */
export function SettingsSyncBootstrap() {
  const syncState = useSettingsSyncState();
  const host = syncState.selectedHost ?? "";
  const client = useHostRuntimeClient(host);
  const connected = useHostRuntimeIsConnected(host);
  const [initialized, setInitialized] = useState(false);

  useEffect(() => {
    const uninstall = installSettingsSyncSaveHandler(
      createSyncedAppSettingsSave(
        settingsSync,
        loadAppSettingsFromStorage,
        saveLocalUsageHost,
        saveLocalDeviceSettings,
      ),
    );
    let hydrated = false;
    let initializing = false;
    let active = true;
    const owner = new AbortController();
    const updateGate = () => {
      const state = settingsSync.getState();
      setSettingsAuthorityResolved(hydrated);
      setSettingsHostSelected(state.selectedHost !== null);
      setSettingsEditingBlocked(
        !hydrated || !state.canWrite || !["local", "ready", "offline"].includes(state.status),
      );
    };
    updateGate();
    const stopGate = settingsSync.subscribe(updateGate);
    const stopSidebar = observeSidebarSettingsEdits();
    const initialize = async () => {
      await initializeDeviceSettings();
      if (!active) return;
      await settingsSync.load(owner.signal);
      if (!active) return;
      publishInitializationError(null);
      hydrated = true;
      setInitialized(true);
      updateGate();
    };
    const startInitialization = () => {
      if (!active || hydrated || initializing) return;
      initializing = true;
      publishInitializationError(null);
      void initialize()
        .catch((error: unknown) => {
          if (active)
            publishInitializationError(error instanceof Error ? error.message : String(error));
        })
        .finally(() => {
          initializing = false;
        });
    };
    // A failed cold read keeps editing blocked. Resume only after the owning query succeeds
    // (including the page's explicit Retry), without remounting this app-wide authority owner.
    const stopRetry = queryClient.getQueryCache().subscribe((event) => {
      if (
        event.type === "updated" &&
        event.action.type === "success" &&
        event.query.queryKey[0] === APP_SETTINGS_QUERY_KEY[0]
      )
        startInitialization();
    });
    retryInitialization = startInitialization;
    startInitialization();
    return () => {
      if (retryInitialization === startInitialization) retryInitialization = null;
      active = false;
      owner.abort();
      settingsSync.cancelPendingProjection();
      uninstall();
      stopGate();
      stopRetry();
      stopSidebar();
      setSettingsAuthorityResolved(false);
    };
  }, []);

  useEffect(() => {
    if (!initialized || !host) return;
    if (!client || !connected) {
      void settingsSync.connect(host, null);
      return;
    }
    return bindSettingsHost({
      client,
      onSnapshot: (snapshot) => {
        void settingsSync.receive(host, snapshot).catch(console.error);
      },
      onTransport: (transport) => {
        void settingsSync.connect(host, transport);
      },
    });
  }, [initialized, host, client, connected]);
  return null;
}
