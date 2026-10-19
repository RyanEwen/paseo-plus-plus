# Prepared next native browser gates

Source and static checks are prepared. Neither runtime gate has run. The accepted
Linux milestone remains frozen in `.dev/native-browser-handoff`; this delta does
not change production owner, capture, renderer, profile or extension policy source.

## Zoom diagnostic

The existing automation parent-clip fixture accepts the named
`parent-clip-host-zoom` gate. It changes only its disposable host to zoom 1.25,
requests 672 by 1497 CSS pixels, and reads the guest zoom without setting it.

The same native page moves from direct attachment into its already attached clip
parent. Receipts record owner IDs, view membership and visibility, host/page zoom,
native bounds, page CSS/DPR, full painted dimensions and changed top/bottom markers.
A native-DIP crop is recorded separately. Actual composed host pixels and one
inside/outside private XTest click establish clipping and hit coordinates. The
exact requested CSS assertion runs after these observations, so a mismatch retains
paint, crop and input evidence. Capture must preserve the observed focus state.

This first gate has DPR 1 as a precondition. It does not establish physical scale
1.5, arbitrary page zoom, an actual React pane at zoom 1.25, or native Windows/macOS.
A mismatched CSS viewport is a failure. No guest zoom repair, reset, image resampling,
emulation, viewport shrink or semantics change is authorized by this diagnostic.

After a separate runtime grant, from this checkout:

```bash
taskset -c 0,1 node --import tsx docs/qa-evidence/native-next/prepared-runtime.ts zoom
```

## Native extension/profile restart pair

The existing browser-profile group selects the production NativeBrowserViewOwner
backend. Its two pages share an owned persistent session. Main identity exists
before navigation; document-start senders must resolve that identity without
renderer reassignment. An actual renderer registration attempt must be rejected.
Legacy webview attachment and its late identity test remain separate backend paths.

The repository MV3 fixtures retain their content scripts, enable/disable/catalog
restore, local storage, native worker/content messages and selected tab IDs. Existing
sender/resource/permission boundaries, navigation/frame IDs, tab creation/activation/
load/owner-close events, subscribed worker wake, real WebSocket idle activity and
alarm wake assertions remain in the same journey. The existing Store notification
fixture is intercepted locally and downloads nothing. Write and read results are
saved separately, with actual user-data path and creator/profile identity receipts.

Popup documents stay hidden where existing fixtures request that. Existing extension
popout/window API fixtures use their own private display. Context menu assertions
build native actions and invoke their callbacks without presenting a Paseo overlay.
None of this qualifies the actual React toolbar/menu freeze or its pending capture
failure policy. Automatic updates remain disabled; no third-party corpus or account
is installed. Restart persistence here uses a fresh fixture profile, not migration
or reuse of Ryan's live profile.

After a separate admission, independently of the zoom diagnostic:

```bash
taskset -c 0,1 node --import tsx docs/qa-evidence/native-next/prepared-runtime.ts profile
```

The existing `capture-harness/run.sh` forwards the explicit owned user-data argument
to both phases. It retains its existing one-second profile-helper release interval.
A write failure stops the pair before read. Worker activity retains its real
75-second traffic and 35-second idle observation, rather than shortening the test.

## Admission and resource boundaries

The prepared wrapper reuses the existing Shared Browser private display helper and
installed Electron, Openbox, Xlib/XTest and Python seams. It checks authority file
metadata and one authenticated XOpenDisplay before starting the WM. Cookie bytes
are never logged. Only the new detached fixture process group is observed/signaled,
with recorded process births checked during cleanup. No human display is used.

Each attempt uses a fresh short temporary alias, explicit user-data directory,
checkout-owned config/cache and dynamic local fixture servers. The zoom Electron
watchdog is 45 seconds; the profile pair watchdog is 250 seconds, with existing
native profile phase deadlines of 180 seconds for write and 60 seconds for read.
Private display/WM admission and bounded teardown are additional setup/cleanup time.
A result never triggers a second attempt.

The incremental disk ceiling is 256 MiB, with a measured stop at 220 MiB. The zoom
fixture writes four PNGs, capped by the proposed 64 MiB image allowance; output logs
have a 4 MiB allowance. Profile state and caches must fit the remaining budget;
unmeasured profile footprint is not a promised size. No new dependency, download,
build or cache copy is needed. Birth, private socket, authority and profile cleanup
receipts must be reviewed before releasing a runtime slot.

Static qualification is recorded in `static/qualification.json`. The source delta
and hash manifest are adjacent. No Vitest suite was changed, so the prior 22 green
ownership cases were not rerun. Both changed real-Electron harness groups remain
runtime unqualified. Desktop/app typechecks, targeted lint, formatter and JS/TS/shell
syntax checks passed. Earlier lint failures and their final passing receipts remain.
