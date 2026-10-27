# Native Chromium attachment prototype

Branch: `feat/bundled-chromium-browser`. Changes are uncommitted. This is an
implemented native integration fixture, not a Paseo browser-pane replacement.

## What ran

A retained Electron 44.5.1 host and a separately launched, unbranded Ubuntu Chromium
154.0.8037.57 process ran on Linux ARM64. An authenticated private Xvfb display,
with checkout-local Openbox 3.6.1-12build5, kept every fixture window and key away
from the human desktop. Chromium used inherited CDP pipes, with no debug TCP port.
Both processes used disposable profiles, which were removed after the final run.
No live tab, profile, installation, daemon or desktop process was changed.

The X11 bridge withdrew the Chromium app window from window-manager ownership,
set native child-window behavior, and attached it to Electron's native window.
The host renderer displays no browser images and contains no HTML webview. Native
root-window pixel sampling found the newly painted RGB(21,34,51) marker at the
attached child's screen coordinates. The X11 window tree independently identifies
Electron as its parent. This proves actual native presentation, not just successful
CDP screenshots.

The fixture runs directly from the reviewed source under
`packages/desktop/native-embedding-prototype/`. It reuses the private CDP transport
and the Shared Browser private-display convention. No CEF shell was introduced.

## Results

All captures below checked exact CSS dimensions, physical dimensions at scale 1.5,
and independently changed top and bottom RGB markers. The host was 800 x 600,
so the bottom content extends beyond its window. Captures are saved evidence only,
never the pane's presentation mechanism. No host animation-frame wait, visibility
spoofing, focus-emulation lease or foreground capture lease was used.

| State                                                                   | CSS viewport | Physical capture | Result                                                          |
| ----------------------------------------------------------------------- | ------------ | ---------------- | --------------------------------------------------------------- |
| Native child presented inside Electron                                  | 672 x 1497   | 1008 x 2246      | Fresh markers passed; native parent and root pixel also checked |
| Child unmapped, equivalent to inactive pane                             | 672 x 1497   | 1008 x 2246      | Fresh markers passed; draft retained                            |
| Newly created background target with owned native windows unmapped      | 672 x 1497   | 1008 x 2246      | Fresh markers passed                                            |
| Background navigation                                                   | 672 x 1497   | 1008 x 2246      | Fresh markers passed                                            |
| Hidden native resize and changed CSS viewport                           | 720 x 1601   | 1080 x 2402      | Fresh markers passed                                            |
| Host hidden                                                             | 720 x 1601   | 1080 x 2402      | Fresh markers passed                                            |
| Host verified minimized by Electron after window-manager acknowledgment | 720 x 1601   | 1080 x 2402      | Fresh markers passed                                            |
| Background reload while host minimized, with new-document token checked | 672 x 1497   | 1008 x 2246      | Fresh markers passed                                            |

Trusted mouse and text input reached Chromium's input field. The draft survived
unmapping and viewport changes. A persistent cookie and local storage value
survived closing Chromium and reopening its fresh profile with the same origin.
Reopening was a profile test, not a promise to preserve DOM drafts across crashes.

**Keyboard containment failed.** A native XTest `a` initially reached Electron's
composer. After attachment and trusted browser automation, native XTest `b` entered
Chromium's draft instead. The host composer remained `a`; the draft became
`retained draftb`. X11 window-focus identity alone missed this failure. The receipt
reports `inputContainmentPassed: false` even though the diagnostic completed and
returned exit zero. That exit means collection completed, not product acceptance.
The experiment does not isolate attachment from automation as the causal step.

See [raw receipts](linux-arm64-results.json). Fixture processes were absent after
completion. Chromium's reported GL renderer was Mesa llvmpipe, with software
compositing. Hardware GPU throughput, texture sharing and zero-copy composition
were not proved. GPU diagnostic warnings occurred; they are not suppressed.

## Run it

