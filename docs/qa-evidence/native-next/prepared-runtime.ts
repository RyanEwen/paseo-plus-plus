const privateDisplayModulePath =
  "/home/rewen/development/paseo-plugins/paseo-shared-browser/server/virtual-display.ts";
import { spawn, execFileSync, type ChildProcess } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
const root = process.cwd();
const gate = process.argv[2];
if (gate !== "zoom" && gate !== "profile" && gate !== "minimized" && gate !== "dpr15")
  throw new Error("Choose exactly zoom, profile, minimized or dpr15");
const automation = gate !== "profile";
const evidenceLabel = process.argv[3];
if (evidenceLabel && !/^[a-z0-9-]{1,48}$/.test(evidenceLabel))
  throw new Error("Invalid evidence label");
const out =
  root + "/docs/qa-evidence/native-next/" + (evidenceLabel ? evidenceLabel + "/runtime" : gate);
// Preflight may write the hash freeze and redirect launch output. A prior runtime
// receipt is never overwritten by a later, separately admitted diagnostic.
if (
  fs.existsSync(out) &&
  fs.readdirSync(out).some((name) => !["frozen-source.json", "launch.txt"].includes(name))
) {
  throw new Error("Fresh evidence directory required; preserve earlier attempts");
}
const runtimeRoot = root + "/.dev/native-next-" + gate;
fs.mkdirSync(out, { recursive: true });
const ownedBirths = new Map<number, string>();

/** Read Linux birth and process-group identity without logging process environments. */
function processIdentity(pid: number): { birth: string; group: number } | undefined {
  try {
    const stat = fs.readFileSync("/proc/" + pid + "/stat", "utf8");
    const fields = stat.slice(stat.lastIndexOf(")") + 2).split(" ");
    return { birth: fields[19], group: Number(fields[2]) };
  } catch {
    return undefined;
  }
}

/** Record only members of the new detached fixture group, for birth-fenced teardown. */
function observeOwnedGroup(group: number): void {
  for (const entry of fs.readdirSync("/proc")) {
    if (!/^\d+$/.test(entry)) continue;
    const pid = Number(entry);
    const identity = processIdentity(pid);
    if (identity?.group === group) ownedBirths.set(pid, identity.birth);
  }
}

/** Signal each recorded fixture process only while its original birth still matches. */
function signalOwnedGroup(signal: NodeJS.Signals): void {
  for (const [pid, birth] of ownedBirths) {
    if (processIdentity(pid)?.birth !== birth) continue;
    try {
      process.kill(pid, signal);
    } catch {
      /* An exiting owned process is already retired. */
    }
  }
}
function storage(directory: string): number {
  if (!fs.existsSync(directory)) return 0;
  return fs.readdirSync(directory, { withFileTypes: true }).reduce((sum, entry) => {
    const p = path.join(directory, entry.name);
    try {
      if (entry.isSymbolicLink()) return sum;
      if (entry.isDirectory()) return sum + storage(p);
      return sum + fs.statSync(p).size;
    } catch {
      return sum;
    }
  }, 0);
}
async function stop(child: ChildProcess | undefined) {
  if (!child || child.exitCode !== null || child.signalCode !== null) return;
  const done = new Promise<void>((r) => child.once("exit", () => r()));
  child.kill("SIGTERM");
  const timer = setTimeout(() => child.kill("SIGKILL"), 7000);
  await done;
  clearTimeout(timer);
}
/** Admit the helper-owned authenticated Xlib client before any native window/input. */
function admitPrivateDisplay(
  display: { assertAvailable(): void },
  env: NodeJS.ProcessEnv,
  receipt: Record<string, unknown>,
): void {
  // The helper authenticates its protocol connection. Independently admit the
  // actual Xlib client before spawning the WM, never a human display or TCP.
  display.assertAvailable();
  const authority = fs.statSync(env.XAUTHORITY);
  receipt.privateDisplayEnvironment = {
    DISPLAY: env.DISPLAY,
    XAUTHORITY: env.XAUTHORITY,
    authorityMode: authority.mode & 0o777,
    authorityBytes: authority.size,
  };
  if ((authority.mode & 0o777) !== 0o600 || authority.size === 0)
    throw new Error("Private authority metadata invalid");
  const childrenBeforeWM = fs
    .readFileSync("/proc/self/task/" + process.pid + "/children", "utf8")
    .trim()
    .split(/\s+/)
    .filter(Boolean);
  const displayChildBirths = childrenBeforeWM.flatMap((pid) => {
    try {
      const args = fs
        .readFileSync("/proc/" + pid + "/cmdline")
        .toString()
        .split("\0");
      return args.includes(env.XAUTHORITY)
        ? [
            {
              pid: Number(pid),
              birthStat: fs.readFileSync("/proc/" + pid + "/stat", "utf8"),
              executable: fs.readlinkSync("/proc/" + pid + "/exe"),
            },
          ]
        : [];
    } catch {
      return [];
    }
  });
  receipt.displayChildBirths = displayChildBirths;
  if (displayChildBirths.length !== 1)
    throw new Error("Owned display process identity unavailable");
  try {
    const result = execFileSync(root + "/.dev/x11-surface", ["wm", "0"], {
      env,
      encoding: "utf8",
      timeout: 2000,
    }).trim();
    if (result !== "0") throw new Error("Fresh private display unexpectedly has a WM");
    receipt.authenticatedXlibAdmission = { passed: true, wmAlreadyPresent: false };
  } catch (error) {
    receipt.authenticatedXlibAdmission = { passed: false, error: String(error) };
    throw new Error("Private Xlib admission failed before WM spawn", { cause: error });
  }
  display.assertAvailable();
}

