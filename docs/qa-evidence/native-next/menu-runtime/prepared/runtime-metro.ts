import { spawn } from "node:child_process";
import fs from "node:fs";
import net from "node:net";
import path from "node:path";
import {
  createPrivateOutputEnvironment,
  admitPrivateOutputEnvironment,
} from "./private-output-paths.cjs";
import { admitLoopbackListener } from "./runtime-metro-admission.ts";
import { readResolverObservations } from "./runtime-metro-resolver.ts";
import type { RuntimeContext } from "./runtime-types.ts";

/** Compile served HTML/scripts with the existing helper, without a desktop host.
 * Every resource is checkpointed before awaiting admission. The qualified owner
 * remains responsible for guarded sampling, stop signals and awaited finalization.
 */
export async function runMetroWarmup(context: RuntimeContext, recordPorts: () => void) {
  const { root, out, receipt, resources, control, persist } = context;
  const owner = path.resolve(root, "../..");
  const override = path.join(owner, ".dev/native-browser-menu-qa-override/candidate/metro.cjs");
  receipt.metro = { status: "preparing", reusedDependencyEnvironment: "unset", override };
  const port = await reserveOwnedPort(context, recordPorts);
  receipt.metro.port = port;
  control.throwIfStopped();
  const env = metroEnvironment(context, override, port);
  const expo = spawnOwned(
    context,
    "metro",
    [
      "--require",
      path.join(owner, "docs/qa-evidence/native-next/menu-runtime/prepared/metro-loopback.cjs"),
      path.join(root, "node_modules/expo/bin/cli"),
      "start",
      "--localhost",
      "--port",
      String(port),
    ],
    env,
  );
  resources.child = expo;
  const onExit = (code: number | null, signal: NodeJS.Signals | null) => {
    control.requestStop("metro-server-exit", new Error(`Expo exited: ${code}, ${signal}`));
  };
  expo.once("exit", onExit);
  receipt.metro.status = "server-starting";
  try {
    // An advertised localhost URL does not prove a loopback-only listener.
    await admitLoopbackListener(context, expo, port);
    receipt.metro.status = "warming";
    if (resources.watchdog) clearTimeout(resources.watchdog);
    resources.watchdog = setTimeout(() => control.requestStop("metro-warmup-deadline"), 125_000);
    const warmup = spawnOwned(
      context,
      "metro-warmup",
      [
        "--input-type=module",
        "-e",
        "const {warmMetro}=await import(process.env.PASEO_QA_WARMUP_MODULE); await warmMetro(Number(process.env.PASEO_QA_METRO_PORT));",
      ],
      env,
    );
    resources.child = warmup;
    const result = await control.waitForChild(warmup);
    if (result.code !== 0 || result.signal) throw new Error(`Metro warmup failed: ${result.code}`);
    control.throwIfStopped();
    const observations = readResolverObservations(root, out);
    Object.assign(receipt.metro, observations, { status: "warmup-complete" });
    persist("metro-warmup-complete");
  } finally {
    expo.removeListener("exit", onExit);
  }
}

/** Reserve and publish the actual port before the only close/rebind handoff. */
async function reserveOwnedPort(context: RuntimeContext, recordPorts: () => void) {
  const server = net.createServer();
  context.resources.diagnosticServer = server;
  await new Promise<void>((resolve, reject) => {
    server.once("error", reject);
    server.listen(0, "127.0.0.1", resolve);
  });
  const address = server.address();
  if (!address || typeof address === "string") throw new Error("Metro port allocation failed");
  const port = address.port;
  fs.writeFileSync(
    path.join(context.out, "runtime-context.json"),
    JSON.stringify({ metroPort: port }) + "\n",
  );
  recordPorts();
  await new Promise<void>((resolve, reject) => {
    server.close((error) => {
      if (error) reject(error);
      else resolve();
    });
  });
  context.resources.diagnosticServer = undefined;
  return port;
}

/** Keep all writable caches local and leave the optional flat resolver branch off. */
function metroEnvironment(context: RuntimeContext, override: string, port: number) {
  const short = context.resources.shortRoot;
  if (!short) throw new Error("Fresh owned short profile required");
  const env: NodeJS.ProcessEnv = {
    ...process.env,
    ...createPrivateOutputEnvironment(
      context.resources.runtimeRoot,
      context.resources.runtimeDirectoryIdentity,
    ),
    PASEO_WEB_PLATFORM: "electron",
    PASEO_METRO_MAX_WORKERS: "1",
    PASEO_DESKTOP_BROWSER_E2E_ARTIFACT_DIR: context.out,
    EXPO_OVERRIDE_METRO_CONFIG: override,
    PASEO_QA_WARMUP_MODULE: path.join(context.root, "packages/app/e2e/support/metro-warmup.mjs"),
    PASEO_QA_METRO_PORT: String(port),
    PASEO_QA_METRO_CLI: fs.realpathSync(path.join(context.root, "node_modules/expo/bin/cli")),
    PASEO_QA_BIND_RECEIPT: path.join(context.out, "metro-bind.jsonl"),
    EXPO_NO_TYPESCRIPT_SETUP: "1",
    BROWSER: "none",
    CI: "1",
    APP_VARIANT: "development",
    EXPO_OFFLINE: "1",
    EXPO_NO_TELEMETRY: "1",
    npm_config_offline: "true",
    TSX_DISABLE_CACHE: "1",
  };
  delete env.EXPO_TOKEN;
  delete env.NODE_OPTIONS;
  delete env.PASEO_METRO_REUSED_DEPENDENCY_ROOTS;
  delete env.ELECTRON_RUN_AS_NODE;
  delete env.DISPLAY;
  delete env.XAUTHORITY;
  const admittedOutputs = admitPrivateOutputEnvironment(env);
  context.receipt.privateOutputRoot = admittedOutputs;
  context.persist("private-output-root-admitted");
  fs.mkdirSync(admittedOutputs.directories.metroFileMap, { recursive: true });
  return env;
}

/** Retain logs and birth identity synchronously before any readiness await. */
function spawnOwned(context: RuntimeContext, name: string, args: string[], env: NodeJS.ProcessEnv) {
  const log = fs.openSync(path.join(context.out, `${name}.log`), "w", 0o600);
  context.resources.descriptors.push(log);
  const child = spawn(process.execPath, args, {
    cwd: path.join(context.root, "packages/app"),
    env,
    detached: true,
    stdio: ["ignore", log, log],
  });
  child.once("error", (error) => context.control.requestStop("child-error", error));
  context.trackChild(child, name);
  if (!child.pid) throw new Error(`No owned ${name} PID`);
  return child;
}
