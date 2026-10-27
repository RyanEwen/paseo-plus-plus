const fs = require("node:fs");
const path = require("node:path");
const { performance } = require("node:perf_hooks");
const { createHash } = require("node:crypto");

const FIXTURE_FILES = [
  "manifest.json",
  "common.js",
  "worker.js",
  "popup.html",
  "popup.js",
  "offscreen.html",
  "offscreen.js",
];
const PHASES = [
  ["popup-session", "storage.session"],
  ["worker-session", "storage.session"],
  ["runtime-port", "runtime.connect"],
  ["offscreen-create", "offscreen.createDocument"],
  ["offscreen-message", "runtime.sendMessage"],
  ["offscreen-close", "offscreen.closeDocument"],
  ["alarms-absent", "alarms.get/clear"],
  ["alarms-future", "alarms.create/get/clear"],
  ["session-area-propagation", "storage.session.onChanged"],
  ["session-area-reopen", "storage.session.get/remove"],
];
const ERROR_CODES = new Set([
  "admission",
  "deadline",
  "missing_binding",
  "runtime_error",
  "unexpected_result",
  "cleanup",
]);

function requireResult(value, code = "unexpected_result") {
  if (!value) throw new Error(code);
}

function safeCode(error) {
  return ERROR_CODES.has(error?.message) ? error.message : "runtime_error";
}

/** No aliases or pre-existing profile are admitted, including directory junctions on Windows. */
function physicalDirectory(directory) {
  requireResult(
    path.isAbsolute(directory) && fs.realpathSync.native(directory) === directory,
    "admission",
  );
  let current = directory;
  while (true) {
    const info = fs.lstatSync(current);
    requireResult(info.isDirectory() && !info.isSymbolicLink(), "admission");
    const parent = path.dirname(current);
    if (parent === current) break;
    current = parent;
  }
  return fs.statSync(directory);
}

/** Called before ready, production module imports, partitions, or storage operations. */
function admitOrExit(app) {
  const started = performance.now();
  try {
    requireResult(
      process.platform === "win32" &&
        process.arch === "x64" &&
        process.versions.electron === "44.5.1",
      "admission",
    );
    requireResult(
      process.env.PASEO_CAPTURE_HARNESS_PROBE === "extension-auth-primitives",
      "admission",
    );
    requireResult(
      process.env.PASEO_CAPTURE_HARNESS_GROUP === "browser-profile" &&
        process.env.PASEO_CAPTURE_HARNESS_PHASE === "write",
      "admission",
    );
    const root = process.env.PASEO_CAPTURE_HARNESS_OWNED_ROOT;
    requireResult(typeof root === "string" && root.length > 0, "admission");
    const identity = physicalDirectory(root);
    requireResult(fs.readdirSync(root).length === 0, "admission");
    if (typeof process.getuid === "function")
      requireResult(identity.uid === process.getuid(), "admission");
    requireResult(
      !process.env.PASEO_CAPTURE_HARNESS_OUT_DIR ||
        process.env.PASEO_CAPTURE_HARNESS_OUT_DIR === path.join(root, "evidence"),
      "admission",
    );
    for (const child of ["profile", "session", "logs", "crashes", "tmp", "evidence", "extension"]) {
      fs.mkdirSync(path.join(root, child), { mode: 0o700 });
    }
    app.setPath("userData", path.join(root, "profile"));
    app.setPath("sessionData", path.join(root, "session"));
    app.setPath("logs", path.join(root, "logs"));
    app.setPath("crashDumps", path.join(root, "crashes"));
    app.setPath("temp", path.join(root, "tmp"));
    requireResult(app.getPath("userData") === path.join(root, "profile"), "admission");
    fs.writeFileSync(
      path.join(root, "evidence", "root-identity.json"),
      JSON.stringify({
        pid: process.pid,
        dev: identity.dev,
        ino: identity.ino,
        uid: identity.uid,
        startedEpochMs: Date.now(),
        fresh: true,
      }),
      { flag: "wx" },
    );
    return { root, identity, started };
  } catch {
    // Admission can fail before a writable evidence directory exists. Never print the raw error/path.
    process.stderr.write('{"phase":"admission","passed":false,"code":"admission"}\n');
    app.exit(1);
    process.exit(1);
  }
}

