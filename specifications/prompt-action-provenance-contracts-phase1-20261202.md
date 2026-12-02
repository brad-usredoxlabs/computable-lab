# Prompt provenance and document retrieval: Phase 1 contracts

Status: contract implementation, 2026-12-02. Baseline:
`0277c4d8478094a34a5f7230c31d45c2ed79d393`, branch
`cc/conversation-controller`, worktree `/home/brad/Projects/computable-lab-cc`.
The [implementation plan](prompt-action-provenance-and-document-retrieval-plan-20261202.md)
defines the seven phases. This phase completes the contract and inventory gate;
runtime capture, indexing, new tools and live-lane rollout remain pending.

Subsequent implementation: [Phase 2](prompt-action-provenance-phase2-20261202.md)
adds actor-private capture and transactional linkage. The results below record
the Phase 1 boundary; the current policy and adoption inventory now also include
Phase 2. Canonical publication and retrieval remain disabled.

## Authority and interaction policy

The governing [biologist intent policy](biologist-intent-and-surface-design.md)
requires automatic request retention and authorized source lookup without another
approval card or journey stop. Historical requests and proposals are operational
provenance. They are not scientific evidence, current instructions, confirmations
or signatures. Deliberate scientific Save and applicable regulated controls keep
their existing native authority. Foundational principle 12 is unchanged.

The companion policy and [component-authoring guide](journey-component-authoring.md)
now state these requirements for future work. They do not claim that every
existing writer or read surface has adopted them.

## Implemented artifacts

| Artifact | Purpose |
| --- | --- |
| [Action request schema](../schema/workflow/action-request.schema.yaml), [lint](../schema/workflow/action-request.lint.yaml), [UI](../schema/workflow/action-request.ui.yaml) | Captured source request, correction links and read-only presentation. Existing HTTP authoring policy denies manual create/update while capture is not admitted. |
| [Action provenance definitions](../schema/workflow/action-provenance.schema.yaml) | Pinned references, action milestones, execution proofs, native linkage and observed inference metadata. |
| [Audit event schema](../schema/governance/audit-event.schema.yaml) | Applies the typed payload contract only to the reserved `provenance_` namespace. Existing unrelated audit events retain their contract. |
| [Source retrieval contract](../schema/query/source-retrieval.schema.yaml) | Version selection, bounded search/read/history requests, citations, locators, relationships and honest gaps. |
| [Policy schema](../schema/workflow/provenance-retrieval-policy.schema.yaml) and [policy declaration](../config/agent/provenance-retrieval.yaml) | Capture, privacy, retention, redaction, relationship authority, source adapters, capabilities, budgets and admission gates. |
| [Inventory schema](../schema/workflow/provenance-retrieval-adoption.schema.yaml) and [adoption inventory](provenance-retrieval-adoption.yaml) | Existing owners and boundaries, explicitly pending runtime adoption. |
| [Synthetic fixtures](../test-prompts/provenance-retrieval-contracts.yaml) and [contract tests](../server/src/schema/ProvenanceRetrievalContracts.test.ts) | Positive and negative examples through the actual schema registry, Ajv, lint and UI loaders; actual HTTP authoring denial. |

Schemas for record payloads, queries and configuration remain distinct. Only
`action-request` is a new canonical record kind. Audit events and native results
remain owned by their existing services. No new execution or permission authority
is introduced.

## Request capture and operation linkage

An `ARQ-` identity belongs to one immutable capture. A chat origin retains the
actual endpoint, thread and message identity and submitted text, with optional
conversation/task/route context. Corrections retain their own text and typed,
revision-pinned `supersedes`, `clarifies` or `continues` links. Direct UI, API,
import and background origins require the actual component/entry point and
structured operation/values instead of an invented prompt. Attachments are pins.

Actor, timestamps, source identity and capture version are server-owned. The
schema distinguishes a resolved user from a configured service identity. It does
not resolve an identity or verify that a client-supplied identity is truthful.
Later writers must bind the authenticated actor and refuse client/model overrides.