/** Retire the owned fixture group using recorded birth identities and bounded settlement. */
async function retireOwnedProcesses(
  child: ChildProcess | undefined,
  receipt: Record<string, unknown>,
): Promise<void> {
  if (child?.pid) observeOwnedGroup(child.pid);
  signalOwnedGroup("SIGTERM");
  await stop(child);
  const cleanupDeadline = Date.now() + 2000;
  while (
    [...ownedBirths].some(([pid, birth]) => processIdentity(pid)?.birth === birth) &&
    Date.now() < cleanupDeadline
  ) {
    await new Promise((resolve) => setTimeout(resolve, 25));
  }
  signalOwnedGroup("SIGKILL");
  const killDeadline = Date.now() + 2000;
  while (
    [...ownedBirths].some(([pid, birth]) => processIdentity(pid)?.birth === birth) &&
    Date.now() < killDeadline
  ) {
    await new Promise((resolve) => setTimeout(resolve, 25));
  }
  receipt.ownedProcessBirths = [...ownedBirths].map(([pid, birth]) => ({ pid, birth }));
  receipt.ownedProcessesStillPresent = [...ownedBirths].filter(
    ([pid, birth]) => processIdentity(pid)?.birth === birth,
  );
}

/** Launch the existing group/script with one owned profile and only the admitted DPI flag. */
function fixtureCommand(profileDirectory: string): { executable: string; args: string[] } {
  const executable = automation ? root + "/node_modules/electron/dist/electron" : "/bin/sh";
  const args = [
    ...(gate === "dpr15" ? ["--force-device-scale-factor=1.5"] : []),
    root +
      (automation
        ? "/packages/desktop/capture-harness/main.js"
        : "/packages/desktop/capture-harness/run.sh"),
    "--user-data-dir=" + profileDirectory,
  ];
  return { executable, args };
}