function copyFixture(root) {
  let size = 0;
  const hashes = [];
  for (const name of FIXTURE_FILES) {
    const source = path.join(__dirname, "extension-auth-primitives", name);
    const info = fs.lstatSync(source);
    requireResult(info.isFile() && !info.isSymbolicLink(), "admission");
    size += info.size;
    requireResult(size <= 64 * 1024, "admission");
    const bytes = fs.readFileSync(source);
    fs.writeFileSync(path.join(root, "extension", name), bytes, { flag: "wx", mode: 0o600 });
    hashes.push({ name, sha256: createHash("sha256").update(bytes).digest("hex") });
  }
  // Source identities are separate from API results; these are only the seven public fixture files.
  fs.writeFileSync(
    path.join(root, "evidence", "fixture-inputs.json"),
    JSON.stringify({ size, hashes }),
    { flag: "wx" },
  );
}

/** Race bounds the observation; retirement fences late continuations before any new operation. */
async function bounded(operation, milliseconds) {
  let timer;
  try {
    return await Promise.race([
      Promise.resolve().then(operation),
      new Promise((_, reject) => {
        timer = setTimeout(() => reject(new Error("deadline")), milliseconds);
      }),
    ]);
  } finally {
    clearTimeout(timer);
  }
}

/** Failed observations retain only these fixture booleans, never an extension payload. */
function readObservations(value) {
  if (value === undefined) return undefined;
  requireResult(value !== null && typeof value === "object" && !Array.isArray(value));
  const allowed = new Set([
    "popupListenerReady",
    "workerListenerReady",
    "popupAreaChanged",
    "popupGlobalChanged",
    "workerAreaChanged",
    "workerGlobalChanged",
    "popupValueVisible",
    "workerValueVisible",
    "callbackCompleted",
  ]);
  const result = {};
  for (const [key, observed] of Object.entries(value)) {
    requireResult(allowed.has(key) && typeof observed === "boolean");
    result[key] = observed;
  }
  return result;
}

function readResult(reply) {
  requireResult(reply && typeof reply === "object");
  if (reply.ok !== true) {
    const failure = new Error(ERROR_CODES.has(reply.code) ? reply.code : "runtime_error");
    failure.observations = readObservations(reply.observations);
    throw failure;
  }
  requireResult(reply.result?.completed === true);
  const result = {};
  const booleanFields = new Set([
    "completed",
    "changed",
    "removed",
    "replied",
    "disconnected",
    "ownOrigin",
    "present",
    "absent",
    "future",
    "frameAccepted",
    "popupListenerReady",
    "workerListenerReady",
    "popupAreaChanged",
    "popupGlobalChanged",
    "workerAreaChanged",
    "workerGlobalChanged",
    "popupValueVisible",
    "workerValueVisible",
    "valueVisible",
    "callbackCompleted",
  ]);
  for (const [key, value] of Object.entries(reply.result)) {
    if (booleanFields.has(key)) {
      requireResult(typeof value === "boolean");
      result[key] = value;
    } else {
      requireResult(key === "frameId" && value === 0);
      result[key] = value;
    }
  }
  return result;
}

