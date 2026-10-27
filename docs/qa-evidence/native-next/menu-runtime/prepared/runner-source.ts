/** Disposable wrapper adapted from receiver-admission/split-runtime/runner-source.ts.
 * The only test entrypoint remains the existing browser-tabs native-pane journey.
 * Launch only after a separate coordinator runtime grant for this frozen source.
 */
import fs from "node:fs";
import { assertFixtureRuntime } from "../../../../../packages/desktop/e2e/browser-fixture-git.mjs";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { readProcessIdentity as identity, trackChildLifecycle } from "./runtime-process.ts";
import { createOwnershipPersistence } from "./runtime-journal.ts";
import { verifyPrivateOutputs } from "./runtime-output-probe.ts";
import { verifyHistoricalReceipt } from "./runtime-receipt-probe.ts";
import { verifyPortOwnership } from "./runtime-port-probe.ts";
import { recordPublishedPortOwners } from "./runtime-port-admission.ts";
import { createRuntimeControl } from "./runtime-control.ts";
import { createLifecycleProbe } from "./runtime-probe.ts";
import { verifyGitContainment } from "./runtime-git-probe.ts";
import { runMetroWarmup } from "./runtime-metro.ts";
import { launchNativeFixture } from "./runtime-native.ts";
import { finalizeOwnedRuntime } from "./runtime-finalize.ts";
import { collectAllocatedBytes } from "./runtime-disk.ts";
import { createSingleFlightSampler } from "./runtime-sampling.ts";
import { readFrozenInputs, verifyFrozenInputs } from "./runtime-inputs.ts";
import { verifySupervisorCorrection } from "./runtime-journal-probe.ts";
import { createMonitorTimings } from "./runtime-timing.ts";
import { verifyAsyncSampling } from "./runtime-sampling-probe.ts";
import type {
  AcceptedAllocationRace,
  RuntimeMode,
  ProcessIdentity,
  RuntimeReceipt,
  RuntimeResources,
  RuntimeContext,
} from "./runtime-types.ts";

const owner = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../../../..");
const root = path.join(owner, ".dev/native-browser-menu-static");
const inputManifest = path.join(
  owner,
  ".dev/native-browser-x64-supervisor-correction/qualified/runtime-inputs.json",
);
const label = process.argv[2];
if (!label || !/^[a-z0-9-]{1,40}$/.test(label))
  throw new Error("One fresh evidence label required");
const requestedMode = process.argv[3] ?? "native";
if (
  requestedMode !== "native" &&
  requestedMode !== "sampler-throw" &&
  requestedMode !== "cancel" &&
  requestedMode !== "metro-only" &&
  requestedMode !== "git-containment" &&
  requestedMode !== "finite-operations" &&
  requestedMode !== "receipt-ownership" &&
  requestedMode !== "private-output" &&
  requestedMode !== "async-sampler"
) {
  throw new Error("Unknown runtime mode");
}
const mode: RuntimeMode = requestedMode;
const collectorOutputOnly = process.argv[4] === "collector-output";
const supervisorOnly = process.argv[4] === "supervisor";
if (process.argv[4] && ((!collectorOutputOnly && !supervisorOnly) || mode !== "async-sampler")) {
  throw new Error("Unexpected controlled probe selection");
}
const controlledMode = new Set([
  "git-containment",
  "finite-operations",
  "receipt-ownership",
  "private-output",
  "async-sampler",
]).has(mode);
const diagnostic = mode === "sampler-throw" || mode === "cancel" ? mode : undefined;
const out = path.join(owner, "docs/qa-evidence/native-next/menu-runtime", label);
let runtimeRoot = "";
const helper = path.resolve(
  owner,
  "../../paseo-plugins/paseo-shared-browser/server/virtual-display.ts",
);
const fixedInputRoot = path.join(owner, ".dev/native-browser-x64-runtime");
const toolRoot = path.join(fixedInputRoot, "tools");
const xlib = path.join(fixedInputRoot, "bin/x11-surface");
if (process.platform !== "linux" || process.arch !== "x64") {
  throw new Error("This QA admission requires native Linux x64");
}
const owned = new Map<number, ProcessIdentity>();
const groups = new Set<number>();
const resources: RuntimeResources = { runtimeRoot, descriptors: [], trackedChildren: [] };
const control = createRuntimeControl();
const timings = createMonitorTimings();
const receipt: RuntimeReceipt = {
  label,
  startedAtUtc: new Date().toISOString(),
  measurements: [],
  ownedBirths: [],
  childLifecycles: [],
  survivors: [],
  ports: [],
  monitorTimings: timings.summaries,
  budgetTelemetryValid: true,
};

