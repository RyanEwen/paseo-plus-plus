import { AsyncLocalStorage } from "node:async_hooks";
import fs from "node:fs";
import path from "node:path";
import { performance } from "node:perf_hooks";

const current = new AsyncLocalStorage();
let nextScope = 0;
let receiptDirectory;

/** A timed-out remote mutation may still run. Only owned-process teardown is safe. */
export class FixtureHandoffError extends Error {
  constructor(message, cause) {
    super(message, { cause });
    this.requiresOwnedTeardown = true;
  }
}

/** Preserve the first error while allowing the existing runner to choose teardown. */
export function needsOwnedFixtureTeardown(error) {
  return error?.requiresOwnedTeardown === true;
}

/** Append bounded, fsynced operation metadata without arguments, replies or credentials. */
function appendOperation(directory, event) {
  const file = path.join(directory, "native-pane-operations.jsonl");
  const line = JSON.stringify({ ...event, monotonicNs: process.hrtime.bigint().toString() }) + "\n";
  const bytes = fs.existsSync(file) ? fs.statSync(file).size : 0;
  if (bytes + Buffer.byteLength(line) > 512 * 1024)
    throw new Error("Fixture operation journal budget exceeded");
  const descriptor = fs.openSync(file, "a", 0o600);
  try {
    fs.writeFileSync(descriptor, line);
    fs.fsyncSync(descriptor);
  } finally {
    fs.closeSync(descriptor);
  }
}

/** Create one finite scope. AsyncLocalStorage keeps abandoned continuations in
 * their original aborted scope rather than giving them a later cleanup scope.
 * Cancellation stops further dispatch; it does not cancel an Electron operation.
 */
function createScope({ name, artifactDir, timeoutMs, signal }) {
  if (!Number.isFinite(timeoutMs) || timeoutMs <= 0)
    throw new Error("Finite fixture deadline required");
  const controller = new AbortController();
  const deadline = performance.now() + timeoutMs;
  const scopeId = `${++nextScope}:${name}`;
  let sequence = 0;
  let pendingMutations = 0;
  const record = (event) => appendOperation(artifactDir, { scopeId, ...event });
  const abort = (cause) => {
    if (controller.signal.aborted) return;
    const error =
      pendingMutations > 0
        ? new FixtureHandoffError(`Unknown remote outcome in ${scopeId}`, cause)
        : new Error(`Fixture operation stopped: ${scopeId}`, { cause });
    controller.abort(error);
  };
  const timer = setTimeout(() => abort(new Error("Fixture deadline expired")), timeoutMs);
  const cancelled = () => abort(signal.reason);
  signal?.addEventListener("abort", cancelled, { once: true });
  if (signal?.aborted) cancelled();
  const check = () => {
    if (performance.now() >= deadline) abort(new Error("Fixture deadline expired"));
    controller.signal.throwIfAborted();
  };
  const remaining = (maximum = Infinity) => {
    check();
    return Math.max(1, Math.floor(Math.min(maximum, deadline - performance.now())));
  };
  const wait = async (operation) => {
    check();
    let onAbort;
    const cancelledWait = new Promise((_resolve, reject) => {
      onAbort = () => reject(controller.signal.reason);
      controller.signal.addEventListener("abort", onAbort, { once: true });
    });
    try {
      const result = await Promise.race([Promise.resolve().then(operation), cancelledWait]);
      check();
      return result;
    } finally {
      controller.signal.removeEventListener("abort", onAbort);
    }
  };
  return {
    signal: controller.signal,
    check,
    remaining,
    record,
    abort,
    wait,
    async step(operationName, operation, { mutating = false, maxMs = Infinity } = {}) {
      check();
      const id = `${scopeId}/${++sequence}:${operationName}`;
      record({ id, state: "started", mutating });
      if (mutating) pendingMutations++;
      const stepTimer = Number.isFinite(maxMs)
        ? setTimeout(() => abort(new Error(`Fixture await deadline: ${id}`)), remaining(maxMs))
        : undefined;
      try {
        const result = await wait(() => {
          check();
          return operation({ signal: controller.signal, timeout: remaining(maxMs), check });
        });
        record({ id, state: "completed", mutating });
        return result;
      } catch (error) {
        const failure =
          mutating && !needsOwnedFixtureTeardown(error)
            ? new FixtureHandoffError(`Mutation outcome is not acknowledged: ${id}`, error)
            : error;
        try {
          record({
            id,
            state: "failed",
            mutating,
            error: String(failure).slice(0, 2048),
            unknownOutcome: needsOwnedFixtureTeardown(failure),
          });
        } catch (metadataError) {
          if (needsOwnedFixtureTeardown(failure)) {
            throw new FixtureHandoffError(
              "Unknown mutation and failed receipt publication",
              new AggregateError([failure, metadataError], "Fixture operation errors", {
                cause: failure,
              }),
            );
          }
          throw metadataError;
        }
        throw failure;
      } finally {
        clearTimeout(stepTimer);
        if (mutating) pendingMutations--;
      }
    },
    dispose() {
      clearTimeout(timer);
      signal?.removeEventListener("abort", cancelled);
    },
  };
}

