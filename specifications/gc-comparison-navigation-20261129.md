# GC comparison navigation recovery

The reported export captured a valid saved standard and a follow-up still compiling.
The native comparison button was disabled by the active AI response, without a visible
explanation. That response completed at 2026-11-29T14:15:30.586Z and opened GC Analysis
in the original task using the saved annotated-standard revision.

Shared navigation and the standard continuation now explain the temporary AI lock.
Checking saved inputs also has its own loading message, rather than telling the user
to save again while the verification request is still running. Native concurrency
checks and scientific-save behavior are unchanged.

A separate recovery regression reproduced a server transition that arrived only
through polling. With an older URL lacking `agentAction`, the controller adopted the
new owner without following its route. Polling now detects a changed task/action
owner and follows the server projection. Explicit saved-input inspection remains open.

Verification: 31 focused app tests pass, including a previously failing polling
regression, pending-response recovery, inspection, edit flushing and notifications.
Twelve Chromium cases pass at 1440px, 390px and 320px: retained-edit transitions and
inspection/return, a pending response followed by a keyboard click, and an automatic
server transition recovered through polling without a stream response. The browser
fixtures use intercepted native API responses; they do not constitute a new full
scientific-workflow qualification. No integration or scientific save is invoked.
The same 31 tests and 12 browser cases pass on the running integration checkout
with its 22 existing local files preserved byte for byte. App typechecking still
reports the ten previously recorded errors in unrelated form/test dependencies;
none references the changed files. Logs are retained in
[the evidence directory](evidence/gc-comparison-navigation-20261129/).

Live readback confirms the original task already owns GC Analysis and retains
`GCSTD-298F4190C98CC8AFC275718A` at
`REV-1107199CC5A0732A0CB68C646623F974`. The fix does not rewrite that standard.
