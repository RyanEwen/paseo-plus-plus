import { spawn, type ChildProcess } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { parseAllocatedResult } from "./runtime-disk-output.ts";
import { observeProcessIdentity } from "./runtime-process.ts";
import type { AcceptedAllocationRace, ProcessIdentity } from "./runtime-types.ts";
import type { createMonitorTimings } from "./runtime-timing.ts";

interface CollectorOptions {
  track(child: ChildProcess): ProcessIdentity;
  timings: ReturnType<typeof createMonitorTimings>;
  /** Must synchronously publish through the caller's bounded journal authority.
   * Publication failure invalidates the sample, even when totals are complete.
   */
  recordAcceptedRace?(evidence: AcceptedAllocationRace): void;
  /** Controlled fixture seam only; native collection always uses the default du. */
  launch?(directories: string[]): ChildProcess;
}

/** Preserve GNU du's existing no-symlink-following, allocated-byte invocation. */
function launchDu(directories: string[]) {
  return spawn("du", ["-P", "-s", "-B1", "--", ...directories], {
    env: { ...process.env, LC_ALL: "C" },
    detached: true,
    stdio: ["ignore", "pipe", "pipe"],
  });
}

/** Root admission never silently omits missing or aliased requested directories. */
function assertAllocationRoots(directories: string[]) {
  // A missing root invalidates this scan; never silently omit its allocation.
  if (!directories.length || new Set(directories).size !== directories.length)
    throw new Error("Allocation roots required");
  for (const directory of directories) {
    if (!path.isAbsolute(directory) || path.normalize(directory) !== directory || directory === "/")
      throw new Error("Normalized allocation root required");
    if (!fs.lstatSync(directory).isDirectory())
      throw new Error("Physical allocation root required");
  }
}

/** Journal publication is part of the same collector deadline and acceptance. */
function acceptAllocationOutput({
  result,
  output,
  errorOutput,
  directories,
  expected,
  options,
  signal,
  started,
}: {
  result: { code: number | null; signal: NodeJS.Signals | null };
  output: string;
  errorOutput: string;
  directories: string[];
  expected: ProcessIdentity | undefined;
  options: CollectorOptions;
  signal: AbortSignal;
  started: bigint;
}) {
  const parsed = parseAllocatedResult(result.code, result.signal, output, errorOutput, directories);
  if (parsed.vanishedPaths.length) {
    if (!expected || !options.recordAcceptedRace)
      throw new Error("Accepted allocation race publication unavailable");
    options.recordAcceptedRace({
      identity: expected,
      observedMonotonicNs: process.hrtime.bigint().toString(),
      exitCode: result.code,
      signal: result.signal,
      stdout: output,
      stderr: errorOutput,
      requestedRoots: [...directories],
      vanishedPaths: parsed.vanishedPaths,
      allocatedBytes: parsed.bytes,
    });
    signal.throwIfAborted();
    if (Number(process.hrtime.bigint() - started) / 1e6 >= 3000)
      throw new Error("Collector exceeded3000ms");
  }
  return parsed.bytes;
}

/** Collect one complete allocation without blocking the supervisor event loop.
 * Cancellation/deadline invalidates the result and retires only the admitted
 * collector birth. Settlement always waits for its actual Node close event.
 */
export async function collectAllocatedBytes(
  directories: string[],
  signal: AbortSignal,
  options: CollectorOptions,
): Promise<number> {
  signal.throwIfAborted();
  assertAllocationRoots(directories);
  const started = process.hrtime.bigint();
  let child: ChildProcess | undefined;
  let expected: ProcessIdentity | undefined;
  let failure: unknown;
  let output = "";
  let errorOutput = "";
  let timer: ReturnType<typeof setTimeout> | undefined;
  let onAbort: (() => void) | undefined;
  try {
    child = (options.launch ?? launchDu)(directories);
    const collector = child;
    const closed = new Promise<{ code: number | null; signal: NodeJS.Signals | null }>(
      (resolve) => {
        collector.once("error", (error) => {
          failure ??= error;
        });
        collector.once("close", (code, closeSignal) => resolve({ code, signal: closeSignal }));
      },
    );
    /** Never signal a changed/unreadable birth. Common finalization retains authority. */
    const retire = (cause: unknown) => {
      failure ??= cause;
      if (!expected || collector.exitCode !== null || collector.signalCode !== null) return;
      const observation = observeProcessIdentity(expected.pid);
      if (observation.actual?.birth !== expected.birth) {
        failure = new AggregateError(
          [failure, observation.readError ?? new Error("Collector birth changed")],
          "Collector retirement identity unavailable",
          { cause: failure },
        );
        return;
      }
      if (observation.actual.state === "Z") return;
      try {
        if (!collector.kill("SIGKILL")) throw new Error("Collector signal was not delivered");
      } catch (error) {
        failure = new AggregateError([failure, error], "Collector retirement failed", {
          cause: error,
        });
      }
    };
    collector.stdout?.on("data", (chunk: Buffer) => {
      if (Buffer.byteLength(output) + chunk.length > 64 * 1024) {
        retire(new Error("Collector stdout bound exceeded"));
        return;
      }
      output += chunk.toString("utf8");
    });
    collector.stderr?.on("data", (chunk: Buffer) => {
      if (Buffer.byteLength(errorOutput) + chunk.length > 64 * 1024) {
        retire(new Error("Collector stderr bound exceeded"));
        return;
      }
      errorOutput += chunk.toString("utf8");
    });
    collector.stdout?.once("error", retire);
    collector.stderr?.once("error", retire);
    // Registration is synchronous and fsynced before the collector can be used.
    // If it throws, it has already retained the birth in the common live registry.
    expected = collector.pid ? observeProcessIdentity(collector.pid).actual : undefined;
    try {
      const registered = options.track(collector);
      if (expected && (registered.pid !== expected.pid || registered.birth !== expected.birth)) {
        throw new Error("Collector registration identity changed");
      }
      expected = registered;
    } catch (error) {
      retire(error);
    }
    onAbort = () => retire(signal.reason ?? new Error("Collector cancelled"));
    signal.addEventListener("abort", onAbort, { once: true });
    timer = setTimeout(
      () => retire(new Error("Collector exceeded3000ms")),
      Math.max(0, 3000 - Number(process.hrtime.bigint() - started) / 1e6),
    );
    if (signal.aborted) onAbort();
    const result = await closed;
    if (failure) throw failure;
    signal.throwIfAborted();
    // The measured deadline includes registration/publication and actual close.
    if (Number(process.hrtime.bigint() - started) / 1e6 >= 3000) {
      throw new Error("Collector exceeded3000ms");
    }
    return acceptAllocationOutput({
      result,
      output,
      errorOutput,
      directories,
      expected,
      options,
      signal,
      started,
    });
  } finally {
    clearTimeout(timer);
    if (onAbort) signal.removeEventListener("abort", onAbort);
    options.timings.record("collector", started, process.hrtime.bigint());
  }
}
