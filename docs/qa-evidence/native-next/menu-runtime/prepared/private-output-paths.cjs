/** Private Linux QA outputs only. The wrapper supplies the exact identity of its
 * newly created physical runtime. This is an accident/alias boundary, not a
 * sandbox for arbitrary commands or a defense against a malicious same-UID actor.
 */
const fs = require("node:fs");
const path = require("node:path");

const directories = Object.freeze({
  PASEO_METRO_CACHE_ROOT: "metro-cache",
  NODE_COMPILE_CACHE: "node-compile-cache",
  __UNSAFE_EXPO_HOME_DIRECTORY: "expo-home",
  TMPDIR: "tmp",
  TMP: "tmp",
  TEMP: "tmp",
  XDG_CACHE_HOME: "cache",
  XDG_CONFIG_HOME: "config",
  XDG_DATA_HOME: "data",
  XDG_STATE_HOME: "state",
  XDG_RUNTIME_DIR: "runtime",
  npm_config_cache: "npm-cache",
  NPM_CONFIG_CACHE: "npm-cache",
  PASEO_HOME: "paseo-home",
  PASEO_ELECTRON_USER_DATA_DIR: "electron-user-data",
});

/** @typedef {{version: 1, dev: number, ino: number, uid: number, mode: number}} RootIdentity */

/** Require a real owner-only directory, including canonical parent components.
 * @param {string} root
 * @returns {RootIdentity}
 */
function physicalRoot(root) {
  if (typeof process.getuid !== "function")
    throw new Error("Private output root requires Unix UID");
  if (typeof root !== "string" || !path.isAbsolute(root) || path.resolve(root) !== root) {
    throw new Error("Canonical private output root required");
  }
  const stat = fs.lstatSync(root);
  if (!stat.isDirectory() || stat.isSymbolicLink() || fs.realpathSync(root) !== root) {
    throw new Error("Private output root must be physical with no alias");
  }
  if (stat.uid !== process.getuid() || (stat.mode & 0o7777) !== 0o700) {
    throw new Error("Private output root UID or mode mismatch");
  }
  return { version: 1, dev: stat.dev, ino: stat.ino, uid: stat.uid, mode: stat.mode & 0o7777 };
}

/** Validate a strict child without creating it or following any nested alias.
 * Existing parents must be directories owned by the same UID. A missing suffix
 * may be created later, while an IO/permission error is never treated as absent.
 * @param {string} root
 * @param {unknown} value
 * @param {string} name
 */
function childDirectory(root, value, name) {
  if (typeof value !== "string" || !path.isAbsolute(value) || path.resolve(value) !== value) {
    throw new Error(`Explicit canonical private output required: ${name}`);
  }
  const relative = path.relative(root, value);
  if (
    !relative ||
    relative === ".." ||
    relative.startsWith(`..${path.sep}`) ||
    path.isAbsolute(relative)
  ) {
    throw new Error(`Private output escapes its one physical root: ${name}`);
  }
  let current = root;
  for (const part of relative.split(path.sep)) {
    current = path.join(current, part);
    let stat;
    try {
      stat = fs.lstatSync(current);
    } catch (error) {
      if (error instanceof Error && "code" in error && error.code === "ENOENT") break;
      throw error;
    }
    if (!stat.isDirectory() || stat.isSymbolicLink() || stat.uid !== process.getuid()) {
      throw new Error(`Private output has an unowned directory or alias: ${name}`);
    }
  }
  return value;
}

/** Parse only the versioned owned-root metadata, rejecting unknown fields.
 * @param {string} encoded
 */
function readRootIdentity(encoded) {
  /** @type {unknown} */
  const source = JSON.parse(encoded);
  if (!source || typeof source !== "object" || Array.isArray(source))
    throw new Error("Invalid private output identity");
  if (Object.keys(source).sort().join() !== "dev,ino,mode,uid,version")
    throw new Error("Invalid private output identity");
  if (
    !("version" in source) ||
    source.version !== 1 ||
    !("dev" in source) ||
    !("ino" in source) ||
    !("uid" in source) ||
    !("mode" in source)
  ) {
    throw new Error("Invalid private output identity");
  }
  for (const field of [source.dev, source.ino, source.uid, source.mode]) {
    if (typeof field !== "number" || !Number.isSafeInteger(field) || field < 0)
      throw new Error("Invalid private output identity");
  }
  return source;
}

