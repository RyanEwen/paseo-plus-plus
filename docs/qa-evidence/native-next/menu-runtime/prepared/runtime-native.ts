import { spawn, execFileSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import type { RuntimeContext } from "./runtime-types.ts";
import {
  createPrivateOutputEnvironment,
  admitPrivateOutputEnvironment,
} from "./private-output-paths.cjs";
import { createFixtureGitEnvironment } from "../../../../../packages/desktop/e2e/browser-fixture-git.mjs";

/** Admit the owned display, checkpoint its identity, then launch the existing fixture.
 * A pending cancellation is checked only after the helper's returned handles are
 * recoverable. No foreground/focus change or additional rendering pulse is added.
 */
export async function launchNativeFixture(context: RuntimeContext) {
  const { root, out, helper, toolRoot, xlib, receipt, resources, control, remember, persist } =
    context;
  // Existing helper owns fresh authentication, TCP denial and virtual-display teardown.
  const displayModule: typeof import("/development/paseo-plugins/paseo-shared-browser/server/virtual-display.ts") =
    await import(helper);
  const { createPrivateVirtualDisplay } = displayModule;
  resources.display = await createPrivateVirtualDisplay({
    executablePath: path.join(toolRoot, "usr/bin/Xvfb"),
  });
  if (!resources.display) throw new Error("Private display unavailable");
  const auth = resources.display.launchEnvironment.XAUTHORITY;
  resources.authorityDirectory = path.dirname(auth);
  receipt.privateDisplay = {
    ...resources.display.launchEnvironment,
    authorityDirectory: resources.authorityDirectory,
  };
  persist("private-display-returned");
  const stat = fs.statSync(auth);
  if ((stat.mode & 0o777) !== 0o600 || !stat.size)
    throw new Error("Invalid private authority metadata");
  const displayChildren = fs
    .readFileSync(`/proc/self/task/${process.pid}/children`, "utf8")
    .trim()
    .split(/\s+/)
    .filter(Boolean)
    .map(Number)
    .filter((pid) => {
      try {
        return fs.readFileSync(`/proc/${pid}/cmdline`, "utf8").split("\0").includes(auth);
      } catch {
        return false;
      }
    });
  if (displayChildren.length !== 1) throw new Error("Exact owned Xvfb identity unavailable");
  resources.displayPid = displayChildren[0];
  remember(resources.displayPid);
  receipt.privateDisplay = {
    ...resources.display.launchEnvironment,
    authorityDirectory: resources.authorityDirectory,
    authorityMode: stat.mode & 0o777,
    authorityBytes: stat.size,
    executable: fs.readlinkSync(`/proc/${displayChildren[0]}/exe`),
  };
  persist("private-display-created");
  control.throwIfStopped();
  resources.display.assertAvailable();
  const env: NodeJS.ProcessEnv = createFixtureGitEnvironment(
    {
      ...process.env,
      ...createPrivateOutputEnvironment(resources.runtimeRoot, resources.runtimeDirectoryIdentity),
      ...resources.display.launchEnvironment,
      PASEO_BROWSER_FIXTURE_PRIVATE_DISPLAY: "1",
      PASEO_DESKTOP_NATIVE_PANE_ONLY: "1",
      PASEO_DESKTOP_NATIVE_MENU_ONLY: "1",
      PASEO_WEB_PLATFORM: "electron",
      PASEO_DESKTOP_BROWSER_E2E_ARTIFACT_DIR: out,
      PASEO_DESKTOP_BROWSER_E2E_RUNTIME_ROOT: resources.shortRoot,
      EXPO_OVERRIDE_METRO_CONFIG: path.resolve(
        root,
        "../../.dev/native-browser-menu-qa-override/candidate/metro.cjs",
      ),
      EXPO_NO_TYPESCRIPT_SETUP: "1",
      EXPO_OFFLINE: "1",
      EXPO_NO_TELEMETRY: "1",
      LD_LIBRARY_PATH: toolRoot + "/usr/lib/x86_64-linux-gnu",
      ELECTRON_OVERRIDE_DIST_PATH: path.resolve(toolRoot, "../electron"),
      XDG_DATA_DIRS: toolRoot + "/usr/share:/usr/share",
      npm_config_offline: "true",
      CI: "1",
      TSX_DISABLE_CACHE: "1",
    },
    resources.runtimeRoot,
  );
  delete env.PASEO_METRO_REUSED_DEPENDENCY_ROOTS;
  delete env.NODE_OPTIONS;
  delete env.EXPO_TOKEN;
  delete env.ELECTRON_RUN_AS_NODE;
  receipt.privateOutputRoot = admitPrivateOutputEnvironment(env);
  persist("private-output-root-admitted");
  receipt.authenticatedXlibAdmission = execFileSync(xlib, ["wm", "0"], {
    env,
    encoding: "utf8",
    timeout: 2000,
  }).trim();
  if (receipt.authenticatedXlibAdmission !== "0")
    throw new Error("Unexpected WM before owned Openbox");
  control.throwIfStopped();
  const wmLog = fs.openSync(out + "/window-manager.txt", "wx");
  resources.descriptors.push(wmLog);
  resources.wm = spawn(
    toolRoot + "/usr/bin/openbox",
    [
      "--sm-disable",
      "--config-file",
      root + "/packages/desktop/native-embedding-prototype/openbox.xml",
    ],
    { env, detached: true, stdio: ["ignore", wmLog, wmLog] },
  );
  resources.wm.once("error", (error) => control.requestStop("wm-error", error));
  context.trackChild(resources.wm, "private-window-manager");
  const readyDeadline = Date.now() + 5000;
  while (execFileSync(xlib, ["wm", "0"], { env, encoding: "utf8", timeout: 1000 }).trim() !== "1") {
    control.throwIfStopped();
    if (Date.now() > readyDeadline || resources.wm.exitCode !== null)
      throw new Error("Owned WM admission failed");
    await new Promise((resolve) => setTimeout(resolve, 30));
  }
  const log = fs.openSync(out + "/runtime.txt", "wx");
  resources.descriptors.push(log);
  resources.watchdog = setTimeout(
    () => {
      receipt.deadlineStopped = true;
      control.requestStop("deadline");
    },
    Math.max(1, 360000 - (Date.now() - Date.parse(receipt.startedAtUtc))),
  );
  control.throwIfStopped();
  resources.child = spawn(
    process.execPath,
    [
      "--import",
      root + "/node_modules/tsx/dist/loader.mjs",
      root + "/packages/desktop/e2e/browser-tabs.e2e.mjs",
    ],
    {
      cwd: root,
      env,
      detached: true,
      stdio: ["ignore", log, log],
    },
  );
  resources.child.once("error", (error) => control.requestStop("child-error", error));
  context.trackChild(resources.child, "native-journey");
}
