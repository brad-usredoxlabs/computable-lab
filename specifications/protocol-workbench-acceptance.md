# Protocol workbench — save and attach (slice 3)

Saving a reviewed procedure uses the existing FormDraftService compiler and
Accept boundary. A registered adapter reads the actor's saved source workbench;
clients supply its version, not canonical payloads or record IDs. Source,
candidate, family and native edits must still match the reviewed versions.
The scientist explicitly acknowledges the additional source context before
compilation. Compilation stages and validates the entire write set using the
ordinary schema, lint and policy authorities, with no inference or canonical I/O.

The save plan retains two reusable protocol records: the full extracted family
and the selected, edited procedure. Both are born draft through CandidatePromoter.
The procedure names an immutable derivation revision of the family; its source
ingestion metadata records the selected source choices. The family retains the
complete original source text, including context not compiled into steps. A
reviewed extraction snapshot and extraction-promotion receipts preserve the
accepted values. Immutable derivation revisions capture both protocol records.
Accepting an editor draft is not a controlled-document approval or execution.

The existing compile pipeline, review hash, actor isolation, dependency checking,
prevalidated write set and resumable Accept loop govern saving. Stable IDs prevent
duplicate records. Partial filesystem saves are incomplete and retryable. Reject
persists draft-history rejection only and preserves the native working draft.
Reject cannot hide an incomplete save, and a rejected proposal cannot be accepted.
Reload recovers actor/run-scoped review or acceptance from existing form history.
The existing accept-time adapter hook stamps promotion time at acceptance;
review snapshot creation time stays the compilation time. Timestamp-only retry
exemptions preserve already written audit receipts and never excuse changed content.
An incomplete save blocks source changes, native edits and replacement reviews.

Attachment is a separate explicit action after successful save. The preview names
the originating run, procedure and immutable revision. Attachment checks ordinary
read/write permissions, the run version and revision integrity. It appends the
pinned procedure using the existing ordered protocol-list helper. Existing refs,
bindings, method graph, deck lock and events remain unchanged. Duplicate attachment
is idempotent; stale edits or a conflicting pin require reload and review. No new
method graph, biological action, stock binding or execution event is generated.

The workbench shows compiler diagnostics, Accept and save, Reject save, saved
protocol/revision links and Attach to run beside the native editor. Local edits
invalidate pending save reviews. Source and run changes never silently rebase.
The shared AI context receives saved/attached status and authoritative output IDs.
The run method list reads direct run refs as well as legacy planned-run wrappers.
Return activates the existing run tab while retaining the source workbench tab.

This slice preserves protocol order and the existing lead method. Selecting the
new method as the active left-pane protocol and completing the Prompt 6 chat
handoff are subsequent work; attachment alone does not reorder or execute methods.

Verification covers no writes before Accept/on Reject, exact native edits and
whole-family preservation, immutable source chain, permissions and stale inputs,
policy/lint refusal, interrupted save retry, concurrent acceptance/attachment,
reload recovery, source context acknowledgement, and unchanged graph events.
