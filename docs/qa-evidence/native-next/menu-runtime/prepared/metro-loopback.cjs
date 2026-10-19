/** Private QA preload for one owned Expo CLI and one reserved Metro HTTP port.
 * No dependency or product configuration is changed. Unrelated servers retain
 * their original listen overloads; unexpected calls for our port fail closed.
 */
const fs = require("node:fs");
const http = require("node:http");
const path = require("node:path");

const fixturePort = Number(process.env.PASEO_QA_METRO_PORT);
const cli = process.env.PASEO_QA_METRO_CLI;
const receipt = process.env.PASEO_QA_BIND_RECEIPT;
const owner = path.resolve(__dirname, "../../../../..");
const evidenceRoot = fs.realpathSync(path.join(owner, "docs/qa-evidence/native-next/menu-runtime"));
if (!Number.isInteger(fixturePort) || fixturePort <= 0 || fixturePort > 65535) {
  throw new Error("One reserved Metro port required");
}
if (!cli || !process.argv[1] || fs.realpathSync(process.argv[1]) !== cli) {
  throw new Error("Loopback preload is restricted to the exact owned Expo CLI invocation");
}
const expectedCli = fs.realpathSync(
  path.join(owner, ".dev/native-browser-menu-static/node_modules/expo/bin/cli"),
);
if (cli !== expectedCli) throw new Error("Unqualified Expo CLI identity");
if (!receipt || path.basename(receipt) !== "metro-bind.jsonl")
  throw new Error("Own bind receipt required");
const receiptDirectory = fs.realpathSync(path.dirname(receipt));
if (!receiptDirectory.startsWith(evidenceRoot + path.sep))
  throw new Error("Foreign bind receipt directory");
if (fs.existsSync(receipt)) throw new Error("Fresh bind receipt required");
const birth = fs.readFileSync("/proc/self/stat", "utf8").split(") ").at(-1).split(" ")[19];
const originalListen = http.Server.prototype.listen;
// Node fork defaults to process.execArgv. Remove only our already-loaded hook so
// Expo's transform workers inherit their original arguments and no HTTP patch.
const ownPreload = fs.realpathSync(__filename);
let ownPreloadIndex = -1;
for (let index = 0; index < process.execArgv.length - 1; index += 1) {
  if (process.execArgv[index] !== "--require") continue;
  if (fs.realpathSync(process.execArgv[index + 1]) !== ownPreload) continue;
  if (ownPreloadIndex !== -1) throw new Error("Duplicate own preload arguments");
  ownPreloadIndex = index;
}
if (ownPreloadIndex === -1) throw new Error("Explicit owned preload argument required");
process.execArgv.splice(ownPreloadIndex, 2);

/** Count only the known owned bind; include no environment values or credentials. */
function record(phase, address) {
  const line =
    JSON.stringify({
      phase,
      pid: process.pid,
      birth,
      port: fixturePort,
      address,
      monotonicNs: process.hrtime.bigint().toString(),
    }) + "\n";
  const bytes = fs.existsSync(receipt) ? fs.statSync(receipt).size : 0;
  if (bytes + Buffer.byteLength(line) > 512 * 1024) throw new Error("Bind receipt budget exceeded");
  const descriptor = fs.openSync(receipt, "a", 0o600);
  try {
    fs.writeFileSync(descriptor, line);
    fs.fsyncSync(descriptor);
  } finally {
    fs.closeSync(descriptor);
  }
}

http.Server.prototype.listen = function scopedListen(...args) {
  const first = args[0];
  let matching = first === fixturePort || first === String(fixturePort);
  if (first && typeof first === "object") matching = Number(first.port) === fixturePort;
  if (!matching) return Reflect.apply(originalListen, this, args);
  // Current Expo runServer passes exactly (numericPort, undefinedHost, callback).
  // Reject options, backlog, explicit hosts and IPC overloads for the owned port.
  if (
    args.length !== 3 ||
    first !== fixturePort ||
    args[1] !== undefined ||
    typeof args[2] !== "function"
  ) {
    throw new Error("Unexpected owned Metro listen overload or explicit host");
  }
  record("requested", "127.0.0.1");
  args[1] = "127.0.0.1";
  this.once("listening", () => {
    const actual = this.address();
    if (
      !actual ||
      typeof actual === "string" ||
      actual.port !== fixturePort ||
      actual.address !== "127.0.0.1"
    ) {
      throw new Error("Owned Metro listener did not bind requested loopback address");
    }
    record("listening", actual.address);
  });
  return Reflect.apply(originalListen, this, args);
};
