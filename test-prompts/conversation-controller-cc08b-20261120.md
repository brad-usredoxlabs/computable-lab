# CC-08b — saved method inspection and cumulative replay

Date: 2026-11-20. Baseline: `c707275e3`.

The authorized run-method view now includes explicit per-step readiness and
immutable event-graph pins. Executable steps without a realization report
`needs-realization`; inaccessible, unpinned, incompatible, empty or invalid
realizations report `blocked`. A no-deck-effect step must explicitly declare
`realizationMode: documentation-only`. No inspection request captures revisions,
executes a compiler engine, writes scientific records or borrows a newer head.
Concrete committed events use the existing template compiler in strict binding
mode and the canonical event-graph Ajv schema. Other realization sources require
native materialization and review; prose alone is not an executable graph.

Graph/event identity includes run, attachment, local method revision, effective
instructions, run bindings, stable step ID and source event identity. Reordering
does not mint a different source step/event identity. Missing correspondence to
an already flattened run plan blocks replay rather than removing events by
position or counting them twice.

One saved-method cursor drives before-state, current effects and after-state,
using the existing scientific replay and well-coverage functions. Transfers
highlight both sides; aspiration, wash and whole-labware operations retain their
existing calculations. Focused wells expose before/after materials, volume,
concentration/count and operation conditions by mouse, keyboard or touch.
Compact controls are present on the phone's deck surface. The persistent chat
drawer can be collapsed to inspect the deck, retaining its conversation.

Inspection has its own transient editor channel. It never calls AI setPreview,
Apply or Discard, and its session cursor is stored outside scientific records.
The run tab retains scope, revision, step and before/after boundary across cold
restore. A different method or bindings produce an explicit stale-cursor notice.
Run host registration preserves this metadata. Controller proposal delivery also
waits for the exact saved graph, preventing a late graph load from erasing a
proposal restored while only the platform manifests were ready.

Verification: 57 selected server checks and 91 selected UI checks pass. The
existing two glyph expectations and one deck-chat context-shape expectation
also fail on unchanged baseline checkouts. Type checking retains exactly the
existing six server multipart and ten app dependency/form errors.

Browser PASS on :5174 and release :5193 for implementation `3b3d80777`:
two native saved local methods share step/event names without sharing scope;
replay shows 150 uL before aspiration and 125 uL afterward; transfer highlights
both plates; whole-plate mix highlights 96 wells and exposes its 400 rpm setting.
Keyboard and phone touch inspect wells. The exact step/boundary and pending
controller-owned AI proposal restore after an API restart and fresh phone
session. Missing realization and stale-method notices are visible. No record,
execution or hardware write occurs, and scientific read-back remains identical.

All four worktrees were fast-forwarded. :5174, :5192, :5193 and :5396 serve the
new controls and report healthy. Disposable scientific fixtures and their actors
are absent from both test stores; immutable evidence and test metadata are
archived with hashes. All six protected scientist files match their pre-task
hashes. Private reports, screenshots, baseline comparisons, cleanup proofs and
scientist hashes are under `~/.local/state/computable-cc08b-20261120/`.

This receipt covers deterministic saved graph/model-output fixtures with actual
native local-method review, Accept, attachment, controller delivery, session and
record reads. It does not certify stochastic graph generation or the continuous
prompt corpus. Reusable method/graph publication and instantiation remain
CC-08c; durable actual execution remains CC-08d. The legacy standalone graph
preview endpoint is not an authority for run inspection.