const persistOwnership = createOwnershipPersistence(out, receipt, timings);

function remember(pid: number | undefined) {
  if (!pid) return;
  const current = identity(pid);
  if (!current) return;
  owned.set(pid, current);
  if (current.group === pid) groups.add(pid);
  persist("owned-process-created", true);
}
/** Keep real Node child exit/close events alongside the same birth-fenced registry. */
function trackChild(child: import("node:child_process").ChildProcess, role: string) {
  remember(child.pid);
  const known = child.pid ? owned.get(child.pid) : undefined;
  if (!known) throw new Error(`Child birth unavailable: ${role}`);
  resources.trackedChildren.push(
    trackChildLifecycle({
      child,
      known,
      role,
      receipt,
      control,
      persist: (phase) => persist(phase, true),
    }),
  );
}
/** Publication is part of acceptance; a journal/size error rejects the sample. */
function recordAcceptedRace(evidence: AcceptedAllocationRace) {
  (receipt.acceptedAllocationRaces ??= []).push(evidence);
  persist("accepted-allocation-race");
}
/** Include detached descendants while an observed parent birth or own session proves ownership. */
function observe() {
  const entries = fs
    .readdirSync("/proc")
    .filter((value) => /^\d+$/.test(value))
    .map(Number)
    .map(identity)
    .filter(Boolean);
  let changed = true;
  while (changed) {
    changed = false;
    for (const entry of entries) {
      if (!entry) continue;
      const parent = owned.get(entry.parent);
      const ownedSession =
        groups.has(entry.session) &&
        [...owned.values()].some(
          (known) => known?.session === entry.session && identity(known.pid)?.birth === known.birth,
        );
      const admitted = (parent && identity(parent.pid)?.birth === parent.birth) || ownedSession;
      if (admitted && !owned.has(entry.pid)) {
        owned.set(entry.pid, entry);
        persist("owned-descendant-observed", true);
        changed = true;
      }
    }
  }
}
function alive() {
  return [...owned.values()].filter(
    (entry) =>
      entry && identity(entry.pid)?.birth === entry.birth && identity(entry.pid)?.state !== "Z",
  );
}
function signalOwned(signal: NodeJS.Signals) {
  try {
    observe();
  } catch (error) {
    (receipt.cleanupObservationErrors ??= []).push(String(error).slice(0, 2048));
  }
  for (const entry of alive().filter((member) => member.pid !== resources.displayPid)) {
    try {
      process.kill(entry!.pid, signal);
    } catch {
      /* Already retired. */
    }
  }
}
/** Atomically publish recoverable ownership before the next resource launch.
 * Only nonsecret paths/identities are recorded. A write failure stops admission;
 * cleanup still has the in-memory identities and attempts every remaining step.
 */
function persist(phase: string, transitionsOnly = false) {
  receipt.phase = phase;
  receipt.ownedBirths = [...owned.values()];
  const stop = control.reason;
  if (stop)
    receipt.stop = {
      kind: stop.kind,
      error:
        stop.error instanceof Error ? stop.error.message.slice(0, 2048) : String(stop.error ?? ""),
    };
  timings.measure("checkpoint", () => persistOwnership(phase, transitionsOnly));
}
/** Preserve actual port allocation as soon as the existing runner publishes it.
 * That runner already writes runtime-context before launching daemon/Electron.
 */
