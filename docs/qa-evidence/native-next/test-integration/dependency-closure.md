# Combined native-browser dependency closure

The accepted 46-path patch is qualified against `ca7b208`. It is not ready to apply
to combined `d102f0b89`. The root candidate remains unapplied. Its seven conflicted
files and all 46 before-snapshot hashes were inspected read-only. The active root
still matches that snapshot. [Exact paths, source hashes and metadata](dependency-closure.json)
are recorded separately. No production source, dependencies or root files changed.

## Removal and scope

Commit `8553ec2be2eea9017c706aac184bf98da1455f3a`, titled
“Remove Electron browser extension support ahead of Chromium replacement”, is an
ancestor of the combined branch. It changed 97 paths, deleting 65. The candidate
adds back the modified worker-activity fixture, leaving 64 deleted paths absent:

| Missing group                               | Paths |
| ------------------------------------------- | ----: |
| Production extension modules                |    22 |
| Existing extension unit suites              |     6 |
| Harness helpers and owned extension assets  |    30 |
| Renderer toolbar, icon and settings modules |     4 |
| Extension E2E helper                        |     1 |
| Store compatibility patch                   |     1 |

The removal was deliberate. Its title ties it to the earlier Chromium replacement
direction; it does not establish a permanent prohibition on extension support.
The coordinator confirmed that this temporary removal is superseded by Ryan's
approval of retained Electron, WebContentsView and practical extensions. A selective
source port is now prepared in the same owner's `.dev/native-browser-d102-port`,
with exact current-combined before snapshots. It restores the audited support
without reverting the removal commit wholesale. This candidate is unvalidated and
unapplied; do not present a pane-only build as satisfying the extension requirement.

## Source that a clean merge loses

Restoring missing imports does not restore behavior. The candidate has no extension
startup registration, extension context items, toolbar action or settings entry.
Its restored bridge references deleted extension types. The compatibility layer
also requires the removed prepared-guest export, registration wait and registry
subscriptions. Extension subframe navigation is blocked by the newer navigation
policy. Restore that policy with its profile, main-frame and resource-access
constraints; do not permit arbitrary extension navigation.

The catalog restores installed choices before pages load. Its frame and worker
preloads, worker activity, sender validation, host-grant filtering, alarms and
context-menu stores form one runtime boundary. Adding its entry module without
those dependencies would lose persistence or permission behavior. Keep existing
disabled choices and `persist:paseo-browser`; do not migrate or open live data.

## Seven conflicted files

| File                       | Required integration review                                                                                                                                                                                           |
| -------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| CLAUDE.md                  | Preserve current repository guidance and add only the owning-doc link.                                                                                                                                                |
| app desktop host.ts        | Add native-view contracts. Restore extension bridge and both entry/action types together only in the selected extension port.                                                                                         |
| desktop main.ts            | Keep current window/update/lifecycle code and add native ownership. A selected extension port must also restore startup registration and context-item assembly, which merged deletions removed outside this conflict. |
| desktop preload.ts         | Expose native view IPC without dropping current bridge fields. Extension methods must match restored main handlers.                                                                                                   |
| capture-harness main.js    | Preserve current scenarios and port affected native/profile groups with their helper assets. Resolving markers cannot recover deleted fixture dependencies.                                                           |
| worker-activity-fixture.js | Reconcile modify/delete intent explicitly; retain the real traffic/idle/security assertions from the accepted profile proof.                                                                                          |
| browser-tabs.e2e.mjs       | Keep current journeys and integrate native-only selection. Restore the imported extension seed helper for the extension journey; a conditional call does not remove static import resolution.                         |

Do not choose one side for every conflict or revert the full removal commit. The
32 modified paths from that commit include current settings, locales, navigation,
registry, docs and patch hooks that need selective integration. The old DOM guest
registration timing change is not a reason to revive DOM webviews in the native
pane. Main-created native identity must remain registered before navigation.

## Package and notices

Bounded npm registry metadata confirms `electron-chrome-web-store` stable is still
`0.13.0`, matching the old lock integrity. No archive was downloaded or installed.
The removal deleted nine lock records: the Store package, four Chrome/filesystem
type packages, adm-zip, pbf and its two schema dependencies. Debug remains shared;
unzip-crx-3 remains for React DevTools and is not a missing extension dependency.
The publisher reports 113,471 unpacked bytes for the Store package alone, not its
whole dependency tree.

The [package manifest](https://raw.githubusercontent.com/samuelmaddock/electron-browser-shell/master/packages/electron-chrome-web-store/package.json)
and [package README](https://raw.githubusercontent.com/samuelmaddock/electron-browser-shell/master/packages/electron-chrome-web-store/README.md)
declare MIT. The [repository licensing note](https://raw.githubusercontent.com/samuelmaddock/electron-browser-shell/master/README.md#license)
distinguishes it from the separate electron-chrome-extensions package. That package
is not a dependency of the old implementation and is not proposed here. Retain MIT
notices and pbf's BSD-3-Clause notice. The accepted native-view Microsoft MIT notice
also remains required in packaging.

The Store shim patch and its postinstall registration must be reviewed together.
Production packaging must include the Store preload and the emitted frame/worker
compatibility preloads. No packaged artifact has been built or inspected. Keep
`loadExtensions:false` and `autoUpdate:false` unless update ownership is separately
implemented and qualified; do not turn either on to make a smoke test pass.

## Next boundary

The [source port handoff](d102-port.json) records the review patch, source hashes,
restored hooks and a new regression in the existing ownership suite that connects
native admission to extension registration, selection and destruction events.
The [exact staged source qualification](static-qualified/qualification.json) passed
fresh local producer builds, the new lifecycle regression, desktop/app typechecks,
targeted lint and the desktop main build. All 61 audited workspace imports resolve
inside the staged assembly. Before/after source, dependency and tool input hashes
match. The root candidate remains unapplied; Metro, packaging and native runtime
correctness remain separate gates. Menu freeze/blank integration is unfinished.

Request isolated Electron pane, profile and menu evidence against this exact
staged assembly after the next source slice. Android and plain web delivery can
proceed independently with their existing unavailable-browser fallbacks. No native
runtime was launched during static qualification.