async function phase(state, name, api, operation) {
  const started = performance.now();
  try {
    requireResult(!state.retired && started < state.admission.started + 40_000, "deadline");
    const pending = Promise.resolve().then(operation);
    state.pending.add(pending);
    void pending.then(
      () => state.pending.delete(pending),
      () => state.pending.delete(pending),
    );
    const result = await bounded(
      () => pending,
      Math.min(3000, state.admission.started + 40_000 - started),
    );
    requireResult(!state.retired, "deadline");
    state.results.push({
      phase: name,
      api,
      executed: true,
      passed: true,
      elapsedMs: performance.now() - started,
      ...result,
    });
    return result;
  } catch (error) {
    state.results.push({
      phase: name,
      api,
      executed: true,
      passed: false,
      elapsedMs: performance.now() - started,
      code: safeCode(error),
      observations: readObservations(error?.observations),
    });
    throw error;
  }
}

function setupNative(state, electron) {
  const { BrowserWindow, session, webContents } = electron;
  const { getPaseoBrowserProfileSession } = require("../dist/features/browser-profile.js");
  const { NativeBrowserViewOwner } = require("../dist/features/browser-views/owner.js");
  const {
    registerBrowserExtensionCompatibility,
  } = require("../dist/features/browser-extensions/compatibility.js");
  const {
    getPaseoBrowserWebviewRegistry,
    registerBrowserWebviewNavigationGuards,
  } = require("../dist/features/browser-webviews/index.js");
  const { BrowserKeyboard } = require("../dist/features/browser-keyboard/index.js");
  state.profile = getPaseoBrowserProfileSession(session);
  state.compatibility = registerBrowserExtensionCompatibility(state.profile);
  const keyboard = new BrowserKeyboard(getPaseoBrowserWebviewRegistry());
  keyboard.registerIpc();
  state.host = new BrowserWindow({
    show: false,
    webPreferences: {
      session: session.fromPartition("paseo-account-free-probe-host"),
      sandbox: true,
      contextIsolation: true,
      nodeIntegration: false,
    },
  });
  state.owner = new NativeBrowserViewOwner({
    profile: () => state.profile,
    preloadPath: () => path.join(__dirname, "../dist/features/browser-keyboard/guest-preload.js"),
    prepare(contents, host) {
      registerBrowserWebviewNavigationGuards(contents);
      keyboard.attach({ contents, hostContents: host.webContents });
      contents.setWindowOpenHandler(() => ({ action: "deny" }));
    },
  });
  state.owner.registerHost(state.host);
  const native = state.owner.create(state.host.webContents.id, {
    browserId: "account-free-probe",
    workspaceId: "account-free-probe",
    url: "about:blank",
  });
  state.guest = webContents.fromId(native.webContentsId);
  requireResult(
    state.guest?.session === state.profile &&
      state.host.webContents.session !== state.profile &&
      state.owner.owns(state.host.webContents.id, "account-free-probe"),
  );
  return {
    completed: true,
    nativeId: state.guest.id,
    hostId: state.host.webContents.id,
    sameProfile: true,
  };
}

async function loadFixture(state) {
  const { BrowserExtensionCatalog } = require("../dist/features/browser-extensions/catalog.js");
  const fixturePath = path.join(state.admission.root, "extension");
  state.profile.extensions.on("extension-loaded", (_event, extension) => {
    if (extension.path !== fixturePath) return;
    state.extension = extension;
    if (state.retired) {
      try {
        state.profile.extensions.removeExtension(extension.id);
      } catch {
        state.retirementError = true;
      }
    }
  });
  state.extension = await state.profile.extensions.loadExtension(fixturePath);
  requireResult(!state.retired, "deadline");
  const catalog = new BrowserExtensionCatalog(
    path.join(state.admission.root, "profile", "browser-extension-catalog.json"),
    path.join(state.admission.root, "profile", "browser-extensions"),
    {
      isLoaded: (id) => Boolean(state.profile.extensions.getExtension(id)),
      load: (directory) => state.profile.extensions.loadExtension(directory),
      unload: (id) => state.profile.extensions.removeExtension(id),
      // This probe never installs, updates or uninstalls managed Store files.
      uninstall: async () => {
        throw new Error("unexpected_result");
      },
    },
  );
  await catalog.remember(state.extension);
  requireResult(!state.retired, "deadline");
  return { completed: true };
}

