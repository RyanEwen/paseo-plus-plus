import fs from "node:fs";
import { performance } from "node:perf_hooks";
import { waitForTrackedClose } from "./runtime-process.ts";
import { verifyFixturePorts, readPublishedPorts } from "./runtime-sockets.ts";
import { snapshotPublishedPorts } from "./runtime-port-ownership.ts";
import type { FinalizationContext, CleanupReceipt, RuntimeReceipt } from "./runtime-types.ts";

/** Run all owned cleanup steps after exit, failure or cancellation.
 * Every step is awaited even if an earlier step fails. Signaling remains with
 * the birth-fenced owner; this helper never discovers or kills arbitrary hosts.
 */
export async function finalizeOwnedRuntime(context: FinalizationContext) {
  const {
    out,
    receipt,
    resources,
    control,
    persist,
    signalOwned,
    alive,
    identities,
    verifyInputs,
    cancel,
    diagnostic,
  } = context;
  const cleanup: CleanupReceipt[] = [];
  const cleanupStarted = performance.now();
  const cleanupDeadline = cleanupStarted + 5000;
  receipt.cleanupWindow = { startedMonotonicNs: process.hrtime.bigint().toString(), maxMs: 5000 };
  const remaining = () => Math.max(0, cleanupDeadline - performance.now());
  async function attempt(name: string, operation: () => unknown) {
    const startedMonotonicNs = process.hrtime.bigint().toString();
    try {
      await operation();
      cleanup.push({
        name,
        startedMonotonicNs,
        endedMonotonicNs: process.hrtime.bigint().toString(),
      });
    } catch (error) {
      cleanup.push({
        name,
        startedMonotonicNs,
        endedMonotonicNs: process.hrtime.bigint().toString(),
        error: String(error),
      });
      control.requestStop("cleanup-error", error);
    }
  }
  if (resources.observer) clearInterval(resources.observer);
  if (resources.monitor) clearInterval(resources.monitor);
  if (resources.watchdog) clearTimeout(resources.watchdog);
  if (resources.injection) clearTimeout(resources.injection);
  resources.sampling?.cancel();
  await attempt("checkpoint-before-cleanup", () => {
    persist("cleanup-entered");
  });
  await attempt("snapshot-before-signals", () => snapshotFinalization(context, "before-signals"));
  await attempt("birth-fenced-process-teardown", async () => {
    signalOwned("SIGTERM");
    const deadline = Math.min(cleanupDeadline, performance.now() + 2000);
    while (
      alive().some((entry) => entry!.pid !== resources.displayPid) &&
      performance.now() < deadline
    )
      await new Promise((resolve) => setTimeout(resolve, 25));
    signalOwned("SIGKILL");
    const end = Math.min(cleanupDeadline, performance.now() + 1000);
    while (alive().some((entry) => entry!.pid !== resources.displayPid) && performance.now() < end)
      await new Promise((resolve) => setTimeout(resolve, 25));
    receipt.ownedBirths = identities();
    receipt.survivors = alive().filter((entry) => entry!.pid !== resources.displayPid);
    if (receipt.survivors.length) throw new Error("Owned process survivors");
  });
  await attempt("actual-child-close-events", () =>
    waitForTrackedClose(resources.trackedChildren, cleanupDeadline),
  );
  await attempt("settle-owned-disk-collection", () => resources.sampling?.settle());
  await attempt("child-event-receipts", () => {
    if (receipt.childLifecycleErrors?.length) throw new Error("Actual child event receipt failed");
  });
  await attempt("snapshot-after-child-close", () =>
    snapshotFinalization(context, "after-child-close"),
  );
  await attempt("display-stop", async () => {
    await resources.display?.stop();
    receipt.survivors = alive();
    if (receipt.survivors.length) throw new Error("Owned process survivors after display teardown");
  });
  await attempt("close-diagnostic-listener", async () => {
    if (resources.diagnosticServer)
      await new Promise<void>((resolve, reject) =>
        resources.diagnosticServer!.close((error) => {
          if (error) {
            reject(error);
            return;
          }
          resolve();
        }),
      );
  });
  await attempt("named-ports-closed", () => verifyFixturePorts(context, remaining));
  await attempt("snapshot-after-port-check", () =>
    snapshotFinalization(context, "after-port-check"),
  );
  await attempt("display-auth-and-socket-gone", () => {
    receipt.authorityRemoved =
      !resources.authorityDirectory || !fs.existsSync(resources.authorityDirectory);
    const displayName = resources.display?.launchEnvironment.DISPLAY;
    receipt.displaySocketRemoved =
      !displayName || !fs.existsSync("/tmp/.X11-unix/X" + displayName.slice(1));
    if (!receipt.authorityRemoved || !receipt.displaySocketRemoved)
      throw new Error("Private display residue");
  });
  await attempt("remove-short-alias-and-private-profile", () => {
    if (resources.shortRoot && resources.shortRoot !== resources.runtimeRoot) {
      try {
        if (
          !fs.lstatSync(resources.shortRoot).isSymbolicLink() ||
          fs.readlinkSync(resources.shortRoot) !== resources.runtimeRoot
        )
          throw new Error("Owned short-alias identity changed");
        fs.unlinkSync(resources.shortRoot);
      } catch (error) {
        if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error;
      }
    }
    if (resources.runtimeDirectoryIdentity) {
      const actual = fs.lstatSync(resources.runtimeRoot);
      const expected = resources.runtimeDirectoryIdentity;
      if (
        !actual.isDirectory() ||
        actual.isSymbolicLink() ||
        actual.dev !== expected.dev ||
        actual.ino !== expected.ino
      ) {
        throw new Error("Owned physical runtime identity changed");
      }
    }
    if (resources.runtimeRoot) fs.rmSync(resources.runtimeRoot, { recursive: true, force: true });
    receipt.aliasRemoved = !resources.shortRoot || !fs.existsSync(resources.shortRoot);
    receipt.profileRemoved = !fs.existsSync(resources.runtimeRoot);
  });
  await attempt("close-owned-logs", () => {
    for (const fd of resources.descriptors) fs.closeSync(fd);
  });
  await attempt("frozen-inputs-after", async () => {
    // The complete post-retirement scan remains inside the ORIGINAL total clock.
    // A timed-out worker is cancelled and awaited; cleanup is never abandoned.
    const controller = new AbortController();
    const cause = new Error("Full input verification exceeded remaining total cleanup budget");
    if (remaining() <= 0) controller.abort(cause);
    const timer = setTimeout(() => controller.abort(cause), remaining());
    try {
      receipt.inputsAfter = await verifyInputs(controller.signal);
    } finally {
      clearTimeout(timer);
    }
  });
  receipt.measurementScope =
    "One-second sample ticks, single-flight allocated-disk collection and100ms process observations. Coalesced ticks and actual collector timings are recorded; subinterval peaks and short-lived births can be unobserved. No zero-peak inference.";
  receipt.cleanup = cleanup;
  receipt.finishedAtUtc = new Date().toISOString();
  receipt.budgetQualification =
    receipt.measurements.length > 0 &&
    receipt.budgetTelemetryValid &&
    !receipt.budgetStopped &&
    !receipt.hardBudgetExceeded
      ? "observed samples only; finite coverage"
      : "UNQUALIFIED measurement failure or stop";
  await attempt("final-ownership-checkpoint", () => {
    persist("cleanup-complete");
  });
  receipt.cleanupWindow.endedMonotonicNs = process.hrtime.bigint().toString();
  receipt.cleanupWindow.elapsedMs = performance.now() - cleanupStarted;
  receipt.cleanupWindow.exceeded = receipt.cleanupWindow.elapsedMs > 5000;
  if (receipt.cleanupWindow.exceeded) {
    cleanup.push({
      name: "global-cleanup-deadline",
      startedMonotonicNs: receipt.cleanupWindow.startedMonotonicNs,
      endedMonotonicNs: receipt.cleanupWindow.endedMonotonicNs,
      error: "Observed cleanup exceeded5000ms",
    });
    control.requestStop("cleanup-deadline");
    await attempt("global-deadline-checkpoint", () => persist("cleanup-deadline"));
  }
  if (diagnostic) {
    const expected = diagnostic === "sampler-throw" ? "sampler-error" : "cancelled";
    receipt.diagnosticPassed =
      control.reason?.kind === expected && !cleanup.some((entry) => entry.error) && !alive().length;
  }
  fs.writeFileSync(out + "/runner.json", JSON.stringify(receipt, null, 2) + "\n");
  if (qualificationFailed(receipt, cleanup)) process.exitCode = 1;
  if (diagnostic && receipt.diagnosticPassed) process.exitCode = 0;
  process.removeListener("SIGTERM", cancel);
  process.removeListener("SIGINT", cancel);
}

/** Snapshot only fixture ports and birth-matching known PIDs around finalization. */
function snapshotFinalization(context: FinalizationContext, phase: string) {
  const ports = snapshotPublishedPorts(
    readPublishedPorts(context.out + "/runtime-context.json"),
    context.receipt.portOwnerAdmissions ?? [],
  );
  (context.receipt.finalizationSnapshots ??= []).push({
    phase,
    atMonotonicNs: process.hrtime.bigint().toString(),
    ports,
  });
  context.persist("finalization-snapshot");
}

/** Invalid telemetry or any cleanup error keeps the terminal result failed. */
function qualificationFailed(receipt: RuntimeReceipt, cleanup: CleanupReceipt[]) {
  return (
    receipt.exitCode !== 0 ||
    receipt.budgetStopped ||
    receipt.budgetTelemetryValid === false ||
    cleanup.some((entry) => entry.error)
  );
}
