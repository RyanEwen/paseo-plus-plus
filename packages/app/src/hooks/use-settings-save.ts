import { useCallback } from "react";
import { useToast } from "@/contexts/toast-context";
import type { AppSettingsUpdate } from "@/hooks/use-settings/storage";

/** Event handlers report failures; awaited callers keep the rejecting storage API. */
export function useSettingsSave(update: (value: AppSettingsUpdate) => Promise<void>) {
  const toast = useToast();
  return useCallback(
    (value: AppSettingsUpdate) => {
      void update(value).catch((error: unknown) => {
        toast.error(error instanceof Error ? error.message : String(error));
      });
    },
    [update, toast],
  );
}