(async () => {
  const { createPrivateVirtualDisplay } = await import(privateDisplayModulePath);
  if (fs.existsSync(runtimeRoot) && fs.readdirSync(runtimeRoot).length) {
    throw new Error("Fresh fixture runtime directory required; preserve earlier evidence");
  }
  fs.mkdirSync(runtimeRoot, { recursive: true });
  const shortRoot = fs.mkdtempSync("/tmp/pnc-");
  fs.rmdirSync(shortRoot);
  fs.symlinkSync(runtimeRoot, shortRoot, "dir");
  const before = storage(runtimeRoot) + storage(out);
  let display;
  try {
    display = await createPrivateVirtualDisplay();
    if (!display) throw new Error("Private display unavailable");
  } catch (error) {
    fs.unlinkSync(shortRoot);
    fs.rmSync(runtimeRoot, { recursive: true, force: true });
    throw error;
  }
  let wm: ChildProcess | undefined;
  let child: ChildProcess | undefined;
  let monitor: ReturnType<typeof setInterval> | undefined;
  let watchdog: ReturnType<typeof setTimeout> | undefined;
  const receipt: Record<string, unknown> = {
    display: display.launchEnvironment.DISPLAY,
    shortRoot,
    startedAtUtc: new Date().toISOString(),
    beforeBytes: before,
    gate,
    evidenceLabel,
    fixtureScaleFlag: gate === "dpr15" ? "--force-device-scale-factor=1.5" : null,
    watchdogMs: automation ? 45000 : 250000,
    peakIncrementalBytes: 0,
  };
  const env = {
    ...process.env,
    ...display.launchEnvironment,
    PASEO_BROWSER_FIXTURE_PRIVATE_DISPLAY: "1",
    PASEO_CAPTURE_HARNESS_GROUP: automation ? "automation" : "browser-profile",
    PASEO_CAPTURE_HARNESS_BROWSER_BACKEND: "native",
    PASEO_CAPTURE_HARNESS_NATIVE_GATE: gate === "zoom" ? "parent-clip-host-zoom" : gate,
    PASEO_CAPTURE_HARNESS_OUT_DIR: out,
    XDG_CONFIG_HOME: shortRoot + "/config",
    XDG_CACHE_HOME: shortRoot + "/cache",
    TMPDIR: shortRoot,
    LD_LIBRARY_PATH: root + "/.dev/native-embed-tools/root/usr/lib/aarch64-linux-gnu",
    XDG_DATA_DIRS: root + "/.dev/native-embed-tools/root/usr/share:/usr/share",
    CI: "1",
  };
  delete env.ELECTRON_RUN_AS_NODE;
  delete env.PASEO_CAPTURE_HARNESS_PHASE;
  try {
    admitPrivateDisplay(display, env, receipt);
    const wmLog = fs.openSync(out + "/window-manager.txt", "w");
    wm = spawn(
      root + "/.dev/native-embed-tools/root/usr/bin/openbox",
      [
        "--sm-disable",
        "--config-file",
        root + "/packages/desktop/native-embedding-prototype/openbox.xml",
      ],
      { env, stdio: ["ignore", wmLog, wmLog] },
    );
    receipt.wmPid = wm.pid;
    receipt.wmBirth = fs.readFileSync("/proc/" + wm.pid + "/stat", "utf8");
    const readyDeadline = Date.now() + 5000;
    while (
      execFileSync(root + "/.dev/x11-surface", ["wm", "0"], {
        env,
        encoding: "utf8",
        timeout: 1000,
      }).trim() !== "1"
    ) {
      if (Date.now() > readyDeadline || wm.exitCode !== null) throw new Error("Private WM failed");
      await new Promise((r) => setTimeout(r, 30));
    }
    const log = fs.openSync(out + "/runtime.txt", "w");
    const { executable, args } = fixtureCommand(shortRoot + "/profile");
    child = spawn(executable, args, {
      env,
      detached: true,
      stdio: ["ignore", log, log],
    });
    receipt.pid = child.pid;
    receipt.birthStat = fs.readFileSync("/proc/" + child.pid + "/stat", "utf8");
    observeOwnedGroup(child.pid!);
    monitor = setInterval(() => {
      observeOwnedGroup(child!.pid!);
      const growth = storage(runtimeRoot) + storage(out) - before;
      receipt.peakIncrementalBytes = Math.max(Number(receipt.peakIncrementalBytes), growth);
      if (growth > 220 * 1024 * 1024) {
        receipt.budgetStopped = true;
        signalOwnedGroup("SIGTERM");
      }
    }, 1000);
    watchdog = setTimeout(
      () => {
        receipt.deadlineStopped = true;
        observeOwnedGroup(child!.pid!);
        signalOwnedGroup("SIGTERM");
      },
      automation ? 45000 : 250000,
    );
    receipt.exitCode = await new Promise((resolve, reject) => {
      child!.once("exit", resolve);
      child!.once("error", reject);
    });
    clearTimeout(watchdog);
    clearInterval(monitor);
    fs.closeSync(log);
    fs.closeSync(wmLog);
  } finally {
    if (watchdog) clearTimeout(watchdog);
    if (monitor) clearInterval(monitor);
    await retireOwnedProcesses(child, receipt);
    await stop(wm);
    await display.stop();
    receipt.displayStopped = true;
    receipt.authorityRemoved = !fs.existsSync(env.XAUTHORITY);
    receipt.displaySocketRemoved = !fs.existsSync("/tmp/.X11-unix/X" + env.DISPLAY.slice(1));
    fs.unlinkSync(shortRoot);
    receipt.shortAliasRemoved = true;
    fs.rmSync(runtimeRoot, { recursive: true, force: true });
    receipt.runtimeProfileRemoved = !fs.existsSync(runtimeRoot);
    receipt.finishedAtUtc = new Date().toISOString();
    receipt.afterBytes = storage(runtimeRoot) + storage(out);
    fs.writeFileSync(out + "/runner.json", JSON.stringify(receipt, null, 2) + "\n");
  }
  if (
    receipt.exitCode !== 0 ||
    (receipt.ownedProcessesStillPresent as unknown[]).length ||
    !receipt.authorityRemoved ||
    !receipt.displaySocketRemoved
  )
    process.exitCode = 1;
})().catch((e) => {
  console.error(e);
  process.exitCode = 1;
});
