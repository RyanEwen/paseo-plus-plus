# Native input gate failure

The hidden geometry correction returns exact native, CSS and physical 412 by 915
with changed top/bottom pixels and the unsaved draft retained. The selected
workspace route and host focus remain unchanged. Two real host pixel points showed
no change over 52,603 sample cycles spanning 2.609 seconds (largest gap 12.947 ms).
Before/after XGetImage host images show the selected workspace and fixture probe.
This is measured coverage, not every native-layer event.

The owned XTest motion/click/key calls acknowledged success, but the selected host
input has no trusted key event and remains empty. Its DOM activeElement remains the
input, the hidden browser reports isFocused false and its draft remains unchanged.
The actual receiver is unknown. The hard gate stops return and explicit close.
Do not call the correction a usable product replacement.

## Source boundary

The existing capture function is unchanged: setVisible(true), setVisible(false)
are adjacent synchronous calls with no await/yield between them. The following
capturePage uses stayHidden true. Focus is only granted for explicit presentation
when the host is already focused/visible/unminimized. The correction hides before
geometry mutation; it adds no focus call or standalone visibility pulse.

The input observer reused the installed X11/XTest mechanism, but its selected
injected DOM input lacks a no-capture baseline through the exact same observer.
The earlier native typing pass qualifies the browser field, not this selected-host
receiver. Drag regions, native window/widget focus and event delivery therefore
remain independent diagnostic possibilities. No source fact identifies which one
caused the missing key.

## Smallest next observations

Before any subsequent product change, independently admit the selected receiver
with a distinct trusted XTest baseline gesture outside capture. Stop if that
baseline fails. Record native XGetInputFocus/XQueryPointer target windows and main
and guest WebContents focus, plus DOM trusted pointer/key events before, during
and after the one owned capture. Distinct control phases are not retries of an
uncertain input result; their exact characters and destinations must be specified
in a new bounded grant. Do not replay the failed gesture.

If baseline delivery is valid but capture loses it, investigate the native focus
or hit-test transition using actual receiver identities. If baseline is invalid,
repair only the fixture admission and preserve this failure. Do not focus the host,
activate another app, add capture delays, change view visibility policy, use CDP
input or weaken the hard gate. Any material native architecture change must be
reviewed before dependent implementation.

The six recorded processes, five dynamic ports, display/auth directory, profile
and temporary alias retired. Frozen source hashes match. All source and evidence
remain in the owning branch and worktree, uncommitted.
