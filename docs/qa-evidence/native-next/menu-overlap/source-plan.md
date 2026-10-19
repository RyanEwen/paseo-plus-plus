# Native overlap integration source plan

Ryan approved a fresh still frame during overlapping Paseo menus, or a blank
browser area if capture fails or times out, with the same live page restored on
close. Both choices are settled. This plan introduces no continuous capture or
replacement menu implementation. The separate [prepared source packet](../menu-source/admission.json)
records exact before/after hashes, focused cases and the requested static gate.
Only source formatting and read-only applicability/hash checks have run. No runtime
is admitted.

## Shared convention

Use the canonical web overlay registration in lib/overlay-root.ts, which owns
relative paint layers, focus scopes and nested registrations. Add a presentation
guard subscription there, independent of browser code. A newly mounted scope is
measured while not yet visible; await guard admission before exposing its content.
No local Escape handler or new menu engine. Preserve ordinary web/native behavior
when no native browser guard is installed. Once main acknowledges native hiding,
any frame failure permits the overlay over blank without a toast or cancellation.
A missing hide acknowledgement cannot establish a blank native area; the prepared
source keeps interactive admission closed in that infrastructure failure case.

The canonical MenuOverlay registers one full-window scope with an interactive
backdrop. Suppression follows that actual registration; root and flyout surfaces
share its token. Opening, changing or closing a flyout does not release the parent
token. Separately nested overlays have separate tokens and retain suppression
until the final overlapping registration closes.

The canonical full-window scope suppresses requested-presented pages in its own
host. Compute a still only for a page's actual visible native crop. Do not depend
on an old renderer rectangle for suppression during window resize. The backdrop
itself overlaps the pages even when the popup box does not. Suppressing only popup bounds would let native browser input steal
backdrop dismissal clicks. Inactive/background views receive no overlay token,
capture or presentation change. This source slice opts in MenuOverlay, not arbitrary
small scopes; other floating/dialog surfaces still need independent integration.

Pre-paint admission surrounds the shared scope before its interactive content and
focus are exposed. AnchoredSurface retains its existing off-screen measurement,
placed remount and Reanimated snapshot ownership. Do not introduce per-flyout
registrations, alter those animations, add another focus manager or use DOM z-index
as a substitute for an acknowledged main-owned native hide.

## Main boundary

Extend existing owned native-view IPC with an identity-fenced overlap token and a
bounded current-frame request, separate from automation/CDP command ownership.
Main validates creator, browser/contents identity and current presentation. Keep
requested presentation separate from effective native visibility: active overlap
tokens suppress native showing even if resize/layout callbacks arrive. Native
geometry and guest zoom stay unchanged by suppression.

Hide first, then capture through the existing queued native surface. Bound waiting
in the caller, without pretending an unknown native operation was cancelled or
releasing its queue. A timeout or failure leaves the area blank and lets the menu
open. A late image is accepted only for the same token, native contents, navigation
revision and geometry. No prior image cache is used. Capture only the presented
owned page for this explicit UI transition, never a hidden foreign workspace.

## Restoration and invalidation

Release one token per closed scope; restore only when the last token closes and
current pane presentation still requests that same native page. Unmount, workspace
switch and explicit owner close invalidate pending frame results and remove DOM
images. Main-frame navigation clears any accepted image for the old document;
late old captures cannot reappear. Do not navigate/recreate a page, reattach a live
profile or focus a window to restore presentation. Browser close fences all tokens
and late completion; ordinary page/profile/draft state remains owned by main.

Main source and existing tests must cover overlapping token counts, layout while
suppressed, failed/late capture, navigation invalidation and owner close. Existing
overlay-root and renderer adapter cases must cover nested scopes,
unmount/workspace transition and same-page restoration. Native runtime qualification
must separately inspect actual menu pixels and native input containment, including
an injected capture failure. The previous repository context-menu callback proof
does not qualify this real React overlay path.
