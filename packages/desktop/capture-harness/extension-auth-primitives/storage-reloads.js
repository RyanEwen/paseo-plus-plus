const assert = require("node:assert/strict");

/** Exercise real DOM guest reloads and one native worker restart using only owned public pages. */
module.exports = async function exerciseStorageReloads({
  profile,
  extension,
  observer,
  currentWorker,
  waitUntil,
  snapshot,
  result,
  naturalIdle = false,
}) {
  const { BrowserWindow } = require("electron");
  const partition = "persist:public-product-storage-startup";
  const events = [];
  const statuses = [];
  result.reloads = { completed: 0, events, statuses, restartProved: false };
  let host;
  let guest;
  let stopped;
  for (const name of [
    "destroyed",
    "render-process-gone",
    "preload-error",
    "did-start-navigation",
  ]) {
    observer.on(name, (_event, details) => {
      events.push({
        name,
        elapsedMs: performance.now(),
        ...(name === "render-process-gone"
          ? { reason: details.reason, exitCode: details.exitCode }
          : {}),
      });
    });
  }
  const status = (details) =>
    statuses.push({ versionId: details.versionId, status: details.runningStatus });
  profile.serviceWorkers.on("running-status-changed", status);
  // The existing fixture origin is intercepted only inside this disposable session.
  profile.protocol.handle("https", (request) => {
    assert.equal(new URL(request.url).origin, "https://observer-probe.invalid");
    return new Response(
      "<!doctype html><title>Owned public form</title><form><input name='email'></form>",
      {
        headers: { "content-type": "text/html" },
      },
    );
  });
  try {
    host = new BrowserWindow({
      show: false,
      webPreferences: {
        sandbox: true,
        contextIsolation: true,
        nodeIntegration: false,
        webviewTag: true,
      },
    });
    const attached = new Promise((resolve) =>
      host.webContents.once("did-attach-webview", (_event, contents) => resolve(contents)),
    );
    await host.loadURL(
      "data:text/html," +
        encodeURIComponent(
          `<webview partition="${partition}" src="https://observer-probe.invalid/form.html"></webview>`,
        ),
    );
    guest = await attached;
    await waitUntil(() => !guest.isLoadingMainFrame());
    assert.equal(guest.session, profile);
    for (let i = 0; i < 12; i++) {
      const loaded = new Promise((resolve) => guest.once("did-finish-load", resolve));
      guest.reload();
      await loaded;
      assert(profile.extensions.getExtension(extension.id), "Runtime unloaded during guest reload");
      assert(!observer.isDestroyed(), "Observer destroyed during guest reload");
      assert.equal(events.length, 0, "Observer lifecycle changed during guest reload");
      await snapshot();
      result.reloads.completed++;
    }
    const readyBefore = result.timeline.filter((row) => row.kind === "worker-ready").length;
    const worker = currentWorker();
    const versionId = worker.versionId;
    if (!naturalIdle) {
      observer.debugger.attach("1.3");
      await observer.debugger.sendCommand("ServiceWorker.enable");
      await observer.debugger.sendCommand("ServiceWorker.stopWorker", {
        versionId: String(versionId),
      });
    }
    result.reloads.stopMode = naturalIdle ? "native-idle" : "explicit-CDP-stop";
    await waitUntil(
      () =>
        statuses.some((row) => row.versionId === versionId && row.status === "stopped") &&
        !profile.serviceWorkers.getAllRunning()[versionId],
    );
    stopped = true;
    await observer.executeJavaScript(
      "chrome.storage.local.set({'observer-public-reload-wakeup':'public-sentinel'}).then(()=>true)",
    );
    await waitUntil(
      () =>
        Object.keys(profile.serviceWorkers.getAllRunning()).length === 1 &&
        result.timeline.filter((row) => row.kind === "worker-ready").length > readyBefore,
    );
    // Early native writes are unchanged values after restart; the wake-up write is the new event.
    let counters;
    do {
      counters = await snapshot();
    } while (counters.counts.local.aggregate !== 1);
    assert.equal(counters.counts.local.area, 1);
    assert.equal(counters.methodsSame, true);
    assert.equal(counters.invalid, 0);
    assert.equal(events.length, 0);
    assert(profile.extensions.getExtension(extension.id));
    result.reloads.restartProved = stopped;
    result.reloads.callbacksAfterRestart = counters.counts;
  } finally {
    if (!observer.isDestroyed() && observer.debugger.isAttached()) observer.debugger.detach();
    profile.serviceWorkers.removeListener("running-status-changed", status);
    if (host && !host.isDestroyed()) host.destroy();
    profile.protocol.unhandle("https");
  }
};