Text captures declare `verbatim` or `redacted`; hashes cover the captured UTF-8
representation. Redacted content requires visible markers, reasons and UTF-16
offsets. Hash correspondence, offset ranges, marker correspondence and actual
source versions require runtime verification; JSON Schema alone does not prove
them. Declarative secret rules cover structured credential fields and recognized
text credentials. Redaction qualification remains pending, including attachments,
derived text and diagnostics; these patterns are not a claim to detect every secret.

Existing audit events group milestones by stable `subjectId` of type `action`.
Their data retains request refs, exact input/output versions, the registered native
operation, optional intent snapshot/reference and parent/attempt identities.
Observed inference metadata can retain provider, model, exact template hash and
source pins. Full rendered requests and retrieval snapshots use protected pinned
artifacts with their own retention/access, not unrestricted inline diagnostics.
Hidden reasoning has no inference field.

| Milestone | Required additional fact |
| --- | --- |
| requested | At least one pinned captured request. |
| proposed | Actual native operation, with source refs; no execution implied. |
| compiled | Pinned native compile result. |
| queued / started / succeeded | Execution locator or proof of the declared kind. Queueing is not success. |
| failed | Failure code, message and retryability. |
| cancelled | Recorded cancellation reason. |
| superseded | Explicit replaced action identities. |
| outcome_unknown | Native recovery state and original operation identity. |
| scientific_saved | Existing native scientific receipt and exact scope hash. |
| user_confirmed | That native decision plus actual user, time, method and native-action origin. |
| signed | That native decision plus a pinned existing signature record and signer/time. |

`runner-result`, `transaction-receipt` and `read-result` accept only their matching
proof shape. Compilation/execution cannot contain a scientific decision,
confirmation or signature. Unknown reserved milestones fail validation. The
reusable `nativeLinkage` definition carries request refs and action IDs; it does
not certify review or require native results to point to their own future commit.
Phase 2 must adopt it in existing native schemas and persistence owners.

Required capture must become durable before dispatch. Publish canonical request
links with the existing record transaction, or in bounded recovery batches for
actions that never reach a scientific save. External jobs stay outside Git
staging; commit queue/preparation before dispatch and reconcile uncertain results.
Do not use the existing best-effort audit append as the sole durability guarantee.
Do not use thread promotion that clears the working conversation as capture.

## Privacy, retention and source semantics

The policy declares a proposed creator-private `KindRule`, referencing the
existing ownership model. It installs no lab ownership-policy document, default
grant, synthetic actor or change to existing lab fallback rules. Current owner/
sharing-policy authority controls explicit sharing with users, groups or projects.
Result sharing never inherits into request sharing. Source disclosure must recheck
current access even for historical pins, cached passages and graph paths.

Canonical captures remain while referenced under the existing record-retention
policy. Pending journal captures remain until durable publication; protected
diagnostics have a seven-day target retention. Source removal produces an
unavailable-source marker instead of reconstructed wording. Later runtime work
must enforce retention and record any applicable preservation obligation.

Every locator pins a record revision and content hash, or an explicitly admitted
repository root, relative path, commit and file hash. It identifies the field and
extracted text hash plus an observed message/page/section/text-range anchor, or
honest document-only quality. PDF pages are one-based. Text offsets declare
UTF-16 code units and whether they refer to source text or extracted text. Readers
must verify pins and anchors against actual content. Arbitrary absolute filesystem
paths and guessed page numbers are not locators.

Queries distinguish current-source discovery, exact sources bound to a named
action, and explicitly pinned versions. Action-bound mode does not request a
reconstructed historical graph. Responses identify completeness and index
freshness. Unavailable/private sources use generic gaps without private IDs,
authors or text. Runtime authorization must also filter counts, paths, caches and
timing-sensitive diagnostics; structural gap validation alone cannot prove that.

