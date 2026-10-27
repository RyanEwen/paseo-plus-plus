/** A timer or signal records one stop request; the awaited owner performs cleanup.
 * Callbacks never throw into Node's event loop. No global exception handler hides
 * unrelated errors, and a failed sample cannot become a budget qualification.
 */
export function createRuntimeControl() {
  let reason: { kind: string; error?: unknown } | undefined;
  let resolveStop!: (value: { kind: string; error?: unknown }) => void;
  const stopped = new Promise<{ kind: string; error?: unknown }>((resolve) => {
    resolveStop = resolve;
  });
  function requestStop(kind: string, error?: unknown) {
    if (reason) return;
    reason = { kind, error };
    resolveStop(reason);
  }
  function throwIfStopped() {
    if (reason) throw new Error(`Owned runtime stopped: ${reason.kind}`, { cause: reason.error });
  }
  function guard(kind: string, operation: () => void) {
    return () => {
      try {
        operation();
      } catch (error) {
        requestStop(kind, error);
      }
    };
  }
  /** Settles in the owning try/finally even if a child ignores cancellation. */
  async function waitForChild(child: import("node:child_process").ChildProcess) {
    let exit: (code: number | null, signal: NodeJS.Signals | null) => void;
    let error: (cause: Error) => void;
    const settled = new Promise<{
      kind: string;
      code?: number | null;
      signal?: NodeJS.Signals | null;
      error?: unknown;
    }>((resolve) => {
      exit = (code, signal) => resolve({ kind: "child-exit", code, signal });
      error = (cause) => resolve({ kind: "child-error", error: cause });
      child.once("exit", exit);
      child.once("error", error);
      if (child.exitCode !== null || child.signalCode !== null)
        exit(child.exitCode, child.signalCode);
    });
    try {
      const result = await Promise.race([settled, stopped]);
      throwIfStopped();
      if (result.kind === "child-error") throw result.error;
      if (result.kind !== "child-exit" || !("code" in result))
        throw new Error(`Unexpected child settlement: ${result.kind}`);
      return { code: result.code ?? null, signal: result.signal ?? null };
    } finally {
      child.removeListener("exit", exit!);
      // Cancellation may beat a spawn error. Retain its nonthrowing listener
      // through owned teardown rather than exposing an unhandled error event.
      if (child.exitCode !== null || child.signalCode !== null)
        child.removeListener("error", error!);
      else child.once("close", () => child.removeListener("error", error!));
    }
  }
  return {
    requestStop,
    throwIfStopped,
    guard,
    waitForChild,
    get reason() {
      return reason;
    },
  };
}
