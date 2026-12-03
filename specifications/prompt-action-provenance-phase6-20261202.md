# Prompt provenance and document retrieval — Phase 6

Implemented on `cc/conversation-controller`, following
[the accepted plan](prompt-action-provenance-and-document-retrieval-plan-20261202.md).

## Contextual inspection

`HistoryAndSources` opens a compact, keyboard-accessible dialog over the mounted
workspace. Close/Escape restores focus; it never navigates, refreshes the editor,
changes analysis settings, dispatches a model, executes an engine or saves a
scientific result. History is optional in GC sample/header menus, GC scientific
review, protocol workbench, sequence details, generic record details/editing and
chat responses with retained citations. The existing scientific Save/signature
scope is unchanged.

The view distinguishes initiating requests, earlier task context, direct working
changes, prepared operations, recorded outcomes and scientific decisions. User
corrections retain their actual request identity and recorded relation. A shared
task does not turn an earlier prompt into the cause of a later direct edit.
Only a surface that owns the current task opts into task working history.

Exact source locators open their observed message, section, page or passage at
the retained record revision or Git commit. Source state and version are visible.
Source text is rendered as text, never executable HTML. Permission loss, missing
versions and missing linkage have explicit unavailable states; no reader falls
back to the latest version. Retained citation references survive live delivery,
task-delivery restoration and private thread metadata. They remain consulted
context, not proof of scientific use or approval.

## Shared readers and private working history

Browser POST routes under `/api/sources/` use the same scoped admission, resolved
actor, Ajv contracts, authorization, budgets and exact-version readers as the
native/MCP source tools. `search`, `read` and `history` project existing results;
`resolve` turns an actual immutable history pin into an admitted source passage.
No source or index records are created by these routes. Responses use `no-store`.

`working-history` reads only the authenticated actor's durable binding/action
journal. Its strict request/result contracts are helper schemas, not new record
kinds. A journal entry is labeled actor-private working history; its planned
publication identity is never represented as a published immutable source.
The reader bounds pages, bytes and time, detects stale cursors, checks journal
integrity and filters retained citations against fresh source permissions.
Record-target requests also require current permission to read that record.
Missing or budget-limited history remains explicit.

Presentation language and origin/stage labels live in
`config/agent/provenance-experience.yaml`, validated through its schema.

## Capture adoption and admission

Authenticated ordinary record creates/edits/deletes, draft copies and graph
acceptance now enter the existing shared action context. The existing
`RecordAuthoringBoundary` stages and settles provenance with the same native
transaction; it does not introduce a second writer. Its HTTP origin is recorded
as API, since the transport alone cannot prove a human UI gesture. Native
controller controls retain their direct-UI origin. An acknowledgement failure
after publication retains the actual committed outcome.

Actor-bound MCP mutation decisions use the same context and `recordDecision`.
Unbound stdio/service calls retain their prior contract and are explicitly
unqualified for this capture. `SequenceService.apply` captures actual API intent
and binds its native saved records. A resumed analysis runner records background
origin when no live initiating action exists, retaining the recorded parent
binding. None of these storage receipts imply scientist confirmation.

Large structured snapshots use the configured digest of redacted values above
the inline budget. They are labeled as digests, not verbatim text. Full native
scientific data retain their existing versioned input/output owners. Verbatim
chat capture and its required durability/refusal behavior remain unchanged.

Every adoption family now has explicit `liveCapture` coverage and named legacy
gaps in `provenance-retrieval-adoption.yaml`, including event graphs, protocols,
sequences, generic forms, tools/APIs, imports, workers, governance and sync.
The regenerated writer manifest still accounts for all 421 canonical writer
sites. Shared scoped coverage does not claim global historical or scientific
qualification; `adoptionComplete` remains false.

New component owners must declare server-owned origins, shared capture, observed
native input versions, native output receipts, current source ACLs and retrieval
behavior before admission. Existing exemptions are named and do not apply to
new IDs. The scaffold, authoring guidance and shared qualification suites cover
actual-origin capture, corrections/direct edits, exact source reopening, access
loss and inspection with unsaved work intact. Declarations alone do not qualify
an implementation.

## Qualification and limits

Behavioral tests were observed failing before implementation for the private
history reader, in-place viewer, ordinary HTTP capture and new-owner admission.
Qualification uses actual schemas, disposable Git stores, current ACLs, private
journals, shared source readers and the actual GC analyzer with deterministic
fixtures. It does not certify scientific interpretations or live-model behavior.

Validation:

- 180 server cases passed across the targeted regression suites and subsequent
  focused reruns; the existing optional real-MAFFT case remains skipped.
  The combined regression run's timeout was resolved by the isolated 30-second
  InteractionContract run. The large-input case added during that run was
  rerun against the finished capture implementation and passes. The
  formerly-unimplemented component case uses a complete installed-owner fixture
  and passes without granting a legacy exemption.
- 68 frontend cases passed across GC analyzer/standard/final review, protocol
  workbench, sequence details, contextual history and ChatLog suites. The actual
  GC overlay and measured-peak focus survive inspection, with no edit/Save/run
  calls and keyboard focus restored to its menu.
- Four RawRecordEditor tests still fail because their existing TapTab mock omits
  `ProjectionTapTabEditor`. The same failures were reproduced using the editor
  and test from pre-change `91c30150a` (only the test import was redirected to
  that temporary baseline module); temporary files/worktree were removed.
- Server typechecking retains the six existing Fastify multipart declaration
  errors. Frontend typechecking retains ten existing RJSF/RefCombobox/Ajv test
  declaration errors. No Phase 6 file adds a type error.
- The transaction inventory check passes: 1,994 production files, 369 files with
  sites, and all 421 canonical writer sites accounted for. The adoption manifest
  pins the exact regenerated inventory hash.

Reproducible focused runs (use the installed root runner to avoid the stale
workspace executable shims):

```sh
# From server/
node ../node_modules/vitest/vitest.mjs run --config vitest.config.ts \
  src/schema/ProvenanceRetrievalContracts.test.ts \
  src/provenance/ActionProvenance.test.ts \
  src/provenance/ContextualHistory.test.ts \
  src/retrieval/SourceBrowserRoutes.test.ts \
  src/agent-runtime/SourceCaptureAdmission.test.ts \
  src/agent-runtime/InteractionContract.test.ts \
  --testTimeout=30000 --maxWorkers=1 --minWorkers=1

# From app/
node ../node_modules/vitest/vitest.mjs run --config vitest.config.ts \
  src/shared/provenance/HistoryAndSources.test.tsx \
  src/run/gc/working/GcWorkingAnalyzer.test.tsx \
  src/run/gc/working/GcWorkingStandardReview.test.tsx \
  src/run/gc/working/GcAnalysisSaveReview.test.tsx \
  src/ingestion/ProtocolWorkbenchPage.test.tsx \
  src/sequences/SequenceLibraryPage.test.tsx \
  src/agent/ChatLog.test.tsx --maxWorkers=2 --minWorkers=1
```

These are deterministic regression results. They do not certify external engine
science, live-model behavior or browser lane rollout.

Canonical publication and full legacy-corpus retrieval remain gated. Disabled
repository/legacy archive adapters remain disabled. Phase 7 owns historical
inventory/migration, whole-corpus qualification and progressive deployment/lane
smoke checks. This phase performs no push, deployment or service restart.
