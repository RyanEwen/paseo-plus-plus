import assert from "node:assert/strict";
import { execFileSync, spawn, type ChildProcess } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { collectAllocatedBytes } from "./runtime-disk.ts";
import { parseAllocatedResult } from "./runtime-disk-output.ts";
import { readOwnershipJournal } from "./runtime-journal-reader.ts";
import { createSingleFlightSampler } from "./runtime-sampling.ts";
import type { createMonitorTimings } from "./runtime-timing.ts";
import type { AcceptedAllocationRace, ProcessIdentity, RuntimeContext } from "./runtime-types.ts";

/** Spawn only an owned control process; no fixture/application launch or display. */
function syntheticCollector(source: string) {
  return spawn(process.execPath, ["-e", source], {
    detached: true,
    stdio: ["ignore", "pipe", "pipe"],
  });
}

/** Wait for this child's actual ready byte, not a speculative sleep or focus repair. */
function readyChild(child: ChildProcess) {
  return new Promise<void>((resolve, reject) => {
    const finish = (error?: Error) => {
      clearTimeout(timer);
      child.stdout?.removeListener("data", ready);
      child.removeListener("close", prematureClose);
      if (error) reject(error);
      else resolve();
    };
    const ready = () => finish();
    const prematureClose = () => finish(new Error("Held collector closed before ready"));
    const timer = setTimeout(() => finish(new Error("Held collector readiness timeout")), 1000);
    child.stdout?.once("data", ready);
    child.once("close", prematureClose);
  });
}

interface ProbeCollectors {
  collect(directories: string[], signal?: AbortSignal): Promise<number>;
  track(child: ChildProcess): ProcessIdentity;
  timings: ReturnType<typeof createMonitorTimings>;
  recordAcceptedRace(evidence: AcceptedAllocationRace): void;
}

/** Compare real allocated bytes against the unchanged reference over disposable roots. */
async function verifyAllocationParity(directory: string, { collect }: ProbeCollectors) {
  const source = path.join(directory, "source");
  const cache = path.join(directory, "cache");
  const evidence = path.join(directory, "evidence");
  for (const name of [source, cache, evidence]) fs.mkdirSync(name, { recursive: true });
  const roots = [source, cache, evidence];
  // Reference execution is confined to tiny disposable data and never used by
  // the normal monitor. Keep the exact old argv and allocated-byte sum.
  const reference = (directories: string[]) =>
    execFileSync("du", ["-s", "-B1", ...directories], { encoding: "utf8", timeout: 3000 })
      .trim()
      .split("\n")
      .reduce((sum, row) => sum + Number(row.split(/\s+/)[0]), 0);
  const baseline = await collect(roots);
  assert.equal(baseline, reference(roots));
  const file = path.join(source, "data");
  fs.writeFileSync(file, Buffer.alloc(256 * 1024, 37));
  fs.linkSync(file, path.join(cache, "same-inode"));
  const sparse = path.join(cache, "sparse");
  const descriptor = fs.openSync(sparse, "w");
  try {
    fs.ftruncateSync(descriptor, 8 * 1024 * 1024);
  } finally {
    fs.closeSync(descriptor);
  }
  const outside = path.join(directory, "outside");
  fs.writeFileSync(outside, Buffer.alloc(1024 * 1024, 21));
  fs.symlinkSync(outside, path.join(evidence, "unfollowed"));
  const grown = await collect(roots);
  assert.equal(grown, reference(roots));
  assert.ok(grown > baseline, "new source bytes must remain counted");
  assert.equal(fs.statSync(file).ino, fs.statSync(path.join(cache, "same-inode")).ino);
  assert.ok(fs.statSync(sparse).blocks * 512 < fs.statSync(sparse).size);

  return { roots, baseline, grown, reference: reference(roots) };
}

