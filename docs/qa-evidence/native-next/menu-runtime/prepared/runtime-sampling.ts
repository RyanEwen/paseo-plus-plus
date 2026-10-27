export interface SamplingState {
  launched: number;
  coalescedTicks: number;
  pending: boolean;
  closed: boolean;
  lastOutcome?: "completed" | "failed";
}

/** One in-flight sample, no queued ticks and no last-value success substitution.
 * All failures enter the existing stop authority before the promise settles.
 * Cancellation stops new work; finalization awaits settlement after birth teardown.
 */
export function createSingleFlightSampler(
  sample: (signal: AbortSignal) => Promise<void>,
  onFailure: (error: unknown) => void,
) {
  const controller = new AbortController();
  const state: SamplingState = { launched: 0, coalescedTicks: 0, pending: false, closed: false };
  let pending: Promise<void> | undefined;
  function sampleNow(): Promise<void> {
    if (state.closed) return Promise.reject(new Error("Sampler already cancelled"));
    if (pending) return pending;
    state.pending = true;
    state.launched++;
    pending = Promise.resolve().then(async () => {
      try {
        controller.signal.throwIfAborted();
        await sample(controller.signal);
        controller.signal.throwIfAborted();
        state.lastOutcome = "completed";
      } catch (error) {
        state.lastOutcome = "failed";
        onFailure(error);
        throw error;
      } finally {
        state.pending = false;
        pending = undefined;
      }
    });
    return pending;
  }
  function tick() {
    if (state.closed) return;
    if (pending) {
      state.coalescedTicks++;
      return;
    }
    // Failure already reached onFailure; this catch owns the timer's promise.
    void sampleNow().catch(() => {});
  }
  function cancel() {
    state.closed = true;
    controller.abort(new Error("Sampler cancelled for owned teardown"));
  }
  async function settle() {
    // The original error has already been recorded by onFailure. This is only
    // a retirement barrier and cannot convert the run or its telemetry to PASS.
    await pending?.catch(() => {});
  }
  return { state, sampleNow, tick, cancel, settle };
}
