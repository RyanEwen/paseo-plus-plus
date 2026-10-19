import fs from "node:fs";
import { performance } from "node:perf_hooks";
import type { ChildProcess } from "node:child_process";
import type { createRuntimeControl } from "./runtime-control.ts";
import type { ProcessIdentity, RuntimeReceipt, TrackedChild } from "./runtime-types.ts";

/** Preserve process-read failures separately from a current identity snapshot. */
export function observeProcessIdentity(pid: number): {
  actual?: ProcessIdentity;
  readError?: { code?: string; message: string };
} {
  try {
    const parts = fs.readFileSync(`/proc/${pid}/stat`, "utf8").split(") ").at(-1)!.split(" ");
    return {
      actual: {
        pid,
        birth: parts[19],
        parent: Number(parts[1]),
        group: Number(parts[2]),
        session: Number(parts[3]),
        state: parts[0],
      },
    };
  } catch (error) {
    const cause = error as NodeJS.ErrnoException;
    return { readError: { code: cause.code, message: String(error).slice(0, 1024) } };
  }
}

/** Keep the existing owner's optional-identity convention for birth-fenced signals. */
export function readProcessIdentity(pid: number): ProcessIdentity | undefined {
  return observeProcessIdentity(pid).actual;
}

/** Retain actual child events, guarded through the same awaited stop authority. */
export function trackChildLifecycle(options: {
  child: ChildProcess;
  known: ProcessIdentity;
  role: string;
  receipt: RuntimeReceipt;
  control: ReturnType<typeof createRuntimeControl>;
  persist(phase: string): void;
}): TrackedChild {
  const { child, known, role, receipt, control, persist } = options;
  const lifecycle = {
    role,
    identity: known,
    registeredMonotonicNs: process.hrtime.bigint().toString(),
  };
  const tracked: TrackedChild = { child, lifecycle };
  receipt.childLifecycles.push(lifecycle);
  const record = (phase: "exit" | "close", code: number | null, signal: NodeJS.Signals | null) => {
    tracked.lifecycle[phase] = { code, signal, atMonotonicNs: process.hrtime.bigint().toString() };
    try {
      persist(`child-${phase}-observed`);
    } catch (error) {
      (receipt.childLifecycleErrors ??= []).push({
        phase,
        atMonotonicNs: process.hrtime.bigint().toString(),
        error: String(error),
      });
      control.requestStop("child-receipt-error", error);
    }
  };
  child.once("exit", (code, signal) => record("exit", code, signal));
  child.once("close", (code, signal) => record("close", code, signal));
  persist("child-handle-registered");
  return tracked;
}

/** Await actual Node close events within the shared cleanup deadline, without replay. */
export async function waitForTrackedClose(children: TrackedChild[], deadlineMs: number) {
  await Promise.all(
    children.map(async ({ child, lifecycle }) => {
      if (lifecycle.close) return;
      await new Promise<void>((resolve, reject) => {
        const finish = (error?: Error) => {
          clearTimeout(timer);
          child.removeListener("close", onClose);
          if (error) reject(error);
          else resolve();
        };
        const onClose = () => finish();
        const timer = setTimeout(
          () => finish(new Error(`Actual child close not observed: ${lifecycle.role}`)),
          Math.max(0, deadlineMs - performance.now()),
        );
        child.once("close", onClose);
      });
    }),
  );
}