/** Require a real collector timeout and labelled synthetic exit/output failures. */
async function verifyCollectorFailures(roots: string[], { track, timings }: ProbeCollectors) {
  const failures: string[] = [];
  const expectedFailure = async (label: string, launch: () => ChildProcess, pattern: RegExp) => {
    await assert.rejects(
      collectAllocatedBytes(roots, new AbortController().signal, { track, timings, launch }),
      pattern,
    );
    failures.push(label);
  };
  await expectedFailure(
    "synthetic nonzero",
    () => syntheticCollector("process.exit(7)"),
    /du failed: code=7/,
  );
  await expectedFailure(
    "synthetic malformed",
    () => syntheticCollector("process.stdout.write('broken')"),
    /Malformed du output/,
  );
  await expectedFailure(
    "actual three-second timeout",
    () => syntheticCollector("setInterval(() => {}, 1000)"),
    /Collector exceeded3000ms/,
  );

  await expectedFailure(
    "synthetic permission output, not an OS permission observation",
    () =>
      syntheticCollector(
        "process.stderr.write('Permission denied (synthetic)');process.exitCode=1",
      ),
    /du failed: code=1.*Permission denied/,
  );

  return failures;
}

/** A held collector must not block cancellation, launch a backlog or reuse old success. */
async function verifySingleFlight(
  context: RuntimeContext,
  roots: string[],
  collectors: ProbeCollectors,
) {
  const { resources } = context;
  const { track, timings, collect } = collectors;
  let held: ChildProcess | undefined;
  let ready: Promise<void> | undefined;
  let calls = 0;
  const rejected: unknown[] = [];
  const single = createSingleFlightSampler(
    async (signal) => {
      calls++;
      if (calls === 1) {
        await collect(roots, signal);
        return;
      }
      await collectAllocatedBytes(roots, signal, {
        track,
        timings,
        launch: () => {
          held = syntheticCollector("process.stdout.write('ready');setInterval(() => {}, 1000)");
          ready = readyChild(held);
          return held;
        },
      });
    },
    (error) => rejected.push(error),
  );
  try {
    await single.sampleNow();
    const pending = single.sampleNow();
    const pendingOutcome = pending.then(
      () => ({ succeeded: true, error: undefined }),
      (error: unknown) => ({ succeeded: false, error }),
    );
    // sampleNow starts in a microtask; let its launch run before inspecting ready.
    await Promise.resolve();
    if (!ready || !held) throw new Error("Held collector was not launched");
    await ready;
    let settled = false;
    void pending.then(
      () => {
        settled = true;
        return true;
      },
      () => {
        settled = true;
        return true;
      },
    );
    single.tick();
    single.tick();
    single.tick();
    assert.equal(calls, 2);
    assert.equal(single.state.coalescedTicks, 3);
    assert.equal(settled, false, "prior sample cannot settle the pending scan");
    const cancelledAt = process.hrtime.bigint().toString();
    single.cancel();
    const outcome = await pendingOutcome;
    assert.equal(outcome.succeeded, false);
    assert.match(String(outcome.error), /Sampler cancelled for owned teardown/);
    await single.settle();
    assert.equal(single.state.lastOutcome, "failed");
    assert.equal(single.state.pending, false);
    assert.equal(rejected.length, 1);
    single.tick();
    await assert.rejects(single.sampleNow(), /Sampler already cancelled/);
    assert.equal(calls, 2, "no queued or post-cancellation collector");
    const lifecycle = resources.trackedChildren.find((entry) => entry.child === held)?.lifecycle;
    assert.ok(lifecycle?.exit && lifecycle.close, "actual exit and close required");
    assert.ok(BigInt(lifecycle.close.atMonotonicNs) >= BigInt(cancelledAt));
    const result = {
      singleFlight: { ...single.state },
      cancelledAtMonotonicNs: cancelledAt,
      actualHeldLifecycle: lifecycle,
      scope:
        "Actual owned files/du/children and synthetic fault output only; no GUI or native menu proof",
    };
    return result;
  } finally {
    single.cancel();
    // Common birth-fenced cleanup remains the fallback if retirement fails.
    await single.settle();
  }
}

/** Focused parser/integration branch in the existing collector probe. All fault
 * text is synthetic; no permission/vanishing-filesystem observation is claimed.
 */
