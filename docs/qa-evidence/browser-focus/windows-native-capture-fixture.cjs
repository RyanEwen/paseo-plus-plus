const { app, BrowserWindow, WebContentsView, nativeImage, screen } = require("electron");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const out = process.env.PASEO_VIEW_PROBE_OUT;
const home = fs.mkdtempSync(path.join(os.tmpdir(), "paseo-native-view-probe-"));
app.setPath("userData", home);
const rows = [];
let current;
const delay = (ms) => new Promise((r) => setTimeout(r, ms));
const page =
  "data:text/html," +
  encodeURIComponent(
    '<style>body{margin:0;background:white}#top{position:absolute;top:0;width:100%;height:40px;background:rgb(17,34,51)}#bottom{position:absolute;top:1450px;width:100%;height:47px;background:rgb(204,85,34)}</style><div id="top"></div><div id="bottom"></div><input id="draft" value="unsaved fixture draft">',
  );
async function inspect(win, guest) {
  return {
    windowVisible: win.isVisible(),
    windowMinimized: win.isMinimized(),
    windowFocused: win.isFocused(),
    throttling: guest.getBackgroundThrottling(),
    ...(await guest.executeJavaScript(
      "({width:innerWidth,height:innerHeight,dpr:devicePixelRatio,visibility:document.visibilityState,draft:draft.value})",
    )),
  };
}
async function run(state) {
  const win = new BrowserWindow({
    title: "Owned native view capture fixture",
    width: 900,
    height: 650,
    show: false,
    skipTaskbar: true,
    webPreferences: { sandbox: true },
  });
  current = win;
  const view = new WebContentsView({
    webPreferences: {
      sandbox: true,
      contextIsolation: true,
      nodeIntegration: false,
      focusOnNavigation: false,
    },
  });
  win.contentView.addChildView(view);
  view.setBounds({ x: 0, y: 0, width: 1280, height: 800 });
  view.setVisible(false);
  const guest = view.webContents;
  await guest.loadURL(page);
  if (state !== "fresh-hidden") {
    win.showInactive();
    await delay(100);
  }
  if (state === "hidden-resize" || state === "hidden-reload") win.hide();
  if (state === "minimized-reload") {
    win.minimize();
    await delay(100);
  }
  view.setBounds({ x: 0, y: 0, width: 672, height: 1497 });
  if (state === "hidden-reload" || state === "minimized-reload") {
    const loaded = new Promise((r) => guest.once("did-finish-load", r));
    guest.reload();
    await loaded;
  }
  await guest.executeJavaScript(
    `document.querySelector('#top').style.background='rgb(20,40,60)';document.querySelector('#bottom').style.background='rgb(100,120,140)'`,
  );
  const before = await inspect(win, guest);
  view.setVisible(true);
  view.setVisible(false);
  let timer;
  const started = Date.now();
  try {
    const png = await Promise.race([
      (async () => {
        for (let attempt = 0; attempt < 5; attempt++) {
          try {
            return (await guest.capturePage(undefined, { stayHidden: true })).toPNG();
          } catch (error) {
            if (error.message !== "UnknownVizError" || attempt === 4) throw error;
            await delay(16);
          }
        }
      })(),
      new Promise((_, reject) => {
        timer = setTimeout(() => reject(new Error("capture-page-timeout; outcome unknown")), 5000);
      }),
    ]);
    const image = nativeImage.createFromBuffer(png);
    const size = image.getSize();
    const bitmap = image.toBitmap();
    const pixel = (x, y) => {
      const i = (y * size.width + x) * 4;
      return [bitmap[i + 2], bitmap[i + 1], bitmap[i]];
    };
    const after = await inspect(win, guest);
    const row = {
      state,
      before,
      after,
      ms: Date.now() - started,
      size,
      top: pixel(20, 20),
      bottom: pixel(20, Math.min(size.height - 10, Math.round(1460 * after.dpr))),
    };
    row.expected = { width: Math.round(672 * after.dpr), height: Math.round(1497 * after.dpr) };
    row.correct =
      JSON.stringify(row.top) === "[20,40,60]" &&
      JSON.stringify(row.bottom) === "[100,120,140]" &&
      row.size.width === row.expected.width &&
      Math.abs(row.size.height - row.expected.height) <= 1;
    rows.push(row);
    fs.writeFileSync(path.join(out, state + ".png"), png);
  } catch (error) {
    rows.push({
      state,
      before,
      ms: Date.now() - started,
      error: String(error),
      after: await inspect(win, guest),
    });
  } finally {
    clearTimeout(timer);
    guest.close();
    win.destroy();
    current = null;
    fs.writeFileSync(
      path.join(out, "results.json"),
      JSON.stringify(
        {
          electron: process.versions.electron,
          chromium: process.versions.chrome,
          scale: screen.getPrimaryDisplay().scaleFactor,
          rows,
        },
        null,
        2,
      ),
    );
  }
}
app.on("window-all-closed", () => {});
app
  .whenReady()
  .then(async () => {
    fs.mkdirSync(out, { recursive: true });
    for (const state of [
      "fresh-hidden",
      "shown-inactive",
      "hidden-resize",
      "hidden-reload",
      "minimized-reload",
    ])
      await run(state);
    app.quit();
    return null;
  })
  .catch((error) => {
    console.error(error);
    if (current && !current.isDestroyed()) current.destroy();
    app.exit(1);
  });
setTimeout(() => {
  if (current && !current.isDestroyed()) current.destroy();
  app.exit(2);
}, 45000).unref();