function recordCreatedPorts() {
  const contextPath = path.join(out, "runtime-context.json");
  if (!fs.existsSync(contextPath)) return;
  if (!receipt.createdPorts) {
    const context = JSON.parse(fs.readFileSync(contextPath, "utf8"));
    receipt.createdPorts = Object.entries(context).filter(([key]) => key.endsWith("Port"));
    if (context.targetUrl)
      receipt.createdPorts.push(["targetPort", Number(new URL(context.targetUrl).port)]);
    persist("ports-created");
  }
  recordPublishedPortOwners({ out, receipt, persist });
}
/** Register each collector with the same durable birth and actual-child lifecycle. */
function trackCollector(child: import("node:child_process").ChildProcess): ProcessIdentity {
  trackChild(child, "disk-collector");
  const expected = resources.trackedChildren.find((entry) => entry.child === child)?.lifecycle
    .identity;
  if (!expected) throw new Error("Collector lifecycle identity unavailable");
  return expected;
}
function artifacts(directory: string): { pngBytes: number; pngCount: number; logBytes: number } {
  const result = { pngBytes: 0, pngCount: 0, logBytes: 0 };
  for (const entry of fs.readdirSync(directory, { withFileTypes: true })) {
    const name = path.join(directory, entry.name);
    if (entry.isSymbolicLink()) continue;
    const next = entry.isDirectory()
      ? artifacts(name)
      : {
          pngBytes: entry.name.endsWith(".png") ? fs.statSync(name).size : 0,
          pngCount: entry.name.endsWith(".png") ? 1 : 0,
          logBytes: /\.(log|txt|jsonl)$/.test(entry.name) ? fs.statSync(name).size : 0,
        };
    for (const key of ["pngBytes", "pngCount", "logBytes"] as const) result[key] += next[key];
  }
  return result;
}
/** Reject changed source/dist/immutable inputs before launch and record after teardown. */
async function verifyInputs(signal?: AbortSignal) {
  signal?.throwIfAborted();
  const entries = await readFrozenInputs(inputManifest);
  return verifyFrozenInputs(entries, {
    signal,
    recordWorkers: (workers) => {
      (receipt.inputVerificationWorkers ??= []).push(...workers);
    },
  });
}
/** Start observation before Metro admission, then use the existing awaited cleanup.
 * This branch launches only Expo and the unchanged warmMetro helper. A stopped
 * sampler, failed compile or failed identity fence can never become warmup success.
 */
async function qualifyMetroOnly(
  context: RuntimeContext,
  sampler: ReturnType<typeof createSingleFlightSampler>,
  recordPorts: () => void,
) {
  const { resources: metroResources, control: metroControl, receipt: metroReceipt } = context;
  const observeResources = () => {
    observe();
    recordPorts();
  };
  metroResources.observer = setInterval(
    metroControl.guard("observer-error", timings.observeEvery(100, observeResources)),
    100,
  );
  metroResources.monitor = setInterval(sampler.tick, 1000);
  // Leave teardown time within the separately admitted 180-second outer bound.
  metroResources.watchdog = setTimeout(() => metroControl.requestStop("deadline"), 170_000);
  await sampler.sampleNow();
  metroControl.throwIfStopped();
  await runMetroWarmup(context, recordPorts);
  await sampler.sampleNow();
  metroControl.throwIfStopped();
  if (metroReceipt.measurements.some((measurement) => measurement.pngCount !== 0)) {
    throw new Error("Metro-only mode unexpectedly produced PNG artifacts");
  }
  metroReceipt.exitCode = 0;
}

interface FiniteOperationsProbe {
  server: import("node:http").Server;
  verify(directory: string): Promise<unknown>;
  retire(): void;
}

/** Retire only controlled sockets; errors still fail and reach awaited finalization. */
function retireFiniteProbe(probe: FiniteOperationsProbe | undefined) {
  try {
    probe?.retire();
  } catch (error) {
    control.requestStop("finite-probe-retirement-error", error);
    process.exitCode = 1;
  }
}

