import type { ChildProcess } from "node:child_process";
import type { Server } from "node:net";
import type { createRuntimeControl } from "./runtime-control.ts";

type PrivateVirtualDisplay =
  import("/development/paseo-plugins/paseo-shared-browser/server/virtual-display.ts").PrivateVirtualDisplay;

export type RuntimeMode =
  | "native"
  | "sampler-throw"
  | "cancel"
  | "metro-only"
  | "git-containment"
  | "finite-operations"
  | "receipt-ownership"
  | "private-output"
  | "async-sampler";

/** Metro warmup observations describe compilation only, never native menu QA. */
export interface MetroReceipt {
  status: "preparing" | "server-starting" | "warming" | "warmup-complete";
  port?: number;
  reusedDependencyEnvironment: "unset";
  override: string;
  resolutionRecords?: number;
  observedRoutes?: Record<string, string[]>;
  unobservedReactEntries?: string[];
  unobservedWorkspaceNames?: string[];
}

export interface ProcessIdentity {
  pid: number;
  birth: string;
  parent: number;
  group: number;
  session: number;
  state: string;
}
export interface Measurement {
  atUtc: string;
  incrementalAllocatedBytes: number;
  pngBytes: number;
  pngCount: number;
  logBytes: number;
}
export interface ConnectObservation {
  outcome: "connected" | "error" | "timeout";
  startedMonotonicNs: string;
  endedMonotonicNs: string;
  code?: string;
  errno?: string | number;
  syscall?: string;
  message?: string;
}
export interface ListeningSocket {
  port: number;
  address: string;
  inode: string;
}
export interface PortOwnerAdmission {
  name: string;
  port: number;
  identity: ProcessIdentity;
  descriptors: { fd: string; inode: string }[];
  admittedMonotonicNs: string;
}
export interface OwnershipIssue {
  code?: string;
  message: string;
  path?: string;
}
export interface DescriptorObservation {
  fd: string;
  inode: string;
  target?: string;
  error?: OwnershipIssue;
}
export interface ListenerSnapshot {
  atMonotonicNs: string;
  port: number;
  listeners: { address: string; inode: string; ownedBy: ProcessIdentity[] }[];
  ownership?: "owned" | "absent" | "unknown";
  issues?: OwnershipIssue[];
  descriptorChecks?: DescriptorObservation[];
  processes: {
    expected: ProcessIdentity;
    actual?: ProcessIdentity;
    readError?: { code?: string; message: string };
  }[];
}
export interface ChildLifecycle {
  role: string;
  identity: ProcessIdentity;
  registeredMonotonicNs: string;
  exit?: { atMonotonicNs: string; code: number | null; signal: NodeJS.Signals | null };
  close?: { atMonotonicNs: string; code: number | null; signal: NodeJS.Signals | null };
}
export interface TrackedChild {
  child: ChildProcess;
  lifecycle: ChildLifecycle;
}
export interface PortReceipt {
  name: string;
  port: number;
  refused: boolean;
  observation?: ConnectObservation;
  listenerBefore?: ListenerSnapshot;
  listenerAfter?: ListenerSnapshot;
  notAttemptedReason?: string;
}
export interface CleanupReceipt {
  name: string;
  startedMonotonicNs: string;
  endedMonotonicNs: string;
  error?: string;
}
export interface InputVerification {
  files: number;
  changed: string[];
}
/** Accepted nonzero collector evidence, published before its bytes become a sample. */
export interface AcceptedAllocationRace {
  identity: ProcessIdentity;
  observedMonotonicNs: string;
  exitCode: number | null;
  signal: NodeJS.Signals | null;
  stdout: string;
  stderr: string;
  requestedRoots: string[];
  vanishedPaths: string[];
  allocatedBytes: number;
}
/** Serialized fixture evidence only. Unknown ancillary observations stay untrusted. */
export interface RuntimeReceipt extends Record<string, unknown> {
  label: string;
  startedAtUtc: string;
  measurements: Measurement[];
  ownedBirths: ProcessIdentity[];
  childLifecycles: ChildLifecycle[];
  childLifecycleErrors?: { phase: string; atMonotonicNs: string; error: string }[];
  survivors: ProcessIdentity[];
  ports: PortReceipt[];
  cleanup?: CleanupReceipt[];
  diagnosticConnectionBeforeStop?: ConnectObservation;
  finalizationSnapshots?: { phase: string; atMonotonicNs: string; ports: ListenerSnapshot[] }[];
  cleanupWindow?: {
    startedMonotonicNs: string;
    endedMonotonicNs?: string;
    elapsedMs?: number;
    maxMs: number;
    exceeded?: boolean;
  };
  createdPorts?: [string, unknown][];
  portOwnerAdmissions?: PortOwnerAdmission[];
  portAdmissionFailures?: ListenerSnapshot[];
  cleanupObservationErrors?: string[];
  peakIncrementalBytes?: number;
  budgetStopped?: boolean;
  hardBudgetExceeded?: boolean;
  budgetTelemetryValid?: boolean;
  acceptedAllocationRaces?: AcceptedAllocationRace[];
  budgetQualification?: string;
  deadlineStopped?: boolean;
  cancelled?: boolean;
  exitCode?: number | null;
  diagnosticPassed?: boolean;
  mode?: RuntimeMode;
  metro?: MetroReceipt;
  inputVerificationWorkers?: import("./runtime-inputs.ts").VerificationWorkerEvidence[];
  inputsBefore?: InputVerification;
  inputsAfter?: InputVerification;
  privateDisplay?: {
    DISPLAY: string;
    XAUTHORITY: string;
    authorityDirectory?: string;
    authorityMode?: number;
    authorityBytes?: number;
    executable?: string;
  };
}
/** Handles become owned immediately; every native/diagnostic path shares these. */
export interface RuntimeResources {
  runtimeRoot: string;
  shortRoot?: string;
  runtimeDirectoryIdentity?: { dev: number; ino: number };
  authorityDirectory?: string;
  display?: PrivateVirtualDisplay | null;
  displayPid?: number;
  wm?: ChildProcess;
  child?: ChildProcess;
  diagnosticServer?: Server;
  descriptors: number[];
  trackedChildren: TrackedChild[];
  observer?: ReturnType<typeof setInterval>;
  monitor?: ReturnType<typeof setInterval>;
  watchdog?: ReturnType<typeof setTimeout>;
  injection?: ReturnType<typeof setTimeout>;
  sampling?: ReturnType<typeof import("./runtime-sampling.ts").createSingleFlightSampler>;
}
export interface RuntimeContext {
  root: string;
  out: string;
  helper: string;
  toolRoot: string;
  xlib: string;
  receipt: RuntimeReceipt;
  resources: RuntimeResources;
  control: ReturnType<typeof createRuntimeControl>;
  remember(pid: number | undefined): void;
  trackChild(child: ChildProcess, role: string): void;
  persist(phase: string): void;
}
export interface FinalizationContext extends RuntimeContext {
  signalOwned(signal: NodeJS.Signals): void;
  alive(): ProcessIdentity[];
  identities(): ProcessIdentity[];
  verifyInputs(signal?: AbortSignal): Promise<InputVerification>;
  cancel(): void;
  diagnostic?: string;
}
