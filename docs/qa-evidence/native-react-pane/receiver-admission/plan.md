# Exact receiver admission diagnostic

The previous correction returned genuine 412 by 915 pixels with changed markers,
retained the draft and showed no spill in 52,603 finite root samples. Its injected
selected-host input received no key event; the receiver remains unknown. Preserve
that result and stop attributing it to capture without admitting the receiver.

## Prepared existing journey

The existing privacy helper now installs read-only host and guest trusted event
listeners for pointer/mouse/key and focus transitions. It records target tag/ID,
client coordinates, UTC event time, route, DOM activeElement, document focus,
main/guest WebContents focus, native view/host identities and actual native bounds.
Probe geometry and appearance are unchanged. The pointer target is read from its
actual DOM rectangle. No host/native focus operation or product policy is added.

Phase 1 sends one distinct XTest click and character `a`, with no browser capture.
A bounded two-second read-only receiver predicate must see value `a` and a trusted
keydown for `a`. The observer saves exact XGetInputFocus and XQueryPointer window
paths before/after that gesture, pointer coordinates/masks, host/guest event logs,
process birth and real host paint. Baseline failure stops before capture. It is a
receiver-admission failure; it does not establish whether fixture setup or an
already-occurring native lifecycle problem caused it.

Only after baseline passes, phase 2 dispatches one distinct click and character
`b` during the one production screenshot request. The same selected receiver must
contain `ab` with a trusted `b` event. Compare exact OS and WebContents focus and
both DOM event streams. Each phase dispatches once and rejects replay. The earlier
failed `x` gesture is never repeated. Expected characters are not changed to match
an observed result.

Both phases retain bounded finite compositor sampling at two painted selected-host
points, with sample counts, monotonic measurement times/gaps and pre/post XGetImage
host captures. Pointer/focus identities are actual observations at named instants,
not exhaustive native-layer event proof. Pixel spill or wrong receiver fails;
missing observation coverage is unqualified. The guest listeners never prevent
input or focus the browser, and are removed with the host probe in finally.

## Admission and limits

This is source preparation only. No checks, product build or runtime ran in this
stage. Product owner/capture/focus source remains unchanged; no green ownership
suite needs repetition. Request targeted npm formatting/lint/syntax for changed
fixture helpers and one bounded existing journey after source review.

Use the same authenticated private display/Xlib/WM admission, short owned TMPDIR,
existing immutable dependencies, two CPUs, one Metro worker and 300-second outer
watchdog. Each observer keeps its five-second window and seven-second process
watchdog. Preserve 256 MiB maximum incremental profile/evidence and 220 MiB stop.
Do not copy caches or auth material. Record both observer births and verify only
owned processes, dynamic ports, display/auth/profile and alias cleanup.

The selected-host DOM input establishes a native hit/focus primitive, not the actual
composer workflow. Native Windows/macOS, minimized state, non-unit zoom/DPR,
permissions, extensions/restart and menu still-frame failure policy remain separate.
Do not alter product focus or clipping policy based on this unexecuted diagnostic.
