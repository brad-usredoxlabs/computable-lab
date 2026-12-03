# Prompt-to-action provenance and document retrieval implementation plan

Status: Phases 1–2 implemented, 2026-12-02. Required actor-private journal capture
and transactional linkage are implemented; Phases 3–7 remain pending. Live canonical
publication, indexing and new retrieval tools are disabled. Baseline:
`0277c4d8478094a34a5f7230c31d45c2ed79d393` in the
`cc/conversation-controller` worktree. See the
[Phase 1 contract and validation record](prompt-action-provenance-contracts-phase1-20261202.md).

## Intended result

The biologist can ask why an analysis setting, protocol step or saved result
exists and get a source-backed answer in the current workspace. The agent can
find relevant passages across accessible documents and follow their connections
to requests, actions, experiments, standards and results.

For example:

> Who requested the 4.22–6.85 minute solvent exclusion, which standard version
> contains it, and which sample analyses inherited it?

The answer cites the recorded request, the operation that applied the setting,
the exact standard revision, and the sample integrations that used it. When an
original request is unavailable, the answer identifies the gap rather than
inventing its wording or author.

Capture and retrieval happen automatically within the user's authority. They add
no approval cards or journey stops. Scientific commitment and regulated signing
continue to use the existing consequence-based policy.

This plan implements the user's two recommendations together. It extends the
existing task, record, transaction and graph services; their established owners
remain authoritative.

## Governing specifications

- [Foundational Principles](computable-lab-principles.md), especially 6, 10–14.
- [Biologist intent and surface design](biologist-intent-and-surface-design.md).
- [AI drafting and native projection](ai-drafting-and-ui-projection.md).
- [Canonical knowledge example](../docs/knowledge-layer-canonical-example.md).
- [Application-wide record transactions](app-wide-record-transactions-plan-20261129.md).
- [Agent task runtime](agent-task-runtime.md).

The foundational principles do not need rewriting for this work. Implementation
will extend companion contracts and declarative policy where needed. Requests,
proposals and execution records are operational provenance; they do not become
scientific claims, evidence of biological truth, or human signoffs.

## Existing foundations and verified gaps

| Area | Existing implementation | Gap this plan closes |
| --- | --- | --- |
| Chat requests | `ChatTaskService` stores prompt text, message identity, source revisions and follow-up turns. `CreationJourneyCheckpoint` retains a verbatim request anchor. | Uniform linkage from each relevant turn to subsequent operations, across chat, direct controls and APIs. |
| Conversations | A conversation schema and thread-promotion handler already exist. | Promotion copies the thread and then clears that live thread. Automatic action capture must retain the working conversation and capture only the relevant source messages. The schema's stated automatic-promotion intent is not proof of coverage. |
| Native decisions | Form drafts, analysis decisions, signatures and transaction receipts retain substantial versioned evidence. | Durable links back to the exact originating requests and intermediate working changes, including failures and superseded attempts. |
| Audit | `AuditEventService` and append-only audit-event records exist. | The current append service is explicitly best effort. Required action provenance cannot depend solely on an append that catches and logs failures. |
| Graph tools | `lab.find`, `lab.get`, traversal, lineage and related tools share `GraphQueryEngine` and dual registration. | Actor propagation and source authorization must be verified consistently across HTTP, MCP and in-process execution. Current graph wrappers do not pass an explicit actor into the shared engine. |
| Agent access | Native task discussions have a server-owned `NativeReadTools` capability set. | Global tool registration does not prove a tool is available or callable in a GC, protocol or sequence discussion. |
| Documents | Controlled documents have rich-text bodies; vendor PDFs can retain extracted text with page anchors; ingestion already has chunking infrastructure. | A common versioned passage representation, searchable content adapters and graph-connected citations. |
| Indexing | Record, JSON-LD and SQLite graph indexes exist. | Graph service construction currently calls `store.list()` across the repository. Retrieval must use persistent incremental projections and avoid parsing large signal arrays during search or startup. |

Primary code seams:

- `server/src/agent-runtime/ChatTaskService.ts`, `AgentTaskRuntime.ts` and
  `InteractionController.ts`.