/** Run a stage/cleanup within its existing time budget, with an abortable context. */
export async function runFixtureScope(options, operation) {
  receiptDirectory = options.artifactDir;
  const parent = current.getStore();
  const signal =
    parent && options.signal
      ? AbortSignal.any([parent.signal, options.signal])
      : (parent?.signal ?? options.signal);
  const timeoutMs = parent ? parent.remaining(options.timeoutMs) : options.timeoutMs;
  const scope = createScope({ ...options, signal, timeoutMs });
  try {
    return await current.run(scope, () => scope.wait(() => operation(scope)));
  } finally {
    // Even a late continuation after a successful body must not dispatch again.
    scope.abort(new Error("Fixture scope ended"));
    scope.dispose();
  }
}

/** Label and bound an actual await. The callback receives the remaining timeout
 * and signal for APIs supporting cancellation. Every result is checked again
 * before the caller can dispatch a dependent input or mutation.
 */
export async function fixtureStep(name, operation, options) {
  const scope = current.getStore();
  if (scope) return scope.step(name, operation, options);
  if (!receiptDirectory) throw new Error("Fixture receipt directory is not admitted");
  return runFixtureScope(
    { name: `standalone-${name}`, artifactDir: receiptDirectory, timeoutMs: 5000 },
    () => fixtureStep(name, operation, options),
  );
}

/** Check the current continuation immediately before a synchronous side effect. */
export function checkFixtureOperation() {
  current.getStore()?.check();
}

/** Give local UI cleanup one finite budget, then hand unknown outcomes to the
 * existing process owner. The caller publishes each completed attempt at once.
 * A remote mutation already lacking acknowledgement forbids further UI commands.
 */
export async function runFiniteFixtureCleanup(
  { artifactDir, primaryError, onProgress, timeoutMs = 5000 },
  operations,
) {
  if (!Number.isFinite(timeoutMs) || timeoutMs <= 0 || timeoutMs > 5000)
    throw new Error("Finite cleanup budget must not exceed5000ms");
  const completed = [];
  if (needsOwnedFixtureTeardown(primaryError)) {
    onProgress([
      { name: "owned-process-handoff", reason: "Unknown mutation outcome; no further UI requests" },
    ]);
    throw new FixtureHandoffError("Fixture requires owned process teardown", primaryError);
  }
  try {
    return await runFixtureScope(
      { name: "menu-local-cleanup", artifactDir, timeoutMs },
      async () => {
        for (const { name, operation } of operations) {
          try {
            const result = await fixtureStep(name, operation);
            completed.push({ name, result });
          } catch (error) {
            completed.push({ name, error: String(error).slice(0, 2048) });
            onProgress(completed);
            throw error;
          }
          onProgress(completed);
        }
        return completed;
      },
    );
  } catch (error) {
    throw new FixtureHandoffError("Finite local cleanup needs owned process teardown", error);
  }
}