async function openPopup(state) {
  const {
    openBrowserExtensionDocumentWindow,
  } = require("../dist/features/browser-extensions/document-window.js");
  await openBrowserExtensionDocumentWindow({
    owner: state.host,
    profile: state.profile,
    extension: state.extension,
    url: `chrome-extension://${state.extension.id}/popup.html`,
    show: false,
    focused: false,
    onCreated(popup) {
      if (state.retired) {
        popup.destroy();
        throw new Error("deadline");
      }
      state.popup = popup;
      state.compatibility.registerPopup(popup.webContents, state.guest);
    },
  });
  requireResult(!state.retired && state.popup.webContents.session === state.profile, "deadline");
  return { completed: true, popupId: state.popup.webContents.id, sameProfile: true };
}

function workerIdentity(state) {
  const workers = state.profile.serviceWorkers.getAllRunning();
  const match = Object.entries(workers).filter(
    ([, info]) => info.scriptUrl === `chrome-extension://${state.extension.id}/worker.js`,
  );
  requireResult(match.length === 1);
  const versionId = Number(match[0][0]);
  const worker = state.profile.serviceWorkers.getWorkerFromVersionID(versionId);
  // ServiceWorkerMain has no Session property. Both lookups are on the actual profile's serviceWorkers.
  requireResult(
    worker &&
      !worker.isDestroyed() &&
      worker.versionId === versionId &&
      worker.scriptURL === `chrome-extension://${state.extension.id}/worker.js`,
  );
  return { completed: true, workerVersionId: versionId, sameProfile: true };
}

async function runPrimitive(state, name) {
  requireResult(!state.retired, "deadline");
  return readResult(
    await state.popup.webContents.executeJavaScript(
      `globalThis.runPaseoPrimitive(${JSON.stringify(name)})`,
    ),
  );
}

/** A fresh document reads current state; no replay of a past storage event is expected. */
async function reopenAndRead(state) {
  const previous = state.popup;
  const previousContents = previous.webContents;
  const previousId = previousContents.id;
  const guest = state.guest;
  const retired = observeRetirement(previousContents, "destroyed", () =>
    previousContents.isDestroyed(),
  );
  try {
    previous.destroy();
    await retired.promise;
  } finally {
    retired.dispose();
  }
  requireResult(!state.retired, "deadline");
  await openPopup(state);
  requireResult(
    !state.retired &&
      previous.isDestroyed() &&
      state.popup.webContents.id !== previousId &&
      state.guest === guest &&
      !guest.isDestroyed() &&
      guest.session === state.profile,
  );
  const result = await runPrimitive(state, "session-area-reopen");
  return {
    ...result,
    reopened: true,
    previousPopupDestroyed: true,
    sameProfile: true,
    previousPopupId: previousId,
    popupId: state.popup.webContents.id,
    nativeId: guest.id,
  };
}

function observeRetirement(emitter, event, predicate) {
  let listener;
  const promise = new Promise((resolve) => {
    listener = () => {
      if (predicate()) resolve();
    };
    emitter.on(event, listener);
    listener();
  });
  return { promise, dispose: () => emitter.removeListener(event, listener), observe: listener };
}

function workersGone(state) {
  if (!state.extension) return true;
  return !Object.values(state.profile.serviceWorkers.getAllRunning()).some(
    (info) => info.scriptUrl === `chrome-extension://${state.extension.id}/worker.js`,
  );
}

function extensionDocumentsGone(state) {
  if (!state.extension) return true;
  const { webContents } = require("electron");
  return !webContents
    .getAllWebContents()
    .some(
      (contents) =>
        !contents.isDestroyed() &&
        contents.session === state.profile &&
        contents.getURL().startsWith(`chrome-extension://${state.extension.id}/`),
    );
}

