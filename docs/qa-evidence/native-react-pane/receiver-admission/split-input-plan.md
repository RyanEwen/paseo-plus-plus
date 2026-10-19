# Receiver click settlement before its key

The baseline stopped before capture. OS focus remained host window 4194307. The
actual pointer path ended at that same window. Trusted pointer/mouse events reached
the injected input at client (160,195). Main WebContents 1 reported unfocused before
that gesture and focused afterward; the input stayed the DOM activeElement. No key
event appeared in the host or instrumented guest 2; guest 3 was not instrumented.
The input was empty and the browser draft unchanged. The actual key receiver is
unknown. These receipts do not blame capture.

## Prepared fixture delta

Keep one distinct baseline character `a` and capture-phase character `b`. The native
observer now accepts one `click` command, then one `key` command, and rejects replay
or reversed order. It records OS focus/pointer before and after both steps. XSync
acknowledges server request processing, not Chromium's click/focus handling.

After the one native click, a bounded two-second read-only predicate requires a
fresh trusted mouseup on the exact selected input, that input's DOM selection,
document focus and main WebContents focus. Only then dispatch the phase's key once.
There is no sleep, key replay or native/OS focus repair. Preserve the existing
bounded key delivery predicate. Baseline failure blocks capture. In the capture
phase, click admission precedes the one screenshot request and its key is dispatched
with that request; this does not claim exact overlap with every visibility setter.

Instrument both explicitly owned fixture guests, including the background new tab,
after its actual navigation settles. Save browserId/WebContents/owner/window identities,
bounds/visibility/focus and trusted DOM events for both before and after each phase.
Read-only listeners never prevent input or activate a guest. Cleanup removes them.
Product focus, clipping, capture and keyboard policy remain unchanged.

The previous 412 by 915 fresh capture pass and sampled no-spill limit remain intact.
The candidate split proves nothing until executed. Source-only preparation ran no
new validation, build or runtime. Request targeted fixture format/lint/syntax and
one bounded existing journey after review. Reuse 300-second overall, two CPUs, one
worker, five-second observers/seven-second process watchdogs, 256 MiB cap/220 MiB
stop, private authenticated display, short TMPDIR and exact owned cleanup.