You need the existing checkout dependencies, native C compiler and X11 headers,
Python's standard library, native Chromium, Xvfb/xauth, and Openbox on an explicit
reviewed path. The current fixture uses an existing system Chromium only as a
development dependency. It does not implement product executable discovery or
bundling. No new npm dependencies were added.

Build the desktop declarations with the existing script, and compile the bridge:

```sh
npm run build:main --workspace=@getpaseo/desktop
cc -Wall -Wextra -Werror packages/desktop/native-embedding-prototype/x11-surface.c \
  -lX11 -o .dev/x11-surface
```

The tested Openbox tools were downloaded using `apt-get download` and unpacked
using `dpkg-deb -x` inside `.dev/native-embed-tools/root`, without installing host
packages. Exact artifact hashes are in [fixture checksums](fixture-package-checksums.txt).
The dependencies were Openbox, libobrender32v5, libobt2v5,
libstartup-notification0, libxcb-util1, libpangoxft-1.0-0 and libimlib2t64.

From the repository root:

```sh
PASEO_EMBED_DISPLAY_MODULE=/home/rewen/development/paseo-plugins/paseo-shared-browser/server/virtual-display.ts \
PASEO_CHROMIUM_EXECUTABLE=/usr/bin/chromium \
PASEO_X11_BRIDGE="$PWD/.dev/x11-surface" \
PASEO_EMBED_WINDOW_MANAGER="$PWD/.dev/native-embed-tools/root/usr/bin/openbox" \
PASEO_EMBED_WINDOW_MANAGER_CONFIG="$PWD/packages/desktop/native-embedding-prototype/openbox.xml" \
LD_LIBRARY_PATH="$PWD/.dev/native-embed-tools/root/usr/lib/aarch64-linux-gnu" \
XDG_DATA_DIRS="$PWD/.dev/native-embed-tools/root/usr/share:/usr/share" \
npx tsx packages/desktop/native-embedding-prototype/run.ts
```

The runner creates its own authenticated display and never uses the caller's
DISPLAY. Do not run `host.cjs` directly on a human desktop: it intentionally creates
windows, focuses its own host and sends native keys. Output goes to
`.dev/native-embed-evidence`. The diagnostic has bounded deadlines and retires its
owned processes after failure; it never replays an uncertain mutation.

Desktop typecheck and targeted lint passed. The C bridge compiled with warnings
as errors. The private-pipe foundation's existing automation suite previously
passed 72 focused tests. No full suite ran. Existing repository-wide typecheck
failures remain documented in the earlier browser-focus evidence.

## Limits and next boundary

This demonstrates X11 native child attachment, independent Chromium rendering and
profile persistence. It does not prove Wayland, Windows ARM64 or macOS embedding,
or the exact live inactive-workspace trigger. The private window manager was
configured not to focus newly created windows. Background target creation can
create native top-level windows before the fixture unmaps them. That startup path
must not become a product workflow. No foreground-window claim is made for the
human desktop, because all interaction occurred on the private display.

A production implementation still needs a native input boundary that contains
keyboard routing, durable surface ownership during host-window closure/crashes,
Paseo workspace/tab identity integration, and the full permissions, dialogs,
IME/accessibility, clipboard, drag/drop, extensions, uploads/downloads and DevTools
workflow audit. It also needs a pinned unbranded distribution including native
Windows ARM64, checksums/licenses, security updates and packaged executable
selection. None of those is silently replaced by this fixture.

CEF may be evaluated as an independently managed embedding component while keeping
Electron as the host. That is distinct from replacing Paseo's shell with CEF.
This experiment does not establish that CEF fixes keyboard containment or that
its platform distributions satisfy the release matrix. The next engineering
boundary is native input containment and native Windows ARM64 embedding proof.

Primary references:
[Xlib native reparenting](https://xorg.freedesktop.org/archive/current/doc/libX11/libX11/libX11.html),
[Electron native window handles](https://www.electronjs.org/docs/latest/api/base-window),
and [CEF child-window embedding](https://chromiumembedded.github.io/cef/general_usage).