/** Preserve first-stop identity and failed telemetry when setup or sampling rejects. */
function recordRunError(error: unknown) {
  control.requestStop("setup-error", error);
  receipt.error = String(error).slice(0, 2048);
  receipt.budgetTelemetryValid =
    receipt.budgetTelemetryValid !== false &&
    !["sampler-error", "observer-error"].includes(control.reason?.kind ?? "");
  process.exitCode = 1;
}

/** A configured base must pass the same physical-path/Git-ancestor guard.
 * The default keeps the existing controlled modes unchanged. mkdtemp creates
 * only a fresh owner-only child; later output admission still binds UID/mode/inode.
 */
function createPhysicalScratchRoot() {
  const base = process.env.PASEO_QA_RUNTIME_BASE;
  const prefix = base === undefined ? "/tmp/pnm-" : path.join(assertFixtureRuntime(base), "pnm-");
  return fs.mkdtempSync(prefix);
}

async function run() {
  if (fs.existsSync(out)) throw new Error("Fresh output/profile required; preserve prior attempts");
  receipt.inputsBefore = await verifyInputs();
  let baseline: number | undefined;
  receipt.immutableDependencyPolicy =
    "Symlinked leaves are not copied or counted as new growth; exact inputs are frozen separately";
  fs.mkdirSync(out, { recursive: true });
  persist("runtime-admission-initial");
  const sample = async (signal: AbortSignal) => {
    if (baseline === undefined) {
      baseline = await collectAllocatedBytes([root, fixedInputRoot], signal, {
        track: trackCollector,
        timings,
        recordAcceptedRace,
      });
      receipt.readOnlySourceAllocatedBaselineBytes = baseline;
      receipt.fixedInputAccounting = {
        stagedSource: root,
        fixedRuntime: fixedInputRoot,
        scope: "Both roots included in baseline and every sample",
      };
      persist("source-baseline-measured");
      return;
    }
    if (diagnostic === "sampler-throw")
      throw new Error("Controlled sampler failure, no browser/display launched");
    const total = await collectAllocatedBytes(
      [
        root,
        fixedInputRoot,
        out,
        ...(runtimeRoot ? [runtimeRoot] : []),
        ...(resources.authorityDirectory ? [resources.authorityDirectory] : []),
      ],
      signal,
      { track: trackCollector, timings, recordAcceptedRace },
    );
    signal.throwIfAborted();
    control.throwIfStopped();
    const growth = Math.max(0, total - baseline);
    const evidence = artifacts(out);
    receipt.measurements.push({
      atUtc: new Date().toISOString(),
      incrementalAllocatedBytes: growth,
      ...evidence,
    });
    receipt.peakIncrementalBytes = Math.max(receipt.peakIncrementalBytes ?? 0, growth);
    if (
      growth > 512 * 1024 * 1024 ||
      evidence.pngCount > 8 ||
      evidence.pngBytes > 64 * 1024 * 1024 ||
      evidence.logBytes > 4 * 1024 * 1024
    ) {
      receipt.budgetStopped = true;
      control.requestStop("budget");
    }
    if (growth >= 640 * 1024 * 1024) receipt.hardBudgetExceeded = true;
    persist("sample-complete");
  };
  const sampler = createSingleFlightSampler(sample, (error) => {
    receipt.budgetTelemetryValid = false;
    control.requestStop("sampler-error", error);
  });
  resources.sampling = sampler;
  receipt.sampling = sampler.state;
  let finiteProbe: FiniteOperationsProbe | undefined;
  const cancel = () => {
    receipt.cancelled = true;
    process.exitCode = 1;
    control.requestStop("cancelled");
    sampler.cancel();
  };
  const context: RuntimeContext = {
    root,
    out,
    helper,
    toolRoot,
    xlib,
    receipt,
    resources,
    control,
    remember,
    trackChild,
    persist,
  };
  process.on("SIGTERM", cancel);
  process.on("SIGINT", cancel);
  try {
    await sampler.sampleNow();
    control.throwIfStopped();
    runtimeRoot = createPhysicalScratchRoot();
    resources.runtimeRoot = runtimeRoot;
    resources.shortRoot = runtimeRoot;
    const directory = fs.lstatSync(runtimeRoot);
    resources.runtimeDirectoryIdentity = { dev: directory.dev, ino: directory.ino };
    receipt.runtimeRoot = runtimeRoot;
    receipt.shortAlias = null;
    receipt.runtimeLayout = "physical-short-directory";
    receipt.runtimeDirectoryIdentity = resources.runtimeDirectoryIdentity;
    receipt.diagnostic = diagnostic ?? null;
    receipt.mode = mode;
    persist("runtime-directories-created");
    if (mode === "metro-only") {
      await qualifyMetroOnly(context, sampler, recordCreatedPorts);
      return;
    }
    if (mode === "finite-operations") {
      const module = await import(
        pathToFileURL(path.join(root, "packages/desktop/e2e/fixture-finite-probe.mjs")).href
      );
      finiteProbe = module.createFiniteOperationsProbe(
        (error: unknown) => control.requestStop("finite-probe-error", error),
        control.throwIfStopped,
      );
      resources.diagnosticServer = finiteProbe!.server;
    }
    if (diagnostic || controlledMode) {
      const probe = await createLifecycleProbe({
        mode,
        server: finiteProbe?.server,
        root,
        runtimeRoot,
        out,
        control,
        recordCreatedPorts,
        trackChild,
        receipt,
        retainServer: (server) => {
          resources.diagnosticServer = server;
        },
      });
      resources.child = probe.child;
      resources.injection = probe.injection;
    } else {
      await launchNativeFixture(context);
    }
    const observeResources = () => {
      observe();
      recordCreatedPorts();
    };
    resources.observer = setInterval(
      control.guard("observer-error", timings.observeEvery(100, observeResources)),
      100,
    );
    resources.monitor = setInterval(sampler.tick, diagnostic ? 25 : 1000);
    resources.watchdog ??= setTimeout(
      () => control.requestStop("deadline"),
      controlledMode ? 13000 : 1500,
    );
    persist("child-launched");
    if (!diagnostic) {
      await sampler.sampleNow();
      control.throwIfStopped();
    }
    if (mode === "finite-operations") {
      receipt.finiteOperations = await finiteProbe!.verify(out);
      await sampler.sampleNow();
      control.throwIfStopped();
      receipt.exitCode = 0;
      return;
    }
    if (mode === "async-sampler") {
      receipt.asyncSamplingProbe = supervisorOnly
        ? await verifySupervisorCorrection(context)
        : await verifyAsyncSampling(context, timings, collectorOutputOnly);
      await sampler.sampleNow();
      control.throwIfStopped();
      receipt.exitCode = 0;
      return;
    }
    if (mode === "private-output") {
      receipt.privateOutputProbe = verifyPrivateOutputs(context);
      await sampler.sampleNow();
      control.throwIfStopped();
      receipt.exitCode = 0;
      return;
    }
    if (mode === "receipt-ownership") {
      // Historical files are inert codec input, never the live registry/receipt.
      receipt.historicalReceiptProbe = verifyHistoricalReceipt(
        out,
        path.join(owner, "docs/qa-evidence/native-next/menu-runtime/native-menu-harness-corrected"),
      );
      control.throwIfStopped();
      receipt.portOwnershipProbe = await verifyPortOwnership(context);
      await sampler.sampleNow();
      control.throwIfStopped();
      receipt.exitCode = 0;
      return;
    }
    if (mode === "git-containment") {
      receipt.gitContainment = await verifyGitContainment(context);
      await sampler.sampleNow();
      control.throwIfStopped();
      receipt.exitCode = 0;
      return;
    }
    const result = await control.waitForChild(resources.child!);
    receipt.exitCode = result.code;
    recordCreatedPorts();
    if (!diagnostic) {
      await sampler.sampleNow();
      control.throwIfStopped();
    }
  } catch (error) {
    recordRunError(error);
  } finally {
    retireFiniteProbe(finiteProbe);
    await finalizeOwnedRuntime({
      ...context,
      signalOwned,
      alive,
      identities: () => [...owned.values()],
      verifyInputs,
      cancel,
      diagnostic,
    });
  }
}
void run().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