/** Compute the unchanged retirement verdict after all teardown observations settle. */
function retirementResult(state, failures, started, startedEpochMs) {
  const windowsGone =
    (!state.popup || state.popup.isDestroyed()) && (!state.host || state.host.isDestroyed());
  const guestGone = !state.guest || state.guest.isDestroyed();
  const extensionGone =
    !state.extension || !state.profile.extensions.getExtension(state.extension.id);
  const workerGone = workersGone(state);
  const documentsGone = extensionDocumentsGone(state);
  const elapsedMs = performance.now() - started;
  return {
    phase: "cleanup",
    passed:
      failures.length === 0 &&
      !state.retirementError &&
      state.pending.size === 0 &&
      windowsGone &&
      guestGone &&
      extensionGone &&
      workerGone &&
      documentsGone &&
      elapsedMs < 5000,
    windowsGone,
    guestGone,
    extensionGone,
    workerGone,
    documentsGone,
    pendingOperations: state.pending.size,
    startedEpochMs,
    elapsedMs,
  };
}

/** No storage clearing: every partition belongs to the fresh admitted userData. */
async function retire(state) {
  const started = performance.now();
  const startedEpochMs = Date.now();
  state.retired = true;
  const failures = [];
  const observations = [];
  const contentsToObserve = new Set([
    state.popup?.webContents,
    state.host?.webContents,
    state.guest,
  ]);
  if (state.profile) {
    const { webContents } = require("electron");
    for (const contents of webContents.getAllWebContents()) {
      if (!contents.isDestroyed() && contents.session === state.profile)
        contentsToObserve.add(contents);
    }
  }
  for (const contents of contentsToObserve) {
    if (contents && !contents.isDestroyed())
      observations.push(observeRetirement(contents, "destroyed", () => contents.isDestroyed()));
  }
  if (state.profile)
    observations.push(
      observeRetirement(state.profile.serviceWorkers, "running-status-changed", () =>
        workersGone(state),
      ),
    );
  for (const action of [
    () => {
      if (state.popup && !state.popup.isDestroyed()) state.popup.destroy();
    },
    () => {
      if (state.owner?.owns(state.host.webContents.id, "account-free-probe"))
        state.owner.close(state.host.webContents.id, "account-free-probe");
    },
    () => {
      if (state.host && !state.host.isDestroyed()) state.host.destroy();
    },
    () => {
      if (state.extension) state.profile.extensions.removeExtension(state.extension.id);
    },
  ]) {
    try {
      action();
    } catch {
      failures.push(true);
    }
  }
  try {
    for (const observation of observations) observation.observe();
    await bounded(
      () =>
        Promise.all([
          ...observations.map((observation) => observation.promise),
          Promise.allSettled(state.pending),
        ]),
      Math.max(1, 5000 - (performance.now() - started)),
    );
  } catch {
    failures.push(true);
  } finally {
    for (const observation of observations) observation.dispose();
  }
  return retirementResult(state, failures, started, startedEpochMs);
}

