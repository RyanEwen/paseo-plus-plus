/* global chrome */
(() => {
  const codes = new Set(["missing_binding", "runtime_error", "unexpected_result", "deadline"]);
  const areaKeys = { worker: "paseo-probe-area-worker", popup: "paseo-probe-area-popup" };
  const areaValue = "public-area-sentinel";
  function requireResult(value) {
    if (!value) throw new Error("unexpected_result");
  }
  function errorCode(error) {
    return codes.has(error?.message) ? error.message : "runtime_error";
  }
  function callbackCall(namespace, method, ...args) {
    if (typeof chrome[namespace]?.[method] !== "function") {
      throw new Error("missing_binding");
    }
    return new Promise((resolve, reject) => {
      chrome[namespace][method](...args, (value) => {
        if (chrome.runtime.lastError) reject(new Error("runtime_error"));
        else resolve(value);
      });
    });
  }
  async function sessionStorage(key) {
    if (!chrome.storage?.session || !chrome.storage?.onChanged) {
      throw new Error("missing_binding");
    }
    let removeListener;
    const changed = new Promise((resolve) => {
      const listener = (changes, area) => {
        if (area === "session" && changes[key]?.newValue === "public-fixture-sentinel") {
          resolve(true);
        }
      };
      chrome.storage.onChanged.addListener(listener);
      removeListener = () => chrome.storage.onChanged.removeListener(listener);
    });
    try {
      await chrome.storage.session.set({ [key]: "public-fixture-sentinel" });
      requireResult((await chrome.storage.session.get(key))[key] === "public-fixture-sentinel");
      await changed;
      await chrome.storage.session.remove(key);
      requireResult(!Object.hasOwn(await chrome.storage.session.get(key), key));
      return { completed: true, changed: true, removed: true };
    } finally {
      removeListener?.();
    }
  }
  function sessionCall(method, argument) {
    if (typeof chrome.storage?.session?.[method] !== "function") {
      throw new Error("missing_binding");
    }
    return new Promise((resolve, reject) => {
      chrome.storage.session[method](argument, (value) => {
        if (chrome.runtime.lastError) reject(new Error("runtime_error"));
        else resolve(value);
      });
    });
  }
  /** Attach before signaling readiness; an expired observer cannot authorize a later write. */
  function observeSessionArea(key) {
    const areaEvent = chrome.storage?.session?.onChanged;
    const globalEvent = chrome.storage?.onChanged;
    if (
      typeof areaEvent?.addListener !== "function" ||
      typeof areaEvent?.removeListener !== "function" ||
      typeof globalEvent?.addListener !== "function" ||
      typeof globalEvent?.removeListener !== "function"
    ) {
      throw new Error("missing_binding");
    }
    let active = true;
    let areaChanged = false;
    let globalChanged = false;
    let finish;
    let timer;
    const delivery = new Promise((resolve) => {
      finish = resolve;
    });
    function onArea(changes) {
      if (changes[key]?.newValue !== areaValue) return;
      areaChanged = true;
      if (globalChanged) finish(true);
    }
    function onGlobal(changes, area) {
      if (area !== "session" || changes[key]?.newValue !== areaValue) return;
      globalChanged = true;
      if (areaChanged) finish(true);
    }
    function dispose() {
      active = false;
      clearTimeout(timer);
      areaEvent.removeListener(onArea);
      globalEvent.removeListener(onGlobal);
      finish(false);
    }
    function assertActive() {
      if (!active) throw new Error("deadline");
    }
    try {
      areaEvent.addListener(onArea);
      globalEvent.addListener(onGlobal);
    } catch (error) {
      dispose();
      throw error;
    }
    // Resolve cancellation rather than reject an unawaited readiness-period promise.
    timer = setTimeout(dispose, 2500);
    return {
      assertActive,
      dispose,
      snapshot: () => ({ areaChanged, globalChanged }),
      async wait() {
        const received = await delivery;
        assertActive();
        requireResult(received);
        return { areaChanged, globalChanged };
      },
    };
  }
  async function alarmsAbsent() {
    const cleared = await callbackCall("alarms", "clear", "paseo-probe-absent");
    const absent = await callbackCall("alarms", "get", "paseo-probe-absent");
    requireResult(cleared === false && absent === undefined);
    return { completed: true, absent: true };
  }
  async function alarmsFuture() {
    const when = Date.now() + 60_000;
    await callbackCall("alarms", "create", "paseo-probe-future", { when });
    const alarm = await callbackCall("alarms", "get", "paseo-probe-future");
    requireResult(alarm?.name === "paseo-probe-future" && alarm.scheduledTime === when);
    requireResult((await callbackCall("alarms", "clear", "paseo-probe-future")) === true);
    requireResult((await callbackCall("alarms", "get", "paseo-probe-future")) === undefined);
    return { completed: true, future: true, removed: true };
  }
  globalThis.paseoProbe = {
    requireResult,
    errorCode,
    sessionStorage,
    alarmsAbsent,
    alarmsFuture,
    areaKeys,
    areaValue,
    sessionCall,
    observeSessionArea,
  };
})();
