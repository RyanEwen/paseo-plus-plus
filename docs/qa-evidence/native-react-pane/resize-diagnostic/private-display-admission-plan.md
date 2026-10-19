# Private display admission

The last attempt stopped at Openbox startup, before daemon, Metro, Electron or
resize QA. Openbox reported that it could not open DISPLAY. Cleanup retired the
recorded WM process and helper-owned display and removed the owned temporary alias.
No extra runtime was attempted.

## Verified source and receipt boundaries

The working real React wrapper and failed diagnostic wrapper differ only in the
artifact output directory. Their display/auth environment merge and WM arguments
are identical. DISPLAY `:48012` is in the failed receipt. The actual XAUTHORITY path
was not recorded; do not reconstruct or claim it was checked at spawn.

The shared helper waits for its exact Xvfb readiness FD, completes a protocol
handshake using its secret, rejects an unauthenticated handshake and tracks owned
process exit. This is stronger than a socket-presence check. It is not an actual
Xlib admission. The wrapper starts Openbox immediately after the helper returns,
then polls the existing Xlib WM query. That order cannot establish Xlib readiness
before the WM's first connection. No source mismatch establishes that the helper
or resize code caused this failure.

The installed Xserver manual documents reset after the last client disconnect and
`-noreset`; no reset event was observed. That is a possible environmental mechanism,
not the diagnosis. Do not change shared helper flags based on this single failure.

## Minimal prepared wrapper change

Before spawning Openbox, call the helper's availability guard. Record only DISPLAY,
XAUTHORITY path, authority file mode/size and the exact helper-owned child process
birth/executable, found among this wrapper's direct children by its authority-path
argument. Never read or log cookie bytes. Require one owned display child and mode
0600 with a nonempty authority file.

Run the existing `.dev/x11-surface wm 0` tool once with exactly the launch environment
and a two-second process timeout. Its source calls XOpenDisplay, reads only the root
WM property and closes the connection. Exit 0 plus output 0 means this fresh display
accepted the actual native client and has no window manager yet. Exit 3 means
XOpenDisplay failed. Reject any existing WM or unavailable Xlib connection; do not
retry, start Electron or continue on another display. Check helper availability
again before WM spawn.

This proves admission at that instant, not permanent availability or the old
failure's root cause. If admission passes but Openbox still fails, retain the exact
auth-path/environment, Xvfb process birth/liveness and WM exit receipts before
cleanup. A further helper investigation belongs to its owner; do not mutate the
shared plugin. The prior 300-second watchdog, private display guard, storage limit,
owned cleanup and resize assertions stay unchanged.

The modified disposable wrapper is preserved as `prepared-runner-source.txt`.
It has not executed or received new runtime admission. Product source and installed
helper remain unchanged. Request a separate bounded grant after this source review.