async function run(admission) {
  const state = {
    admission,
    results: [],
    pending: new Set(),
    retired: false,
    retirementError: false,
  };
  let passed = false;
  try {
    const current = physicalDirectory(admission.root);
    requireResult(
      current.dev === admission.identity.dev && current.ino === admission.identity.ino,
      "admission",
    );
    copyFixture(admission.root);
    const electron = require("electron");
    requireResult(
      electron.app.getPath("userData") === path.join(admission.root, "profile"),
      "admission",
    );
    await phase(state, "native-profile", "NativeBrowserViewOwner", () =>
      setupNative(state, electron),
    );
    await phase(state, "extension-load", "extensions.loadExtension", () => loadFixture(state));
    await phase(state, "popup-load", "openBrowserExtensionDocumentWindow", () => openPopup(state));
    for (const [name, api] of PHASES) {
      await phase(state, name, api, () =>
        name === "session-area-reopen" ? reopenAndRead(state) : runPrimitive(state, name),
      );
      if (name === "worker-session") {
        await phase(state, "worker-identity", "serviceWorkers.getAllRunning", () =>
          workerIdentity(state),
        );
      }
    }
    requireResult(performance.now() - admission.started < 40_000, "deadline");
    passed = true;
  } catch (error) {
    state.results.push({ phase: "probe", passed: false, code: safeCode(error) });
  } finally {
    const primitivePassed = passed;
    const cleanup = await retire(state);
    passed = passed && cleanup.passed;
    const unrun = PHASES.filter(
      ([name]) => !state.results.some((result) => result.phase === name),
    ).map(([name, api]) => ({ phase: name, api, executed: false }));
    // Process/descendant exit and profile removal are independently checked by the Windows CI job.
    // In-process window/worker retirement alone cannot certify the inclusive five-second cleanup.
    const result = {
      primitivePassed,
      totalCleanupQualified: false,
      elapsedMs: performance.now() - admission.started,
      phases: [...state.results, ...unrun],
      cleanup,
    };
    fs.writeFileSync(
      path.join(admission.root, "evidence", "results.json"),
      JSON.stringify(result, null, 2),
      { flag: "wx" },
    );
  }
  if (!passed) throw new Error("unexpected_result");
}

function reportFatal() {
  process.stderr.write('{"phase":"probe","passed":false,"code":"runtime_error"}\n');
}

module.exports = { admitOrExit, run, reportFatal };

/**
 * Run only the storage-startup contract against the real product modules. Inputs must be the
 * owned public sentinel and an inspection-only worker preload; neither may emulate storage.
 */