async function verifyCollectorOutputPolicy(context: RuntimeContext, collectors: ProbeCollectors) {
  const directory = path.join(context.resources.runtimeRoot, "collector-output-probe");
  fs.mkdirSync(directory);
  const roots = [directory];
  const total = `12288\t${directory}\n`;
  const owned = `du: cannot access '${directory}/node-cache/retired': No such file or directory\n`;
  const parse = (
    code: number | null,
    stdout: string,
    stderr: string,
    signal: NodeJS.Signals | null = null,
  ) => parseAllocatedResult(code, signal, stdout, stderr, roots);
  assert.deepEqual(parse(0, total, ""), { bytes: 12288, vanishedPaths: [] });
  assert.deepEqual(parse(1, total, owned), {
    bytes: 12288,
    vanishedPaths: [directory + "/node-cache/retired"],
  });
  const rejected: string[] = [];
  for (const [label, code, stdout, stderr, signal] of [
    ["missing total", 1, "", owned, null],
    ["duplicate total", 1, total + total, owned, null],
    ["wrong root", 1, total.replace(directory, directory + "-sibling"), owned, null],
    ["malformed numeric", 0, total.replace("12288", "bytes"), "", null],
    ["unsafe numeric", 0, total.replace("12288", "9007199254740992"), "", null],
    ["permission", 1, total, owned.replace("No such file or directory", "Permission denied"), null],
    ["I/O", 1, total, "du: read error: Input/output error\n", null],
    ["foreign", 1, total, owned.replace(directory, "/foreign"), null],
    ["sibling", 1, total, owned.replace(directory, directory + "-sibling"), null],
    ["missing root diagnostic", 1, total, owned.replace("/node-cache/retired", ""), null],
    ["traversal", 1, total, owned.replace("/node-cache/retired", "/../foreign"), null],
    ["mixed error", 1, total, owned + "du: read error: Input/output error\n", null],
    ["unknown exit", 7, total, owned, null],
    ["signal", null, total, owned, "SIGTERM"],
    ["success with diagnostic", 0, total, owned, null],
    ["exit1 unexplained", 1, total, "", null],
  ] as const) {
    assert.throws(() => parse(code, stdout, stderr, signal), Error);
    rejected.push(label);
  }
  const multi = [directory, directory + "-other"];
  assert.equal(
    parseAllocatedResult(1, null, total + `8192\t${multi[1]}\n`, owned, multi).bytes,
    20480,
  );
  assert.throws(() => parseAllocatedResult(1, null, total, owned, multi), /Malformed du output/);
  const { track, timings, recordAcceptedRace } = collectors;
  let published = 0;
  const record = (evidence: AcceptedAllocationRace) => {
    recordAcceptedRace(evidence);
    published++;
  };
  const emit = (code: number, stderr: string) =>
    syntheticCollector(
      `process.stdout.write(${JSON.stringify(total)});process.stderr.write(${JSON.stringify(stderr)});process.exitCode=${code}`,
    );
  const bytes = await collectAllocatedBytes(roots, new AbortController().signal, {
    track,
    timings,
    recordAcceptedRace: record,
    launch: () => emit(1, owned),
  });
  assert.equal(bytes, 12288, "complete allocated totals are not discounted");
  assert.equal(published, 1);
  const accepted = context.receipt.acceptedAllocationRaces?.at(-1);
  assert.ok(accepted);
  assert.equal(accepted.stdout, total);
  assert.equal(accepted.stderr, owned);
  assert.equal(accepted.exitCode, 1);
  assert.deepEqual(accepted.requestedRoots, roots);
  assert.deepEqual(accepted.vanishedPaths, [directory + "/node-cache/retired"]);
  assert.equal(accepted.allocatedBytes, bytes);
  const lifecycle = context.receipt.childLifecycles.find(
    (child) =>
      child.identity.pid === accepted.identity.pid &&
      child.identity.birth === accepted.identity.birth,
  );
  assert.equal(lifecycle?.close?.code, 1);
  const journal = readOwnershipJournal(
    fs.readFileSync(path.join(context.out, "ownership-events.jsonl"), "utf8"),
  );
  const event = journal.events.find((row) => row.kind === "allocation-race");
  assert.ok(event);
  assert.deepEqual(event.value, {
    ...accepted,
    identity: `birth:${accepted.identity.pid}/${accepted.identity.birth}`,
  });
  await collectAllocatedBytes(roots, new AbortController().signal, {
    track,
    timings,
    recordAcceptedRace: record,
    launch: () => emit(0, ""),
  });
  await assert.rejects(
    collectAllocatedBytes(roots, new AbortController().signal, {
      track,
      timings,
      recordAcceptedRace: record,
      launch: () => emit(1, owned.replace("No such file or directory", "Permission denied")),
    }),
    /du failed: code=1/,
  );
  assert.equal(published, 1, "no publication for exit0 or rejected output");
  let publicationTelemetryValid = true;
  const publicationSampler = createSingleFlightSampler(
    (signal) =>
      collectAllocatedBytes(roots, signal, {
        track,
        timings,
        launch: () => emit(1, owned),
        recordAcceptedRace: () => {
          throw new Error("Controlled publication failure");
        },
      }).then(() => undefined),
    () => {
      publicationTelemetryValid = false;
    },
  );
  await assert.rejects(publicationSampler.sampleNow(), /Controlled publication failure/);
  assert.equal(publicationTelemetryValid, false);
  assert.equal(publicationSampler.state.lastOutcome, "failed");
  await publicationSampler.settle();
  publicationSampler.cancel();
  let missingRootLaunches = 0;
  await assert.rejects(
    collectAllocatedBytes([directory + "/absent"], new AbortController().signal, {
      track,
      timings,
      launch: () => {
        missingRootLaunches++;
        return syntheticCollector("process.exit(0)");
      },
    }),
    { code: "ENOENT" },
  );
  assert.equal(missingRootLaunches, 0);
  return {
    acceptedTotals: [12288, 20480],
    rejected,
    integratedExit1Bytes: bytes,
    missingRootLaunches,
    published,
    publicationTelemetryValid,
    scope:
      "Synthetic output policy plus actual owned child exit/close; not native GUI or real permission/vanish proof",
  };
}

