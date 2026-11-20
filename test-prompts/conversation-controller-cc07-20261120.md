# CC-07 — protocol source and branch review

Date: 2026-11-20. Baseline: `b80f18706`.

Protocol source review now belongs to the original Conversation Controller task.
Native workspace acceptance verifies the actor, original task, run, and actual
compiled review before opening the declared workbench interaction. The original
conversation remains anchored while query/results, selected document, stored
source evidence, extraction/family identities, branch answers, and working edits
survive reattachment.

Source acquisition and authoring retain their existing native services. Native
requests carry an interaction revision and their existing source/workbench
versions. The controller records operation recovery state and observed native
identities. A failed source stays visibly failed. Reading or reloading never
starts acquisition, inference, or a pending field save.

AI revisions use the existing protocol-edit vocabulary and applier. Native
read-only preview validates the proposed branch; Accept persists the working
branch and its proposal receipt before acknowledging completion. Rejection is
durable, and changed sources or drafts require a fresh review. The existing
formatted-description field is now permitted on source intent steps as well as
literal steps; execution fields remain excluded from source intent steps.

This slice installs source review, not composition completion or canonical
protocol acceptance. Canonical saving/attachment remain CC-08; local ownership,
step realization/playback, publication and actual execution retain their later
owners. PG-01 remains open for handoff, PS-02 remains partial for local ownership,
and the complete Prompt 5/corpus lifecycle is not certified.

Verification: 151 server checks in 19 suites and 62 UI checks in seven suites
pass. Server and app type checks retain exactly the existing six and ten errors,
with no added diagnostics. Regression checks include native source/drafting and
standalone saving, source-intent schema isolation, stale/cross-actor requests,
operation recovery, durable draft proposals, pending-edit hydration, and the
shared workspace/interaction/composition paths.

The passing browser recovery case uses a disposable actor/run and an explicitly
synthetic PDF. Its workspace intent is compiled through the real compiler and
accepted through the shared review UI. External discovery is a fixed list.
The optional cache fixture writes schema- and quotation-validated source/family
outputs through the ordinary store, then the native Extract/Draft operations
reuse those exact identities. Chat and AI draft revision use the live provider.
The case passes desktop-to-phone recovery, adherent/live choices, native review,
server restart, byte-for-byte PDF retrieval and a deliberately dropped edit
acknowledgement. Native edit is submitted once and the original run is unchanged.
The mobile test waits for the restored reply before using the existing drawer
toggle to reach native acceptance.

A separate live-source exercise acquired the PDF, ran actual source extraction
and semantic drafting, chose adherent/live, and produced a live protocol-edit
proposal. Its native acceptance was verified in a fresh phone context after
restart. Source bytes, candidate/family versions, root identity and the original
run were read back unchanged. This is a manual recovery receipt, not a claim
that the earlier interrupted combined browser script passed. Model routing
occasionally returned malformed navigation envelopes, and a later source call
stalled; those observations do not certify complete Prompt 5 or provider reliability.

Implementation: `e42f27ad2`, fast-forwarded to the integration, lane-1,
lane-2 and journey worktrees. All four instances (`:5174`, `:5192`, `:5193`,
`:5396`) are healthy and report six installed components, including protocol
source review. Protocol handoff remains unavailable with owner CC-08.

Passing automated recovery cases: `browser-cache-5174.log` (57 seconds) and
`browser-cache-5193.log` (90 seconds), including restart of their respective API.
Manual live-source receipt: `live-source-recovery.json`. Native cache fixtures
are declared explicitly above; these are not full original-corpus PASS claims.
The six protected scientist records compare byte-for-byte equal to the
pre-change snapshots. Thirteen temporary actors from integration exercises and
one from the :5193 release check have no remaining scientific records; their
accounts are deleted and task/thread metadata archived separately.

Private receipts also include `server-final.log`, `app-final.log`,
`audit-final.log`, `type-baseline.json`, `deployment.json`, `cleanup-proof.json`,
`cleanup-proof-5193.json`, and the protected-record before/after hashes.

Private evidence: `~/.local/state/computable-cc07-20261120/`.
