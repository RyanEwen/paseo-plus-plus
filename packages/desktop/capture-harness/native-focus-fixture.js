const assert = require("node:assert/strict");
const { spawn } = require("node:child_process");
const { appendFileSync, readFileSync } = require("node:fs");
const path = require("node:path");
const { BrowserWindow } = require("electron");
const now = () => process.hrtime.bigint().toString();

/** Read a child birth token before signaling only that fixture-owned process. */
function birth(pid) {
  try {
    const stat = readFileSync(`/proc/${pid}/stat`, "utf8");
    return stat.slice(stat.lastIndexOf(")") + 2).split(" ")[19];
  } catch {
    return undefined;
  }
}

/** Observe ordinary restore focus before allowing capture, without issuing any input.
 * Linux monotonic timestamps bracket native XGetInputFocus samples and Electron
 * focus events. The finite observer proves ordering within measured windows only.
 */
async function startNativeRestoreFocusObserver({ host, contents, outDir, record, step }) {
  assert.equal(process.platform, "linux");
  assert.equal(process.env.PASEO_BROWSER_FIXTURE_PRIVATE_DISPLAY, "1");
  assert.equal(BrowserWindow.fromWebContents(contents), host);
  const nativeWindowId = host.getNativeWindowHandle().readUInt32LE(0);
  const events = [];
  const removers = [];
  const pending = new Map();
  const readers = new Set();
  let latestOS;
  let restoreRequestedNs;
  let beforeCaptureSnapshot;
  let afterCaptureSnapshot;
  let buffer = "";
  let stopped = false;
  let observerError;
  let readyResolve;
  let readyReject;
  const ready = new Promise((resolve, reject) => {
    readyResolve = resolve;
    readyReject = reject;
  });
  const child = spawn(
    "python3",
    [path.join(__dirname, "private-display-pointer.py"), "observe-focus", String(nativeWindowId)],
    {
      stdio: ["pipe", "pipe", "pipe"],
    },
  );
  const childBirth = birth(child.pid);
  let closed = false;
  const exited = new Promise((resolve) =>
    child.once("close", (code) => {
      closed = true;
      resolve(code);
    }),
  );

  /** Snapshot all actual logical receivers, retaining creator/native identity. */
  function logical() {
    return {
      nativeWindowId,
      hostWindowId: host.id,
      hostContentsId: host.webContents.id,
      guestContentsId: contents.id,
      nativeOwnerWindowId: BrowserWindow.fromWebContents(contents)?.id,
      hostFocused: host.isFocused(),
      mainFocused: host.webContents.isFocused(),
      guestFocused: contents.isFocused(),
      visible: host.isVisible(),
      minimized: host.isMinimized(),
    };
  }
  function notify() {
    for (const reader of readers) reader();
  }
  function fail(error) {
    observerError = error;
    readyReject(error);
    for (const waiter of pending.values()) waiter.reject(error);
    pending.clear();
    notify();
  }
  function mark(stage) {
    const value = { monotonicNs: now(), logical: logical() };
    if (stage === "restore-invoked") restoreRequestedNs = value.monotonicNs;
    record(`restore-focus:${stage}`, "observed", value);
  }
  for (const [name, target, names] of [
    ["host", host, ["focus", "blur", "show", "hide", "minimize", "restore"]],
    ["main", host.webContents, ["focus", "blur"]],
    ["guest", contents, ["focus", "blur"]],
  ]) {
    for (const event of names) {
      const listener = () => {
        const value = { source: name, event, monotonicNs: now(), logical: logical() };
        events.push(value);
        record("restore-focus:electron-event", "observed", value);
        notify();
      };
      target.on(event, listener);
      removers.push(() => target.removeListener(event, listener));
    }
  }
  child.stderr.on("data", (chunk) => {
    appendFileSync(path.join(outDir, "native-focus-observer-stderr.txt"), chunk);
  });
  child.stdout.on("data", (chunk) => {
    buffer += chunk.toString();
    if (buffer.length > 65536) return fail(new Error("Native focus observer line limit exceeded"));
    let newline;
    while ((newline = buffer.indexOf("\n")) !== -1) {
      const line = buffer.slice(0, newline);
      buffer = buffer.slice(newline + 1);
      try {
        const value = JSON.parse(line);
        const receivedMonotonicNs = now();
        appendFileSync(
          path.join(outDir, "native-focus-observer.jsonl"),
          `${JSON.stringify({ ...value, receivedMonotonicNs })}\n`,
        );
        if (value.sample) latestOS = value.sample;
        if (value.state === "ready") readyResolve();
        if (value.state === "checkpoint") {
          pending.get(value.label)?.resolve({ ...value, receivedMonotonicNs });
          pending.delete(value.label);
        }
        notify();
      } catch (error) {
        fail(error);
      }
    }
  });
  child.once("error", fail);
  child.once("exit", (code) => {
    if (!stopped) fail(new Error(`Native focus observer exited before cleanup: ${code}`));
  });

  /** Request one read-only native checkpoint, with parent timing and widget identity. */
  async function checkpoint(label) {
    if (observerError) throw observerError;
    const requestedMonotonicNs = now();
    const response = await step(
      `restore-focus:${label}:native-sample`,
      () =>
        new Promise((resolve, reject) => {
          pending.set(label, { resolve, reject });
          child.stdin.write(`${JSON.stringify({ label })}\n`);
        }),
      2500,
    );
    const clockAligned =
      BigInt(response.sample.focusQueryStartedMonotonicNs) >= BigInt(requestedMonotonicNs) &&
      BigInt(response.sample.recordedMonotonicNs) <= BigInt(response.receivedMonotonicNs);
    const value = {
      label,
      requestedMonotonicNs,
      response,
      widget: response.sample.nativeWindow,
      logical: logical(),
      completedMonotonicNs: now(),
      clockAligned,
    };
    record(`restore-focus:${label}`, "observed", value);
    assert.equal(
      clockAligned,
      true,
      "Linux native sample clock lies inside parent request/response bracket",
    );
    assert.equal(value.widget.window, nativeWindowId);
    assert.equal(value.widget.geometryAvailable, true);
    assert.equal(value.logical.nativeOwnerWindowId, host.id);
    return value;
  }

  /** Admit an observed post-restore focus event matched by actual OS/WM and logical state.
   * No quiet-period sleep, forced activation or requirement to remain unfocused.
   * If normal private WM focus cannot be acknowledged, stop before capture.
   */
  async function admit() {
    await checkpoint("presentation-ack");
    await step(
      "restore-focus:capture-free-admission",
      () =>
        new Promise((resolve, reject) => {
          const timer = setTimeout(
            () => finish(new Error("No matched capture-free restore focus acknowledgment")),
            2000,
          );
          const finish = (error) => {
            clearTimeout(timer);
            readers.delete(check);
            if (error) reject(error);
            else resolve();
          };
          const check = () => {
            if (observerError) return finish(observerError);
            const state = logical();
            const focused = events.some(
              (event) =>
                event.event === "focus" && BigInt(event.monotonicNs) >= BigInt(restoreRequestedNs),
            );
            if (
              focused &&
              latestOS?.focusWindowAncestry.includes(nativeWindowId) &&
              latestOS.activeWindow === nativeWindowId &&
              state.hostFocused &&
              (state.mainFocused || state.guestFocused)
            )
              finish();
          };
          readers.add(check);
          check();
        }),
      3000,
    );
    const value = await checkpoint("capture-free-admitted");
    record("restore-focus:admission", "observed", {
      restoreRequestedNs,
      events,
      latestOS,
      logical: logical(),
    });
    return value;
  }

  /** Bound an exit observation without changing focus or leaving an unowned timer. */
  async function waitForExit(milliseconds) {
    if (closed) return true;
    let timer;
    try {
      return await Promise.race([
        exited.then(() => true),
        new Promise((resolve) => {
          timer = setTimeout(() => resolve(false), milliseconds);
        }),
      ]);
    } finally {
      clearTimeout(timer);
    }
  }

  /** Stop only this recorded child, and detach listeners before host teardown. */
  async function stop() {
    if (stopped) return;
    stopped = true;
    for (const remove of removers) remove();
    if (child.exitCode === null) child.stdin.end(`${JSON.stringify({ stop: true })}\n`);
    if (!(await waitForExit(800)) && childBirth && birth(child.pid) === childBirth)
      child.kill("SIGTERM");
    if (!(await waitForExit(500)) && childBirth && birth(child.pid) === childBirth)
      child.kill("SIGKILL");
    const acknowledged = await waitForExit(500);
    record("restore-focus:cleanup", "observed", {
      observerPid: child.pid,
      observerBirth: childBirth,
      exitCode: child.exitCode,
      acknowledged,
    });
    assert.equal(acknowledged, true, "Owned native focus observer exited before host cleanup");
  }

  try {
    await step("restore-focus:observer-ready", () => ready, 2500);
    await checkpoint("before-restore");
  } catch (error) {
    await stop();
    throw error;
  }
  return {
    mark,
    admit,
    stop,
    async beforeCapture() {
      beforeCaptureSnapshot = await checkpoint("before-capture");
    },
    async afterCapture() {
      afterCaptureSnapshot = await checkpoint("after-capture");
    },
    assertCaptureFocus() {
      assert.equal(
        afterCaptureSnapshot.response.sample.focusWindow,
        beforeCaptureSnapshot.response.sample.focusWindow,
        "Actual OS focus unchanged across capture",
      );
      assert.equal(
        afterCaptureSnapshot.response.sample.activeWindow,
        beforeCaptureSnapshot.response.sample.activeWindow,
        "Actual WM active client unchanged across capture",
      );
      assert.equal(
        afterCaptureSnapshot.logical.hostFocused,
        beforeCaptureSnapshot.logical.hostFocused,
      );
      assert.equal(
        afterCaptureSnapshot.logical.mainFocused,
        beforeCaptureSnapshot.logical.mainFocused,
      );
      assert.equal(
        afterCaptureSnapshot.logical.guestFocused,
        beforeCaptureSnapshot.logical.guestFocused,
      );
    },
  };
}

module.exports = { startNativeRestoreFocusObserver };