/** Exercise only owned files/processes through the existing controlled entrypoint.
 * Source-baseline growth uses a real disposable directory. The qualified app
 * stage stays fixed; actual child/port retirement is checked by common cleanup.
 */
export async function verifyAsyncSampling(
  context: RuntimeContext,
  timings: ReturnType<typeof createMonitorTimings>,
  outputOnly = false,
) {
  const { resources } = context;
  const track = (child: ChildProcess) => {
    context.trackChild(child, "controlled-disk-collector");
    const known = resources.trackedChildren.find((entry) => entry.child === child)?.lifecycle
      .identity;
    if (!known) throw new Error("Controlled collector birth missing");
    return known;
  };
  const recordAcceptedRace = (evidence: AcceptedAllocationRace) => {
    (context.receipt.acceptedAllocationRaces ??= []).push(evidence);
    context.persist("accepted-allocation-race");
  };
  const collectors = {
    track,
    recordAcceptedRace,
    timings,
    collect: (directories: string[], signal = new AbortController().signal) =>
      collectAllocatedBytes(directories, signal, { track, timings, recordAcceptedRace }),
  };
  if (outputOnly) {
    const result = await verifyCollectorOutputPolicy(context, collectors);
    context.receipt.asyncSamplingProbe = result;
    context.persist("collector-output-controls-complete");
    return result;
  }
  const directory = path.join(resources.runtimeRoot, "allocation-probe");
  const parity = await verifyAllocationParity(directory, collectors);
  const failures = await verifyCollectorFailures(parity.roots, collectors);
  const singleFlight = await verifySingleFlight(context, parity.roots, collectors);
  const result = { parity, failures, singleFlight };
  context.receipt.asyncSamplingProbe = result;
  context.persist("async-sampler-controls-complete");
  return result;
}