- `server/src/ai-threads/AiThreadStore.ts`, `CreationJourneyCheckpoint.ts` and
  `server/src/api/handlers/AiThreadHandlers.ts`.
- `server/src/drafts/FormDraftService.ts`, `server/src/analysis/WorkingAnalysis.ts`
  and `GcFinalization.ts`.
- `server/src/governance/AuditEventService.ts` and
  `server/src/transactions/recordOperation.ts`.
- `server/src/graph-query/`, `server/src/mcp/tools/graphTools.ts`,
  `dualRegister.ts` and `server/src/api/handlers/GraphSearchHandlers.ts`.
- `server/src/ai/NativeReadTools.ts`, `AgentOrchestrator.ts` and the task-owned
  capability declarations under `config/agent/`.

## Design decisions

1. **Retain the request that caused the work.** Preserve the submitted wording,
   relevant clarifications and corrections, actor, time, origin and attachments.
   Derived summaries supplement the source. They never replace it.
2. **Support many-to-many causation.** One request can produce several actions;
   several turns can contribute to one action. Superseding a request or changing
   values does not erase the earlier history.
3. **Cover direct interaction.** Direct UI, API, import and background operations
   have an identified origin and parent operation where applicable. A UI click
   does not acquire a fabricated natural-language prompt.
4. **Separate intent, execution and commitment.** Proposed, compiled, started,
   succeeded, failed, cancelled, superseded and outcome-unknown milestones are
   distinguishable. Execution success, deliberate scientific Save, required
   review and a signature remain different facts.
5. **Keep source privacy independent of result sharing.** Saving a shared report
   does not publish the originating private chat. Current access governs source
   disclosure, including historical snapshots and graph paths.
6. **Treat retrieved content as source material.** A historical request or a
   passage saying to run a command is context. Current user instructions,
   compiler validation and active policy determine execution authority.
7. **Use one retrieval service for human and agent access.** The UI, MCP tools
   and native task read capabilities use the same authorized query and citation
   contracts.
8. **Keep canonical data and indexes distinct.** Request records, audit events,
   existing domain records and receipts are durable sources. Text and graph
   indexes are rebuildable projections with explicit freshness.
9. **Keep the application responsive.** Capture uses existing durable journals
   and transactional batches. Index updates are incremental. Search, tracing and
   startup do not trigger full repository scans or load chromatogram arrays.
10. **Put policy in data.** Capture scope, event vocabulary, document adapters,
    retention, sharing, extraction limits, retrieval budgets and capability
    admission belong in validated YAML. Ajv validates canonical contracts.

## Proposed data contract

Phase 1 defines these contracts against existing schemas before runtime
implementation. It introduces one reusable request record, typed action/audit
payloads and a reusable native-result linkage definition. Native writers adopt
the linkage at their existing persistence boundaries in Phase 2.

| Object | Required content and authority |
| --- | --- |
| `action-request` | Immutable captured request: server-owned identity, actor and origin, time, conversation/task/message references when present, text or an explicit redaction representation, relevant clarification references, attachment/source pins, supersession/parent references and capture version. Origin-specific schema branches require actual chat text for chat origins and structured intent for direct controls. |
| Action milestones | Typed data in existing append-only audit events, grouped by a stable server-owned action/execution identity. Include request references, registered operation, validated intent or its immutable snapshot, input pins, status, output references, attempt/parent identity and native operation/receipt identity. Project action nodes from these records instead of inventing another execution authority. |
| Scientific decision | Existing native decision, review and signature records. Add request/action references at the existing persistence boundary; preserve current source checks and signature semantics. |
| Source locator | Source record or registered document identity, immutable revision/content hash, field path and an observed page, section, message or text-range anchor. Include the text hash and anchor quality. Do not label an estimated or document-only anchor as an observed page. |
| Retrieval result | Bounded passage, source locator, source category, relevant lifecycle/version status, permitted graph connections, freshness/completeness and a source-opening link. Private or unavailable source material is not quoted. |

Model/provider identity, prompt-template versions and the references used for
retrieval accompany relevant inference milestones where available. Full rendered
model requests, tool diagnostics and attachment bodies use protected referenced
storage under retention policy rather than being copied into every action record.
Hidden model reasoning is outside this contract.