Declared adapters cover captured requests, selected descriptive record fields,
protocol prose and step text, controlled-document bodies and extracted PDF pages.
Missing optional fields yield no text; readers must not serialize arbitrary object
subtrees or load signal arrays. Legacy conversations require actual action-linked
user-message identities and are disabled. Repository Markdown is disabled with
no roots; enabling a root requires explicit version/access policy.

`lab.search`, `lab.read_source` and `lab.action_history` are reserved read-only
capability declarations with strict input/result schema references and trusted
actor context. They are not registered runtime tools in Phase 1. No request input
can override the actor or grant permissions. Historical source text remains data
even when it contains instructions.

## Inventory and admission

The inventory maps all 19 declared controller adapters and 39 writer-owner groups
from the existing transaction manifest: 420 record/repository/Git publication
sites, pinned by manifest hash and per-owner file/count checks. Fourteen entry
families identify actor resolution, transaction and external-work boundaries,
source identities and existing tests. Six read surfaces retain explicit permission
gates: generic records, JSON-LD, HTTP graph, MCP graph, in-process tools and native
discussion. This is a grouped adoption inventory of the pinned manifest, not a
claim that every function has passed a new runtime campaign.

Existing test references are starting points, not provenance coverage. Every
family remains capture-pending and qualification-not-run. Unimplemented adapters
stay identified as such. The inventory cannot declare adoption complete while
these gates remain pending.

Admission is `contract-only`: capture/retrieval are false, tools unadvertised,
and trusted actor, generic-record, JSON-LD, graph, versions, transactional capture,
redaction and qualification gates are pending. The current config is a declaration
for future consumers, not a runtime feature switch already read by those services.
The existing lint authoring gate blocks generic HTTP request create/update. It
does not replace future native capture admission, immutability, read authorization
or direct-store/MCP controls. No canonical request records are created here.

Budgets declare 20 hits, 2,000-character excerpts, 12,000-character source reads,
graph depth 3 / 200 nodes, 2-second query and 5-second source-read limits,
500 rows / 1 MiB per indexing batch, 128 MiB indexing memory and 100 journal
entries per batch. These are declared ceilings for later interpreters. Targets
are query p95 at most 1 second, at most 1 second added startup, at most 10% save
overhead, zero full signal scans and zero extra approval cards. Measurements
explicitly remain `not-measured`; no performance result is claimed in Phase 1.

## Validation

The contract tests were introduced and observed failing before implementation.
Additional negative fixtures exposed execution-proof, confirmation and authoring
gaps before the declarations were tightened. Validation uses the actual Ajv
registry and lint/UI loaders without relaxing strict schema checks.

| Check | Result |
| --- | --- |
| `npm run test:run -w server -- src/schema/ProvenanceRetrievalContracts.test.ts src/schema/governanceSchemas.test.ts src/schema/OwnershipPolicySchema.test.ts src/api/handlers/RecordHandlers.authoring.test.ts src/journeys/Installation.test.ts` | 87 tests pass in five suites, including 52 new contract cases. |
| `npm run transactions:inventory -w server` | Full source scan checks the writer manifest; four pre-existing line offsets from the library/term fixes were refreshed, with no added/removed sites or changed owners/boundaries. |
| `npm run typecheck -w server` | Six existing multipart typing errors; exact same diagnostics on an isolated archive of baseline `0277c4d84` using the same dependencies. No new type errors. |
| `npm run test:run -w server -- src/governance/AuditEventService.test.ts` | 11 pass, two fail; both failures reproduce on the isolated unchanged baseline. The matching-signature update and config-free mutation cases expect `success: true` from their mocked handler responses. They are not new schema regressions. |
| Documentation links and `git diff --check` | Relative links resolve and whitespace checks pass. |

The manifest scan still covers 1,967 source files and 1,134 total candidate sites;
the provenance inventory selects the 420 record/repository/publication sites.
Refreshing source locations does not qualify their future provenance behavior.
Validation is contract-level, not a browser campaign or scientific qualification.

No live service restart or rollout is part of this contract phase. Phase 2 adds
durable journal capture and transactional native linkage; Phase 3 qualifies all
read/actor gates before private canonical capture is admitted.
