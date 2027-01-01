# Prompt 6 — reviewed protocol handoff

The active protocol is a workspace preference, separate from the run's ordered
protocol references and lead method. A run tab carries activeProtocolId, retained
in the session and run URL. Selecting an attached protocol does not reorder refs,
replace a method graph, bind materials or generate execution events.

Native return and method-selection controls select an attached procedure and
open the existing run tab. The loader requests a server-verified run protocol
view: attachment membership, read permissions, immutable revision identity and
snapshot integrity are checked before publishing steps and resources. Pinned
views never silently fall back to a newer protocol head. Selection changes clear
stale focus, graphs and resources; stale responses cannot overwrite a newer view.
Pinned navigation is read-only; editing a head requires an explicit separate action.

Chat uses the existing compose-workstate intent, compiler and native review card.
The native workbench publishes its accepted review as a declared workstate
binding. The orchestrator captures that scope from the requesting turn; the
compiler supplies an omitted run-tab selection only for that originating run
and registered run surfaces. It does not rely on the model repeating every
context field. Explicit tab selections still pass the ordinary checks. A stale
saved review is refused rather than rebound to a newer source.
A run tab may request a protocol by attached recordId or by its accepted source
workbench review ID. The server derives the procedure and revision, never the
model. Optional attach:true appends a missing saved procedure through the existing
ordered-ref helper. Missing acceptance, stale workbench, conflicting pins or
permissions produce diagnostics. The compiled summary names the selection and
attachment effect. Accept applies the reviewed update without inference, then
opens the run with that selection. Reject leaves canonical and workspace state
unchanged. Protocol handoffs merge tabs so the source workbench stays available.

The shared staging store may stage governed updates only for adapters declaring
that capability in configuration. Ordinary schema/lint/write permissions apply;
compilation performs no backing writes. The reviewed update plan stores its
baseline. Accept rechecks dependencies and policy under source locks, persists
incomplete status before writes, and uses optimistic ordinary store updates.
An interrupted retry accepts only the exact reviewed before/after states, never
an unrelated edit. Create-only adapters retain their existing behavior.
The shared review card retains an incomplete Accept identity across reload and
offers Retry save. It cannot be rejected or superseded while the write outcome
is incomplete. A stale-source or validation refusal remains blocked.

Verification covers pinned steps despite a changed head, selection/reload/tab
persistence, no edits or events on navigation/rejection, actor isolation, stale
sources, concurrent acceptance and interrupted attachment retry. The creation
journey, existing lead method and event graph remain unchanged.
