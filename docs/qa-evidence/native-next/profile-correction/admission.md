# Document-start native profile fixture correction

The first pair failed during write. Read, catalog restore and the later worker,
resource, messaging and security assertions remain unrun. Its failed receipts and
exact executable source baseline are preserved; this is source preparation only.

## Source evidence

`NativeBrowserViewOwner.create` registers the native creator identity before loading
the page. The profile fixture navigates before choosing an active browser. The MV3
worker receives the document-start content message and saves `tabs.get` immediately.
The old early-registration test selects the browser later and requires the saved
snapshot to be active. A native snapshot can correctly describe a previously
unselected tab. The failed runtime did not log the actual response, so `active=false`
is a source-derived candidate, not an observed response value.

The corrected native path waits for that actual stored response before selection.
It records the response, expected tab/window/host IDs, actual registration,
persistent profile match and selected browser ID. Exact tab and window identity
must pass. It then performs the same explicit fixture selection and calls a fresh
`tabs.get`; that response must retain the same identity and report active=true.
No focus repair, identity reassignment, product policy or permission change occurs.
The legacy delayed renderer-registration path retains its existing assertions.

The profile server now flushes exact origin/port and closed receipts in each phase.
The worker-activity fixture writes its actual port and cleanup status too. The
native clip fixture records its dynamic port for later admitted diagnostics. The
old failed profile origin file already contains port 37629, correcting the earlier
report that its number was absent. These added receipts do not qualify any rerun.

## Qualified source and next admission

Targeted npm formatter/lint, JS/TS syntax, desktop typecheck and app typecheck passed
against the recorded delta. No production code or compiled owner changed. No
producer build or unchanged ownership test repeat was needed. The only affected
runtime suite is the existing browser-profile harness group; it has not rerun.

Proposed command after a separate grant:

```bash
taskset -c 0,1 node --import tsx docs/qa-evidence/native-next/prepared-runtime.ts profile profile-correction
```

The optional evidence label selects a fresh `profile-correction/runtime` directory;
the wrapper rejects earlier runtime receipts there. Its original version is retained
with the before-source baseline. The wrapper still invokes existing `run.sh`, with
an explicit fresh short user-data profile, private authenticated display/Xlib/WM,
one detached owned process group and birth-fenced cleanup. Before/after source and
qualified production/dist hash receipts are required.

Admission remains one write/read pair, two allowed CPUs, a 250-second watchdog,
existing 180/60-second phase bounds, 256 MiB incremental maximum and 220 MiB stop.
Keep the real 110-second worker activity observation and 4 MiB log allowance.
Write failure stops before read. Preserve actual early/fresh response fields before
any assertion failure, all named port/status files, process/socket/auth/profile
teardown and independent gate outcomes. No automatic retry or old failure erasure.

This does not select zoom semantics or qualify real React extension toolbar/menu
presentation, third-party extensions, updates, native Windows/macOS or live profiles.