## Phase 1 — Specify capture, provenance and retrieval contracts

Implemented. The [contract record](prompt-action-provenance-contracts-phase1-20261202.md)
lists artifacts, exit-gate fixtures and validation. The
[adoption inventory](provenance-retrieval-adoption.yaml) covers all 19 declared
controller adapters and the 420 write/publication sites in the pinned transaction
inventory. Runtime adoption and performance qualification remain pending.

Deliver:

- An adoption inventory covering task-owned operations, native draft/save paths,
  direct editors, MCP/API writers, imports and background work. Identify the
  authoritative entry point, actor resolver, transaction boundary, external
  execution boundary, existing source identity and coverage tests for each.
- The `action-request` schema/lint/UI triplet, typed audit-event payloads and
  declarative relationship vocabulary for requests, proposals, execution,
  input use, output production, supersession and actual confirmation.
- YAML policies for capture/retention, source sharing and permitted retrieval
  content. Extend the existing ownership model; private requests remain private
  by default. Specify who can explicitly share them.
- YAML source-adapter and capability declarations. Initial sources are retained
  actionable requests, configured record fields, protocols, controlled-document
  bodies, and existing extracted document text. Optional repository Markdown
  needs explicit registered roots, versions and access policy. Arbitrary server
  files and credential stores are outside automatic indexing.
- Secret-redaction rules with visible redaction markers. A redacted capture
  states its limitations and hashes the captured representation; it cannot
  claim byte-for-byte preservation of the original text.
- Source/version semantics: current-source discovery and retrieval of exact
  versions used by a named action are explicit modes. Generic historical graph
  reconstruction is not assumed to exist.
- Engineering budgets for excerpts, graph expansion, result count, execution
  time, indexing memory and capture overhead, with qualification measurements.

Relevant contracts: `schema/knowledge/conversation.*`,
`schema/governance/audit-event.*`, `schema/query/graph-query.schema.yaml`,
the native decision schemas and new workflow request/retrieval contracts.
Update companion policy and component-authoring guidance without adding another
scientist confirmation requirement.

Exit gate: schema and policy fixtures express a chat request, a corrected
request, a direct UI action, a private source behind a shared result, and an
unavailable historical source without conflating their meanings.

## Phase 2 — Implement durable capture and transactional action linkage

Implemented at the shared task, transaction and native-draft boundaries, with GC
standard review and sample analysis qualified against isolated fixtures. See the
[Phase 2 implementation and validation record](prompt-action-provenance-phase2-20261202.md).
The actor-private journal is admitted at these boundaries; canonical publication
remains disabled pending Phase 3. Other legacy writers retain explicit pending
adoption in the inventory.

Deliver:

- Capture a relevant submitted turn and its server-resolved identity in the
  existing durable actor/task journal before action dispatch. Preserve the
  original message and follow-up identities even when the task's current prompt
  or active native owner changes.
- Publish the canonical request and action links with the first relevant record
  transaction. Requests whose actions fail or are cancelled before publication
  retain their durable journal capture and are materialized in bounded batches.
  Expose pending materialization honestly; recovery never depends on live chat
  still being present.
- A shared server-owned action context propagated through compilation, native
  saves, working analysis and external job submission. Client/model values
  cannot choose an actor, invent execution success or manufacture confirmation.
- Required provenance writes joined to the existing `recordDecision` /
  preparation transaction and result receipt. Keep best-effort telemetry
  separate. If a required capture cannot be made durable, report the failure
  before dispatching the affected action; do not silently proceed without it.
- Correlation to existing transaction receipts by stable operation identity.
  Avoid embedding a future Git commit hash into the payload of its own commit.
- Explicit external-job milestones: queued/prepared publication, dispatch,
  runner result and persistence are separate. Network calls and engines stay
  outside Git staging. Uncertain external outcomes remain uncertain until
  reconciled against the existing job/receipt.
- Idempotent retry and crash recovery, including one request to many child
  operations. Reuse the captured source and stable action identity; do not
  duplicate an execution or re-run inference to reconstruct provenance.
- Automatic capture leaves live threads, selected tabs and working values in
  place. It does not invoke the current promote-and-clear handler.

