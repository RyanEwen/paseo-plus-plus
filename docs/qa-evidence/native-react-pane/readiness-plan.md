# Real React pane startup admission

The two failed runs never entered browser assertions. Preserve their logs and
images. The retry compiled 5,470 modules in 92,367 ms and stopped on the startup
splash when the 90-second Settings gate expired. Whether the splash would persist
after compilation is unproven.

## Prepared source

Only the two existing desktop journey files change. Product TypeScript, generated
production output and native pane assertions remain unchanged. Reuse
`packages/app/e2e/support/metro-warmup.mjs`, as the existing daemon renderer fixture
does, before starting the unchanged 90-second Settings gate.

The helper requests Metro's document and its same-origin script URLs, verifies HTTP
success and consumes each compiled script response. A listening `/status` endpoint
alone does not qualify compilation. The installed Expo serializer places its
bundle URL directly in the HTML script source. The failed renderer's actual script
was `/packages/app/index.ts.bundle` with `platform=web`, `dev=true`, `hot=false`,
`lazy=true`, Hermes, `src/app` router root and React Compiler transforms. Warmup
reads the served URL; do not invent a hardcoded alternative bundle.

The named compilation stage has a 125-second bound; the shared helper has
120-second fetch aborts. Only after compilation passes does the existing Settings
UI gate start. Save URL, title, ready state, body text and actual script URLs between
those stages. Existing pageerror, failure HTML and image receipts identify a
post-bundle splash or renderer error without assuming timing explains it. The
browser journey retains its named 25-second stage bounds and all pixel, identity,
viewport, input and cleanup assertions. There is no delay or assertion weakening.

## One proposed future qualification

Request a serial grant for npm formatting/lint of the two changed fixtures and
owning doc, lightweight node syntax checks, then one existing native-only browser
journey. No product rebuild, typecheck or unchanged green suites are needed.

Use two allowed CPUs, one Metro worker, existing Electron, authenticated private
Xvfb and existing Openbox/XTest tools. Keep the short owned temporary-directory
alias and physical immutable FlatList watch root from the diagnosed setup repair.
All daemon, target, CDP and inspector sockets remain dynamic loopback ports; fresh
profile and caches stay in the owner's disposable runtime directory. No human
DISPLAY, live tabs/profile, dependency copies or global/shared changes.

Proposed overall watchdog: 300 seconds, with no automatic replay. Storage remains
at most 256 MiB; the existing one-second monitor stops at 220 MiB. The previous cold
run peaked at 190,897,629 bytes and cleaned down to 168,752 evidence bytes. Capture
only the planned native full viewport and real host composition evidence. Teardown
records exact process births, confirms recorded PIDs retired and sockets closed,
and removes only owned private display, profile/cache and temporary alias.

If bundle compilation fails, report environment admission failure. If Settings
still fails after proven compilation, preserve the post-bundle renderer receipts
and diagnose startup before proposing any further run. Real menu overlaps,
non-unit zoom/DPR, minimized state, extensions/profile restart and native Windows
or macOS remain separate gates.
