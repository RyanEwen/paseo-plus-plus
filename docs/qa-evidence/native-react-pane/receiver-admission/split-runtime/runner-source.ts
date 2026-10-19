const privateDisplayModulePath =
  "/home/rewen/development/paseo-plugins/paseo-shared-browser/server/virtual-display.ts";
import { spawn, execFileSync, type ChildProcess } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
const root = process.cwd();
const out = root + "/docs/qa-evidence/native-react-pane/receiver-admission/split-runtime";
const runtimeRoot = root + "/.dev/native-react-e2e";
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
(async () => {
  const { createPrivateVirtualDisplay } = await import(privateDisplayModulePath);
  fs.mkdirSync(runtimeRoot, { recursive: true });
  const shortRoot = fs.mkdtempSync("/tmp/pnp-");
  fs.rmdirSync(shortRoot);
  fs.symlinkSync(runtimeRoot, shortRoot, "dir");
  const before = storage(runtimeRoot) + storage(out) + storage(root + "/packages/app/.expo");
  const display = await createPrivateVirtualDisplay();
  if (!display) throw new Error("Private display unavailable");
  let wm: ChildProcess | undefined;
  let child: ChildProcess | undefined;
  let monitor: ReturnType<typeof setInterval> | undefined;
  const receipt: Record<string, unknown> = {
    display: display.launchEnvironment.DISPLAY,
    shortRoot,
    startedAtUtc: new Date().toISOString(),
    beforeBytes: before,
    peakIncrementalBytes: 0,
  };
  const env = {
    ...process.env,
    ...display.launchEnvironment,
    PASEO_BROWSER_FIXTURE_PRIVATE_DISPLAY: "1",
    PASEO_DESKTOP_NATIVE_PANE_ONLY: "1",
    PASEO_DESKTOP_BROWSER_E2E_ARTIFACT_DIR: out,
    PASEO_DESKTOP_BROWSER_E2E_RUNTIME_ROOT: shortRoot,
    PASEO_METRO_REUSED_DEPENDENCY_ROOTS: fs.realpathSync(
      root + "/node_modules/react-native-draggable-flatlist",
    ),
    LD_LIBRARY_PATH: root + "/.dev/native-embed-tools/root/usr/lib/aarch64-linux-gnu",
    XDG_DATA_DIRS: root + "/.dev/native-embed-tools/root/usr/share:/usr/share",
    CI: "1",
  };
  delete env.ELECTRON_RUN_AS_NODE;
  try {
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
    child = spawn(process.execPath, [root + "/packages/desktop/e2e/browser-tabs.e2e.mjs"], {
      env,
      stdio: ["ignore", log, log],
    });
    receipt.pid = child.pid;
    receipt.birthStat = fs.readFileSync("/proc/" + child.pid + "/stat", "utf8");
    monitor = setInterval(() => {
      const growth =
        storage(runtimeRoot) + storage(out) + storage(root + "/packages/app/.expo") - before;
      receipt.peakIncrementalBytes = Math.max(Number(receipt.peakIncrementalBytes), growth);
      if (growth > 220 * 1024 * 1024) {
        receipt.budgetStopped = true;
        child?.kill("SIGTERM");
      }
    }, 1000);
    const watchdog = setTimeout(() => {
      receipt.deadlineStopped = true;
      child?.kill("SIGTERM");
    }, 300000);
    receipt.exitCode = await new Promise((resolve, reject) => {
      child!.once("exit", resolve);
      child!.once("error", reject);
    });
    clearTimeout(watchdog);
    clearInterval(monitor);
    fs.closeSync(log);
    fs.closeSync(wmLog);
  } finally {
    if (monitor) clearInterval(monitor);
    await stop(child);
    await stop(wm);
    await display.stop();
    receipt.displayStopped = true;
    fs.unlinkSync(shortRoot);
    receipt.shortAliasRemoved = true;
    receipt.finishedAtUtc = new Date().toISOString();
    receipt.afterBytes =
      storage(runtimeRoot) + storage(out) + storage(root + "/packages/app/.expo");
    fs.writeFileSync(out + "/runner.json", JSON.stringify(receipt, null, 2) + "\n");
  }
  if (receipt.exitCode !== 0) process.exitCode = 1;
})().catch((e) => {
  console.error(e);
  process.exitCode = 1;
});
