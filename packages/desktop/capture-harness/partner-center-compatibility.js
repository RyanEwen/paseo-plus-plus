const fs = require("node:fs");
const path = require("node:path");
const { createHash } = require("node:crypto");
const { app, session } = require("electron");

/** Account-free, one-use public-entry observation. It never loads an existing profile. */
class PartnerCenterCompatibilityProbe {
  #admission;
  #result = { completed: false, arms: [] };
  #phase = "admission";

  #require(condition, code = "identity") {
    if (!condition) throw new Error(code);
  }

  #hash(file) {
    return createHash("sha256").update(fs.readFileSync(file)).digest("hex");
  }

  /** Admit an empty physical directory before any session or production module import. */
  admitOrExit(electronApp) {
    try {
      this.#require(process.platform === "linux" && process.arch === "x64");
      this.#require(process.versions.electron === "44.5.1");
      const root = process.env.PASEO_CAPTURE_HARNESS_OWNED_ROOT;
      this.#require(typeof root === "string" && path.isAbsolute(root));
      this.#require(fs.realpathSync.native(root) === root);
      this.#require(fs.readdirSync(root).length === 0);
      let current = root;
      while (true) {
        this.#require(!fs.lstatSync(current).isSymbolicLink());
        const parent = path.dirname(current);
        if (parent === current) break;
        current = parent;
      }
      fs.mkdirSync(path.join(root, "evidence"), { mode: 0o700 });
      this.#admission = { root };
      const manifest = JSON.parse(fs.readFileSync(process.env.PASEO_PUBLIC_PROBE_BINDINGS, "utf8"));
      for (const [file, sha256] of Object.entries(manifest.files)) {
        this.#require(this.#hash(file) === sha256, "input_changed");
      }
      for (const name of ["profile", "session", "logs", "crashes", "tmp"]) {
        fs.mkdirSync(path.join(root, name), { mode: 0o700 });
      }
      for (const [key, name] of [
        ["userData", "profile"],
        ["sessionData", "session"],
        ["logs", "logs"],
        ["crashDumps", "crashes"],
        ["temp", "tmp"],
      ]) {
        electronApp.setPath(key, path.join(root, name));
      }
      const { resolveDesktopDistribution } = require(manifest.distribution);
      const distribution = resolveDesktopDistribution({ paseoPreview: true });
      electronApp.setName(distribution.appName);
      this.#require(electronApp.getVersion() === manifest.version, "app_version");
      this.#admission = { root, manifest, distribution };
      return this.#admission;
    } catch (error) {
      this.#publishFailure(error);
      electronApp.exit(1);
      process.exit(1);
    }
  }

  /** Only declared fixed failures can cross the process boundary. */
  #publishFailure(error) {
    const codes = new Set([
      "identity",
      "input_changed",
      "app_version",
      "deadline",
      "navigation",
      "preload",
      "renderer",
      "headers",
    ]);
    this.#result.failure = {
      phase: this.#phase,
      code: codes.has(error?.message) ? error.message : "runtime_error",
    };
    if (this.#admission) {
      fs.writeFileSync(
        path.join(this.#admission.root, "evidence", "results.json"),
        `${JSON.stringify(this.#result, null, 2)}\n`,
        { mode: 0o600 },
      );
    }
  }

  /** Remove only the exact native app/Electron product tokens, preserving the runtime Chrome/OS fields. */
  #candidate(defaultUA) {
    const appToken = `${this.#admission.distribution.appName.replaceAll(" ", "")}/${app.getVersion()}`;
    const electronToken = `Electron/${process.versions.electron}`;
    const tokens = defaultUA.split(" ");
    this.#require(tokens.filter((token) => token === appToken).length === 1);
    this.#require(tokens.filter((token) => token === electronToken).length === 1);
    this.#require(tokens.includes(`Chrome/${process.versions.chrome}`));
    return tokens.filter((token) => token !== appToken && token !== electronToken).join(" ");
  }

  /** Retain only browser identity headers, with strict size/type limits, never cookies or request URLs. */
  #identityHeaders(headers) {
    const result = {};
    const names = new Set([
      "user-agent",
      "sec-ch-ua",
      "sec-ch-ua-mobile",
      "sec-ch-ua-platform",
      "sec-ch-ua-full-version-list",
    ]);
    for (const [name, value] of Object.entries(headers)) {
      const key = name.toLowerCase();
      if (!names.has(key)) continue;
      this.#require(typeof value === "string" && value.length <= 1024, "headers");
      result[key] = value;
    }
    return result;
  }

  /** One arm uses a fresh session; the supplied harness helpers are byte-bound to the current ROOT guards. */
  async #observe(label, helpers) {
    this.#phase = label;
    const { root, manifest } = this.#admission;
    const partition = `paseo-public-${label}`;
    const profile = session.fromPartition(partition);
    this.#require(!profile.isPersistent());
    this.#require(profile.extensions.getAllExtensions().length === 0);
    const nativeUA = profile.getUserAgent();
    const expectedUA = label === "default" ? nativeUA : this.#candidate(nativeUA);
    if (label === "chromium-candidate") profile.setUserAgent(expectedUA);
    const { win } = helpers.createInactiveHarnessWindow({
      width: 800,
      height: 600,
      webPreferences: {
        partition: `paseo-public-host-${label}`,
        webviewTag: true,
        nodeIntegration: false,
        contextIsolation: true,
        sandbox: true,
        webSecurity: true,
      },
    });
    helpers.installHarnessWebviewGuards(win, { preloadPath: manifest.preload });
    const tracker = helpers.trackAttachedGuests(win);
    const attached = tracker.waitForAttachedGuests(1);
    let guest;
    let timer;
    let callbackFailure = null;
    let retired = false;
    const wire = [];
    let finalStatus = null;
    try {
      await Promise.race([
        (async () => {
          await win.loadFile(manifest.html, {
            query: {
              profilePartition: partition,
              profileBrowserIds: `public-${label}`,
              targetUrl: "about:blank",
            },
          });
          [guest] = await attached;
          this.#require(guest.session === profile && guest.hostWebContents === win.webContents);
          this.#require(guest.getType() === "webview");
          guest.setWindowOpenHandler(() => ({ action: "deny" }));
          guest.once("preload-error", () => {
            callbackFailure = "preload";
          });
          guest.once("render-process-gone", () => {
            callbackFailure = "renderer";
          });
          const filter = { urls: ["https://*/*"] };
          profile.webRequest.onBeforeSendHeaders(filter, (details, callback) => {
            try {
              if (
                !retired &&
                details.webContentsId === guest.id &&
                details.resourceType === "mainFrame"
              ) {
                this.#require(wire.length < 12, "headers");
                wire.push(this.#identityHeaders(details.requestHeaders));
              }
            } catch {
              callbackFailure = "headers";
            } finally {
              callback({ requestHeaders: details.requestHeaders });
            }
          });
          profile.webRequest.onHeadersReceived(filter, (details, callback) => {
            if (
              !retired &&
              details.webContentsId === guest.id &&
              details.resourceType === "mainFrame"
            ) {
              finalStatus = details.statusCode;
            }
            callback({});
          });
          try {
            await guest.loadURL("https://partner.microsoft.com/");
          } catch {
            throw new Error(callbackFailure || "navigation");
          }
          if (callbackFailure) throw new Error(callbackFailure);
          const page = await guest.executeJavaScript(`({
            title: document.title.slice(0, 160),
            finalOrigin: location.origin,
            denialMarker: /access\\s*denied|you don.t have permission to access/i.test(
              document.title + "\\n" + (document.body?.textContent || "").slice(0, 4096)
            ),
            userAgent: navigator.userAgent,
            clientHints: navigator.userAgentData?.toJSON() || null
          })`);
          this.#require(!retired, "deadline");
          this.#require(page.userAgent === expectedUA);
          this.#require(
            typeof page.finalOrigin === "string" && page.finalOrigin.startsWith("https://"),
          );
          this.#require(Number.isInteger(finalStatus) && wire.length > 0, "headers");
          const observation = { label, responseStatus: finalStatus, ...page, wireIdentity: wire };
          this.#result.arms.push(observation);
          fs.writeFileSync(
            path.join(root, "evidence", "results.json"),
            `${JSON.stringify(this.#result, null, 2)}\n`,
            { mode: 0o600 },
          );
        })(),
        new Promise((_, reject) => {
          timer = setTimeout(() => reject(new Error("deadline")), 12000);
        }),
      ]);
    } finally {
      retired = true;
      clearTimeout(timer);
      profile.webRequest.onBeforeSendHeaders(null);
      profile.webRequest.onHeadersReceived(null);
      if (!win.isDestroyed()) win.destroy();
    }
  }

  /** Two sequential page loads only. A denial is a recorded outcome; unexpected failures stop the run. */
  async run(admission, helpers) {
    try {
      this.#require(admission === this.#admission);
      this.#result.runtime = {
        electron: process.versions.electron,
        chromium: process.versions.chrome,
        platform: process.platform,
        sourceCommit: admission.manifest.commit,
        distributionName: admission.distribution.appName,
        appVersion: app.getVersion(),
      };
      await this.#observe("default", helpers);
      await this.#observe("chromium-candidate", helpers);
      this.#result.completed = true;
      fs.writeFileSync(
        path.join(admission.root, "evidence", "results.json"),
        `${JSON.stringify(this.#result, null, 2)}\n`,
        { mode: 0o600 },
      );
    } catch (error) {
      this.#publishFailure(error);
      throw error;
    }
  }

  reportFatal() {
    // The account-free path already saved its fixed failure. Never print native or page errors.
  }
}

module.exports = new PartnerCenterCompatibilityProbe();