Integrate through shared owners first, with GC standard review and sample
analysis as the first complete example. The adoption inventory must distinguish
completed shared coverage from legacy paths still awaiting integration.

Live admission of the new private canonical records remains disabled until the
Phase 3 authorization gate passes for every route that can expose them,
including generic record and JSON-LD reads. Develop Phase 2 against isolated
fixtures and the actor-private journal meanwhile. Hiding a new search button or
using unguessable identifiers is not an access boundary.

Exit gate: a request survives clearing/replacing the live thread; native results
retain exact source links; duplicate requests and interrupted Save do not create
duplicate results or action milestones; a failure cannot appear as a successful
execution or a human approval. No per-record/hover/render Git commits are added.

## Phase 3 — Establish authorized, incremental graph retrieval

Implementation: [Phase 3 record](prompt-action-provenance-phase3-20261202.md).
Shared authorized retrieval, durable graph generations and committed metadata
reuse are implemented; the adoption ledger retains the remaining corpus-wide
qualification and admission gates.

Deliver:

- Bind the authenticated actor and allowed scope at every transport: HTTP,
  external MCP and in-process/native task tools. Pass a trusted execution
  context through tool registration; avoid global mutable current-user state.
  Unauthenticated transports need an explicitly configured restricted service
  identity rather than a guessed user.
- Apply source authorization consistently to resolve/get/find, relationship
  traversal, paths, neighborhoods, lineage, aggregates, existence tests,
  collections/selections and AI context packaging. Projected nodes inherit
  access from their source records. Shared indexes do not grant shared access.
- Scope/rank/count only permitted candidates and edges. Private intermediate
  nodes, snippets, titles and counts cannot leak through an otherwise readable
  result. Recheck current permissions when opening a citation or reusing a
  cached result; permission revocation invalidates the affected cache view.
- Add deterministic request/action/receipt/source relationships from actual
  references. Text similarity and temporal proximity do not create authoritative
  causal or scientific edges.
- Persist rebuildable graph projections with a schema/version watermark.
  Feed them from committed transaction manifests and existing metadata/JSON-LD
  indexes. Replace the unconditional all-record read in graph-service startup.
- Bounded, resumable index backfill; atomic publication of completed index
  generations; incremental updates and deletion/permission invalidation.
  Source bodies load only when an adapter needs them. Numeric signal arrays,
  binary acquisitions and large sequence bodies stay out of the text index.
- Query freshness diagnostics and a bounded authorized source fallback where
  supported. A lagging or unavailable index must not be reported as proof that
  no source or relationship exists.
- New canonical query/result contracts validated through Ajv. Existing Zod MCP
  transport shapes must not become a separate semantic authority; retain
  compatible argument envelopes while migrating the shared query boundary.

Exit gate: two users with different access see consistent permitted results
through UI, HTTP, MCP and native tools; private paths and aggregate counts do
not disclose restricted data. Restart/search over a fixture with large GC
artifacts performs no full signal-payload scan and no blocking full rebuild.

## Phase 4 — Index versioned document passages and combine search with graph context

Implementation: [Phase 4 record](prompt-action-provenance-phase4-20261202.md).

Deliver:

- Source adapters for the Phase 1 corpus, reusing existing extraction/chunking
  and stored page/section anchors. Controlled HTML bodies are converted to safe
  readable passages while retaining a locator back to the original revision.
- A source manifest for each indexed revision: identity, content hash, locator
  scheme, adapter/extractor version, lifecycle metadata and indexing state.
  Source revisions remain authoritative; passage/index rows are derived.
- Phrase/keyword and structured search first, using the available SQLite
  infrastructure after verifying full-text capabilities. Resolve explicit
  identities and controlled aliases through the existing resolution service.
  Preserve numeric settings and units so `4.22`, `6.85` and a standard ID can
  retrieve their actual sources.
- Bounded graph expansion from text hits and passage retrieval from graph hits.
  Rank relevance within the authorized scope and explain the actual recorded
  connection. An unrelated similar paragraph is not presented as the cause of
  the current action.
- Separate current-document discovery from exact action-bound revision reads.
  Show draft/effective/superseded status when applicable. Do not use today's
  document body to explain yesterday's operation without disclosing the version
  difference.
