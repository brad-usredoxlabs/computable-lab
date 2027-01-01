# CC-08 — source save and run handoff

Date: 2026-11-20. Baseline: `d2933ce0e`.

The Conversation Controller owns source-only protocol acceptance, the following
attachment review, and selection in the original run. The original root task,
thread and editor context survive both native steps. Source saves return typed
family/procedure identities and immutable revisions. One metadata transition
consumes that receipt and opens the declared `protocol-handoff` interaction.
The handoff uses the existing workstate compiler and FormDraftService to append
the exact saved revision, preserving protocol order, lead method, deck state and
event graph. Final selection comes from a verified controller receipt; page save
callbacks never choose the owned return route. Completion is published once in
the original conversation, including a device that kept that chat open.

Compilation stages native writes for review. Reading, navigation and restoration
do not authorize a scientific save. Recovery writes require the persisted
scientist Save/Attach decision. Partial filesystem saves remain incomplete and
retryable; this is not an atomic multi-record scientific transaction. Restarts
before the next interaction and after attachment resume without duplicating
canonical outputs or run references. Actor, task, native review, source, run
revision and immutable pin checks remain native authorities.

New workbench source saves reject edited lab drafts instead of publishing lab
changes as global source recipes. This intentionally tightens standalone saves
as well as controller saves. Working edits and historical records are retained.
Local editing/ownership, substitutions and reviewed migration remain CC-08a;
step realization/replay remain CC-08b; automatic composition remains CC-09.
The handoff can be entered only from its accepted source result, not as a new
standalone or automatically composable controller objective.

Validation: 139 server checks and 32 UI checks pass. Tests include typed pinned
outputs, unchanged run fields, exact-review rejection/review, actor/stale-run
refusal, restart between saves, interrupted attachment, interruption before
selection, duplicate retry, persisted completion, and a device already on the
original run. Type checking retains the existing six server multipart errors
and ten app dependency/form errors; release comparison is recorded privately.

Browser coverage uses a live initial chat, actual native workspace review,
stored PDF upload and retrieval, native source/branch drafting, source save,
attachment and desktop/phone return. Discovery/intent and cached extraction are
explicit fixtures using the real native store and compiler. This does not
certify stochastic model routing, fresh source inference, the complete Prompt 7
local method or the continuous corpus. The test restarts the server between save
and attach and drops the attachment acknowledgement before cold recovery.
Disposable private immutable evidence is archived by a guarded test helper;
application retention/authorization rules are unchanged.

Integration browser PASS on :5174: full source-only save/attach/return, native
immutable pin and PDF read-back, desktop/phone restore, server restart and
dropped attachment acknowledgement. All six scientist record file hashes match
the pre-task snapshot. Release browser PASS on :5193 verifies the same flow plus inline inspection
of the actual pinned source steps at phone width. Implementation: `972a135b5`.
All four worktrees were fast-forwarded and the services on :5174, :5192, :5193
and :5396 report healthy and expose the installed handoff handler. Disposable
fixtures are absent from both scientific record stores; private append-only
snapshots and test metadata are archived with hashes. All six scientist record
files still match the pre-task hashes. Product copy uses the reviewed run title
rather than workspace/compiler details.

Evidence: `app/e2e/protocol-handoff-task.spec.ts`,
`server/src/agent-runtime/ProtocolHandoffTask.test.ts`, and the native protocol
acceptance/handoff suites. Private reports, screenshots, type-check comparison,
fixture archive proofs and scientist-file snapshots are retained under
`~/.local/state/computable-cc08-20261120/`. This is CC-08 proof, not a claim that
local editing, playback or the complete prompt corpus is finished.