/** Validate all audited mutable-output variables before Expo/config side effects.
 * Runtime metadata is explicit and versioned; the actual root must still match
 * the wrapper's captured device/inode/UID/mode. Durable evidence and Xvfb's owned
 * authority are separate existing boundaries, never implicit cache roots.
 * @param {NodeJS.ProcessEnv} environment
 * @returns {{root: string, identity: RootIdentity, directories: Record<string, string>}}
 */
function admitPrivateOutputEnvironment(environment) {
  // These existing fixture flags suppress Expo's project-local type generation,
  // background development-session device lookup and tunnel startup.
  if (
    environment.CI !== "1" ||
    environment.EXPO_OFFLINE !== "1" ||
    environment.EXPO_NO_TYPESCRIPT_SETUP !== "1"
  ) {
    throw new Error("Private output recipe prerequisites changed");
  }
  const root = environment.PASEO_QA_PRIVATE_OUTPUT_ROOT;
  const encoded = environment.PASEO_QA_PRIVATE_OUTPUT_IDENTITY;
  if (!root || !encoded) throw new Error("Wrapper private output identity required");
  const source = readRootIdentity(encoded);
  const actual = physicalRoot(root);
  if (
    source.dev !== actual.dev ||
    source.ino !== actual.ino ||
    source.uid !== actual.uid ||
    source.mode !== actual.mode
  ) {
    throw new Error("Private output root identity changed");
  }
  if (environment.PASEO_DESKTOP_BROWSER_E2E_RUNTIME_ROOT !== root)
    throw new Error("Private runtime/output roots differ");
  /** @type {Record<string, string>} */
  const admitted = {};
  for (const name of Object.keys(directories))
    admitted[name] = childDirectory(root, environment[name], name);
  // The unchanged staged Metro config derives exactly these two cache directories.
  admitted.metroFileMap = childDirectory(
    root,
    path.join(admitted.PASEO_METRO_CACHE_ROOT, "file-map"),
    "Metro file-map",
  );
  admitted.metroTransform = childDirectory(
    root,
    path.join(admitted.PASEO_METRO_CACHE_ROOT, "transform"),
    "Metro transform",
  );
  // Recheck after walking the children; later same-UID mutations are outside this
  // admission snapshot and cannot be claimed impossible by finite fixture QA.
  const after = physicalRoot(root);
  if (JSON.stringify(after) !== JSON.stringify(actual))
    throw new Error("Private output root identity changed");
  return { root, identity: actual, directories: admitted };
}

/** Bind cache locations to the actual mkdtemp identity already owned by wrapper.
 * Only the two required temp/runtime directories are created, after admission.
 * The caller preserves its ordinary NODE_DISABLE_COMPILE_CACHE policy.
 * @param {string} root
 * @param {{dev: number, ino: number} | undefined} expected
 * @returns {NodeJS.ProcessEnv}
 */
function createPrivateOutputEnvironment(root, expected) {
  if (!expected) throw new Error("Owned runtime device/inode required");
  const actual = physicalRoot(root);
  if (actual.dev !== expected.dev || actual.ino !== expected.ino)
    throw new Error("Private output root identity changed");
  /** @type {NodeJS.ProcessEnv} */
  const environment = {
    CI: "1",
    EXPO_OFFLINE: "1",
    EXPO_NO_TYPESCRIPT_SETUP: "1",
    PASEO_QA_PRIVATE_OUTPUT_ROOT: root,
    PASEO_QA_PRIVATE_OUTPUT_IDENTITY: JSON.stringify(actual),
    PASEO_DESKTOP_BROWSER_E2E_RUNTIME_ROOT: root,
  };
  for (const [name, relative] of Object.entries(directories))
    environment[name] = path.join(root, relative);
  const admitted = admitPrivateOutputEnvironment(environment);
  for (const name of ["TMPDIR", "XDG_RUNTIME_DIR"]) {
    fs.mkdirSync(admitted.directories[name], { recursive: true, mode: 0o700 });
  }
  admitPrivateOutputEnvironment(environment);
  return environment;
}

module.exports = { createPrivateOutputEnvironment, admitPrivateOutputEnvironment };