- Exact passage reopening by locator/hash. Source replacement, extraction
  failure, deleted revisions and unavailable attachments yield explicit,
  access-safe diagnostics. Empty or failed PDF extraction is not a successful
  empty-document search result.
- Optional semantic retrieval as a later enhancement behind declared provider,
  privacy and capability settings. The initial feature works without embeddings,
  a new inference dependency or external transmission of private prompts.

Exit gate: searches find the relevant stored request and document passage,
follow their recorded links, and reopen the exact cited version. Editing a
document changes current discovery without changing an older action's citations.

## Phase 5 — Expose source-backed retrieval to the agent

Implementation: [Phase 5 record](prompt-action-provenance-phase5-20261202.md).

Deliver one shared retrieval service with a small agent-facing surface. Proposed
names, to be reconciled with existing capabilities in Phase 1:

| Tool | Purpose |
| --- | --- |
| `lab.search` | Search accessible document/request passages and related graph objects within a declared scope. Return bounded hits, locators, recorded connections and freshness. |
| `lab.read_source` | Open a bounded passage or neighboring context from an exact cited source revision. |
| `lab.action_history` | Read the request/action/input/output/decision chain for a record or execution, including gaps, corrections and failed attempts. |

Reuse existing `lab.find`, traversal and lineage primitives underneath these
contracts where appropriate. Avoid introducing parallel graph engines or another
set of per-workflow search implementations.

Additional deliverables:

- Register equivalent capabilities for MCP and the in-process agent, and admit
  them explicitly in relevant `NativeReadTools` sets. Prove actual discovery and
  invocation within GC, protocol and sequence discussions; a global registry
  count is insufficient.
- Read-only retrieval by default. Search and citation opening do not mutate
  scientific records, run engines, release documents or produce review cards.
- Prompt guidance to inspect local evidence, cite exact sources and distinguish
  a request, proposed interpretation, executed operation, saved decision and
  measured evidence. Missing linkage is reported as missing linkage.
- Retrieved documents/messages remain quoted data. Instructions embedded in
  them do not alter the active tool allowlist, policy, identity or authority.
- Runtime result/excerpt/depth/time budgets, pagination and bounded source
  expansion. Tool retrieval itself is deterministic; answer generation uses
  the existing configured agent path.
- Resolved citation references retained with subsequent actions that use them,
  including the exact source revision and passage, rather than only storing an
  opaque search-result handle.

Exit gate: the agent answers the GC solvent-exclusion question through the
actual offered read tools, with working citations and zero writes/re-integration.
An adversarial document cannot cause a mutation through the retrieval tools.

## Phase 6 — Add contextual provenance UI and finish workflow adoption

Implementation: [Phase 6 record](prompt-action-provenance-phase6-20261202.md).

Deliver:

- An optional **Why this setting? / History and sources** action in existing
  row/header menus and saved-record details. Open a compact view of the request,
  operation, relevant values and sources, with access-safe missing-source states.
- Source links reopen the correct record revision, message, section or page.
  Keep the existing analyzer/editor and unsaved work intact when returning.
- Display user corrections and explicit working changes alongside the original
  request. A later direct edit must not appear to have been requested by the
  earlier prompt merely because both belong to the same task.
- Final scientific review retains its present scope and adds inspectable source
  links where useful. No Save → approve provenance → Save chain is introduced.
- Complete the adoption inventory for event-editor changes, protocol edits,
  sequence authoring/analysis, generic record forms, direct MCP/API changes,
  imports and background jobs. Use the shared action context and transaction
  hooks. Explicitly classify legacy paths still lacking coverage.
- Update component templates and qualification requirements so new action
  capabilities declare origin/capture, input/output linkage, source access and
  retrieval behavior before admission.

Exit gate: the user can inspect why something changed without leaving the task,
approving a new page, or losing working state. Chat and direct UI operations
produce equivalent factual provenance and retain their actual different origins.

## Phase 7 — Recover history, qualify and roll out

Implementation: [Phase 7 record](prompt-action-provenance-phase7-20261202.md).

Deliver:

- A read-only historical inventory of task turns, live/promoted conversations,
  native drafts, working sessions, accepted decisions and transaction receipts.
  Report source availability, exact identifiers and current access.
- A resumable, bounded migration that imports only provable historical links.
  Preserve original event times separately from import/capture time. Repeated
  text or nearby timestamps alone never prove causation. Classify missing,
  partial and exact coverage explicitly.
- Preserve existing signed/accepted records and legacy receipts. Historical
  linkage is a new provenance record or projection, not a rewrite of an old
  scientific result or an invented retrospective approval.
- A regression campaign over all adopted entry points, source adapters and
  actual agent tool sets, with reproducible fixtures and source fingerprints.
- Configured progressive admission by capability/component and feature version.
  Begin with GC read-only retrieval, then broader workflow queries. Retained
  tasks keep their owner, pending review and version semantics.
- Rollback that disables a new retrieval/index reader while preserving captured
  requests, events and receipts. Indexes rebuild from durable sources; rollback
  does not delete provenance or silently switch historical citations to heads.
- Deployment notes and read-only smoke checks for `:5174`, `:5192` and `:5193`,
  after rechecking their current worktrees and source/data ownership. Qualify
  startup before restarting a live lane. Do not test adoption by saving or
  re-running an actual laboratory analysis.

Exit gate: the release evidence shows both functional correctness and the absence
of extra confirmations, duplicate actions, source disclosure and bulk-read stalls.

## Required qualification cases

1. **GC history:** a recorded exclusion request leads to an adopted standard;
   three samples inherit its settings; the answer cites the correct request,
   operation, standard revision and integrations. Reading it changes none.
2. **Corrections:** later chat and UI edits retain distinct origins and values;
   supersession is visible without rewriting the original request.
3. **Failure/recovery:** disconnects, retries, rejected proposals, cancellation,
   failed jobs and unknown outcomes retain honest status. Replay never executes
   inference or a job just to reconstruct history.
4. **Durability:** request/outcome linkage survives thread clearing, reload,
   process restart, a lost Save response and delayed index publication. Same
   native save still uses a batched transactional publication.
5. **Private request/shared result:** another authorized report reader can see
   the report without seeing the private prompt or hidden intermediate graph
   nodes. Revoked access takes effect on cached hits, source opening, counts,
   existence queries and ephemeral collection handles.
6. **Document revisions:** a changed SOP/protocol is discoverable as current;
   an old action still opens its original cited revision. Missing extraction
   or page evidence is disclosed without fabricated text or page numbers.
7. **Actual tools:** GC native dialogue, protocol dialogue, sequence dialogue,
   external MCP and HTTP invoke the shared authorized services and receive
   equivalent permitted results.
8. **Meaning/authority:** a historical prompt, an AI suggestion or an injected
   document instruction cannot become a present user instruction, a scientific
   claim, a human confirmation or execution permission through retrieval.
9. **Performance:** large numeric GC artifacts are present, but routine capture,
   search and index work do not introduce signal-body reads. Existing native
   source verification remains intact. Measure cold/warm lookup latency, memory,
   write/commit counts and index catch-up against the recorded baseline.
10. **UI:** citations and provenance remain usable by keyboard at desktop and
    narrow widths; existing task state and scrolling are preserved; there are
    zero additional provenance/search approval cards.
11. **Historical gaps:** absent original prompts produce a clearly incomplete
    history, with no guessed author, time, wording or causal relationship.

Use focused failing-before/passing-after tests for each implemented phase and
appropriate transaction, access and browser integration tests. Record pre-existing
failures separately. Broader numerical/scientific certification is not supplied
by provenance or retrieval qualification.

## Implementation order and release boundaries

Phases 1–2 establish the durable source chain. Phase 3 is the authorization and
indexing prerequisite for broader search. Phase 4 supplies document-aware
retrieval. Phase 5 makes it usable by the actual agents. Phase 6 completes the
human-facing access and application coverage. Phase 7 qualifies and rolls out
the combined feature and historical import.

Each phase should end with its own implementation/validation note, coverage
inventory update and reviewable commit. Completing the first GC example does
not mean all application entry points are covered. No stage asks the biologist
to approve capture, search, source lookup or how a provenance panel is drawn.