async function runStorageObserverStartup({
  extensionPath,
  inspectionPreload,
  output,
  exerciseReloads = false,
  exerciseNaturalIdle = false,
}) {
  const { app, BrowserWindow, session, webContents } = require("electron");
  const assert = require("node:assert/strict");
  const {
    registerBrowserExtensionCompatibility,
  } = require("../dist/features/browser-extensions/compatibility.js");
  const {
    createBrowserTabProjection,
  } = require("../dist/features/browser-extensions/tab-projection.js");
  assert.equal(app.getPath("userData"), path.join(output, "profile"));
  assert.equal(
    JSON.parse(fs.readFileSync(path.join(extensionPath, "manifest.json"))).name,
    "Public observer sentinel A",
  );
  const profile = session.fromPartition("persist:public-product-storage-startup");
  const result = { pass: false, timeline: [], memory: [], errors: [] };
  const started = performance.now();
  const deadline = started + (exerciseNaturalIdle ? 33_000 : 12_000);
  const replies = new Map();
  let worker;
  let startupDone = false;
  let token = 0;
  const channel = "public-observer-probe:request";
  const mark = (kind, extra = {}) =>
    result.timeline.push({ kind, elapsedMs: performance.now() - started, ...extra });

  /** This separate inspector records public booleans; all Chrome calls use product preloads. */
  function inspect(event) {
    if (event.runningStatus !== "starting") return;
    worker = profile.serviceWorkers.getWorkerFromVersionID(event.versionId);
    assert(worker && worker.scope.startsWith("chrome-extension://"));
    worker.ipc.removeHandler(channel);
    worker.ipc.handle(channel, (_event, { method, args }) => {
      if (method === "entry-start" || method === "early-write-start" || method === "worker-ready")
        mark(method, { area: args.area });
      if (method === "early-writes-done") {
        assert.equal(args.local, true);
        assert.equal(args.session, true);
        startupDone = true;
        result.nativeReadbacks = { local: true, session: true };
      }
      if (method === "command-result") {
        const reply = replies.get(args.requestId);
        assert(reply);
        replies.delete(args.requestId);
        reply(args.value);
      }
      return true;
    });
  }
  async function waitUntil(predicate) {
    while (!predicate()) {
      assert(performance.now() < deadline, "Original storage fixture deadline");
      await new Promise((resolve) => setTimeout(resolve, 20));
    }
  }
  async function snapshot() {
    const requestId = String(++token);
    const response = new Promise((resolve) => replies.set(requestId, resolve));
    worker.send("public-observer-probe:command", { requestId, command: "report" });
    return bounded(() => response, Math.max(1, deadline - performance.now()));
  }
  profile.serviceWorkers.on("running-status-changed", inspect);
  // Capture original method identities before the product preload runs, without replacing events.
  profile.registerPreloadScript({ type: "service-worker", filePath: inspectionPreload });
  const compatibility = registerBrowserExtensionCompatibility(profile, {
    onStorageFailure: (_id, error) => {
      result.errors.push(error.message);
    },
    onStorageReady: () => mark("product-observer-ready"),
  });
  const windowsBefore = BrowserWindow.getAllWindows().map((window) => window.id);
  try {
    const extension = await profile.extensions.loadExtension(extensionPath);
    await compatibility.waitUntilReady(extension);
    await waitUntil(() => startupDone);
    let counts;
    do {
      assert(performance.now() < deadline, "Original storage fixture deadline");
      counts = await snapshot();
    } while (counts.counts.local.aggregate !== 1 || counts.counts.session.aggregate !== 1);
    assert.deepEqual(counts.counts, {
      local: { aggregate: 1, area: 1 },
      session: { aggregate: 1, area: 1 },
    });
    assert.equal(counts.methodsSame, true);
    assert.equal(counts.invalid, 0);
    assert.equal(counts.removedCallbackCalls, 0);
    for (let i = 0; i < counts.order.length; i += 2) {
      assert.equal(counts.order[i].split(":")[1], "area");
      assert.equal(counts.order[i + 1].split(":")[1], "aggregate");
      assert.equal(counts.order[i].split(":")[0], counts.order[i + 1].split(":")[0]);
    }
    const sequence = result.timeline.map((row) => row.kind);
    assert(sequence.indexOf("product-observer-ready") < sequence.indexOf("entry-start"));
    const readyIndex = sequence.indexOf("worker-ready");
    assert.equal(result.timeline.filter((row) => row.kind === "early-write-start").length, 2);
    assert(result.timeline.every((row, i) => row.kind !== "early-write-start" || i < readyIndex));
    assert.deepEqual(
      BrowserWindow.getAllWindows().map((window) => window.id),
      windowsBefore,
    );
    assert.deepEqual(createBrowserTabProjection(profile).list(), []);
    const contexts = webContents
      .getAllWebContents()
      .filter((contents) => contents.session === profile);
    assert.equal(contexts.length, 1);
    assert.equal(contexts[0].getURL(), extension.url + "manifest.json");
    assert.equal(BrowserWindow.fromWebContents(contexts[0]), null);
    if (exerciseReloads) {
      await require("./extension-auth-primitives/storage-reloads.js")({
        profile,
        extension,
        observer: contexts[0],
        currentWorker: () => worker,
        naturalIdle: exerciseNaturalIdle,
        waitUntil,
        snapshot,
        result,
      });
    }
    result.callbacks = counts;
    result.windowless = true;
    result.memory = app.getAppMetrics();
    result.pass = true;
  } catch (error) {
    result.errors.push(error.message);
  } finally {
    compatibility.disposeStorageObservers();
    profile.serviceWorkers.removeListener("running-status-changed", inspect);
    try {
      await waitUntil(
        () =>
          Object.keys(profile.serviceWorkers.getAllRunning()).length === 0 &&
          !webContents.getAllWebContents().some((contents) => contents.session === profile),
      );
      result.nativeTeardown = true;
    } catch (error) {
      result.errors.push(error.message);
    }
    result.pass = result.pass && result.errors.length === 0 && result.nativeTeardown === true;
    result.elapsedMs = performance.now() - started;
  }
  return result;
}
module.exports.runStorageObserverStartup = runStorageObserverStartup;
