import { performance } from "node:perf_hooks";

export type MonitorTimingName =
  | "collector"
  | "observer"
  | "checkpoint"
  | "event-loop"
  | "snapshot"
  | "journal-append";

export interface MonitorTiming {
  count: number;
  totalMs: number;
  maxMs: number;
  recent: { startedMonotonicNs: string; endedMonotonicNs: string; elapsedMs: number }[];
}

/** Keep bounded timing evidence, without adding I/O or another periodic observer. */
export function createMonitorTimings() {
  const summaries: Partial<Record<MonitorTimingName, MonitorTiming>> = {};
  function record(name: MonitorTimingName, started: bigint, ended: bigint) {
    const elapsedMs = Number(ended - started) / 1e6;
    const summary = (summaries[name] ??= { count: 0, totalMs: 0, maxMs: 0, recent: [] });
    summary.count++;
    summary.totalMs += elapsedMs;
    summary.maxMs = Math.max(summary.maxMs, elapsedMs);
    summary.recent.push({
      startedMonotonicNs: started.toString(),
      endedMonotonicNs: ended.toString(),
      elapsedMs,
    });
    if (summary.recent.length > 16) summary.recent.shift();
  }
  function measure<T>(name: MonitorTimingName, operation: () => T): T {
    const started = process.hrtime.bigint();
    try {
      return operation();
    } finally {
      record(name, started, process.hrtime.bigint());
    }
  }
  /** Scheduling lateness includes all supervisor work, not just event-loop CPU cost. */
  function observeEvery(intervalMs: number, operation: () => void) {
    let due = performance.now() + intervalMs;
    return () => {
      const now = performance.now();
      const ended = process.hrtime.bigint();
      const lateNs = BigInt(Math.round(Math.max(0, now - due) * 1e6));
      record("event-loop", ended - lateNs, ended);
      due = now + intervalMs;
      measure("observer", operation);
    };
  }
  return { summaries, record, measure, observeEvery };
}
