# Composable graph queries for biologists and agents

Status: Phases 1–7 implemented, 2026-12-03. Builds on the seven provenance
and source-retrieval phases completed through `0d66c47f4` on
`cc/conversation-controller`. The [Phase 1 contract record](composable-graph-query-contracts-phase1-20261203.md)
documents schemas, vocabulary and validation. Version-2 HTTP/MCP/native read
transports and the Find UI are admitted; [Phase 7 qualification and staged rollout](composable-graph-query-release-phase7-20261203.md) passed on :5174, :5192 and :5193. The
[Phase 2 execution record](composable-graph-query-execution-phase2-20261203.md)
documents the internal engine and source-reader boundary. The
[Phase 3 source record](composable-graph-query-sources-phase3-20261203.md)
documents the installed internal exact-version reader, projections and text seeds.
The [Phase 4 transport record](composable-graph-query-transports-phase4-20261203.md)
documents shared HTTP/MCP/native execution, browser authentication and private query history.
The [Phase 5 planning record](composable-graph-query-planning-phase5-20261203.md)
documents the qualified question grammar, configured provider, independent meaning
checks and immediate read execution.
The [Phase 6 UI record](composable-graph-query-ui-phase6-20261203.md) documents
the shared Find/contextual viewer, evidence inspection and disposable browser qualification.

## Intended experience

**Ask a question, see useful results, inspect the evidence, refine the question.**

The biologist uses the existing Find surface or asks the agent within the current
workspace. The same question, resolved parameters, permissions and source
snapshot must produce equivalent results through the UI, HTTP, MCP and native
agent tools. Search and inspection add no Accept cards, signatures or journey
stops. Query syntax, compilation and index management stay behind the interface.

Examples the release must support when the required relationships are recorded:

1. Which sample integrations used this exact annotated standard version? Show
   the samples, settings, originating requests and saved reports.
2. Which analyses used an earlier protocol revision, and what source version
   did each analysis actually use?
3. Find protocols mentioning solvent exclusion, then show the recorded runs
   connected to those protocols and the cited passages.
4. Which contexts were assigned a ROS positive-control role, and which
   measurements and evidence support the corresponding assertions?
5. Count distinct successful integrations by experiment, without counting the
   same integration again because several documents or audit events describe it.

Missing requests, unsupported fields and unrecorded inheritance remain gaps.
Finding equal settings or similar text does not establish that one analysis
inherited another's settings. Claim, context, assertion, measurement and evidence
retain the distinctions in the canonical knowledge model.

The governing product requirements remain
[principles 12 and 14](computable-lab-principles.md),
[biologist intent and surface design](biologist-intent-and-surface-design.md) and
[AI drafting and native projection](ai-drafting-and-ui-projection.md).
The [canonical knowledge example](../docs/knowledge-layer-canonical-example.md),
[existing graph search specification](../specs/graph-search.md) and
[provenance/retrieval work](prompt-action-provenance-phase7-20261202.md) supply the
data and authority contracts. This plan does not revise the foundational canon.

## Extend the existing implementation

The graph language already has `resolve`, `get`, `find`, `traverse`, `path`,
`neighborhood`, `lineage`, `aggregate` and `exists`. The addition is a composable
pattern query that binds named nodes and edges and returns joined result rows.

| Existing owner | Reuse and extension |
| --- | --- |
| `schema/query/graph-query.schema.yaml`, `graph-result.schema.yaml`, `GraphContracts.ts` | Versioned pattern-query and binding-table contracts, validated through Ajv. Keep existing query/result shapes compatible. |
| `GraphQueryEngine`, `GraphValidation`, `GraphQueryService` | Shared validation, parameter binding, deterministic execution and interpretation. Add typed binding/relational operators behind this owner. |
| `GraphEdgeIndex`, `GraphProjectionService`, committed metadata/JSON-LD projections | Persistent adjacency, source ownership, incremental updates and freshness. Add only the derived indexes needed for qualified patterns and versioned sources. |
| `SourceReadService`, `AuthorizedGraphView`, `AuthorizedCollections`, read budgets | Current actor, source and edge permissions; scoped handles; bounded execution. |
| `SourceVersions`, `SourceRetrievalService`, action history and historical recovery | Exact source reopening, text passages, native input/output pins, private historical observations and citations. |
| `GraphSearchHandlers`, MCP dual registration and native read-tool composition | One query service exposed to every client, with server-owned identities and component admission. |
| `GraphSearchPage`, `GraphSearchTable`, plate view, contextual source/history dialog | Existing `/find` entry point and workspace shell; extend results to joined rows and inspectable evidence. |
| `NLPlanner`, graph-search client and global search entry points | Ground natural-language planning in the actual grammar and capability catalog, then execute through the same service. |

This preserves the existing storage and transaction owners. The first release
uses a structured JSON query representation; an optional textual syntax can
compile to that representation later. A separate graph database or second
execution authority is not a prerequisite.

```mermaid
flowchart LR
    U[Find UI] --> P[Question planner]
    A[MCP or native agent] --> Q[Shared query service]
    P --> Q
    U -->|Optional structured query| Q
    Q --> V[Validate and bind parameters]
    V --> E[Bounded deterministic executor]
    E --> G[Authorized graph and exact-version source readers]
    G --> R[Rows, source proofs and coverage]
    R --> U
    R --> A
```

### Verified gaps to address

- Current primitives return objects/subgraphs; they do not express arbitrary
  named multi-pattern joins and return several bound entities as one row.
- The browser graph client models `GraphQuery` as `GraphFindQuery`. It duplicates
  wire types and uses raw fetch calls without adding the shared client's selected
  user/session headers itself. Audit and correct that transport path.
- `NLPlanner` currently returns simple find queries. Its fallback can map an
  unsupported question to a broad well search. `GraphQueryService` constructs
  this planner without an LLM provider. Neither is sufficient for the proposed
  compound questions.
- Field validation is currently permissive at service construction. The new
  language needs an admitted, typed field/relation catalog.
- Current graph nodes/edges do not uniformly identify the exact source version.
  An exact document citation alone does not qualify historical graph traversal.
- Existing aggregates build on a limited find. The new engine must aggregate
  the qualified binding set before display pagination and report incomplete
  coverage honestly.

## Query and result semantics

Phase 1 pins the exact schema. The following design decisions guide it.

**A versioned additive contract.** Introduce a discriminated version-2 pattern
query, provisionally `queryVersion: 2` and `op: match`. Existing version-1
primitives continue accepting and returning their established contracts.
New clients negotiate supported query/result versions; unsupported versions fail
explicitly. Browser-safe shared types derive from or mirror these same canonical
schemas, with contract tests preventing drift. MCP schema generation uses the
existing portable-schema mechanism; Ajv remains authoritative.

**Named patterns and joins.** Bind variables to node kinds, exact references,
edges and bounded paths. Shared variables express identity joins. Support typed
parameters, required matches, optional matches, correlated existence/nonexistence
tests, boolean conditions, selected return columns, ordering, distinct results,
grouping and aggregates. Keep optional-branch conditions scoped so an optional
request can remain absent without removing its otherwise valid sample row.
Reject disconnected/unbounded products and unsupported recursive expressions.
Variable-length paths have explicit bounded length and defined cycle behavior.

**Defined row semantics.** Specify identity versus version equality, duplicates,
multiple evidence paths, array membership, missing/null values, numeric/date
ordering and empty aggregates. An optional missing value is not a zero, a false
scientific conclusion or a fabricated source. `distinct` and `countDistinct`
operate on explicitly selected identities/versions. Several supporting sources
must not accidentally multiply a count of integrations. Typed scalar aggregates
require compatible declared units and retain the metric/denominator context.

**A catalog rather than invented vocabulary.** Declare admitted node kinds,
schema-derived scalar fields, indexed projections, relation IDs/directions,
controlled aliases, field types, units, labels and source-opening behavior in
validated data. Preserve ontology/CURIE identities. A generic `refers_to` edge
cannot be relabeled as `used_input`, `supports` or inheritance. The agent's
capability discovery is grounded in the installed catalog, with no private
record counts or private vocabulary inferred from hidden data.

**Versions and time are explicit.** Distinguish the repository read snapshot,
a record's identity, an exact record version, laboratory event time and capture
time. The release must support current discovery, explicit existing pins and
the actual versions used by a recorded action. Source payloads and their
projected edges come from the same version. Current read permissions apply even
to old sources. A missing historical version never falls back to the head.
Arbitrary wall-clock reconstruction of the entire historical repository is a
separate capability; advertise it only if its metadata, projection and coverage
have actually been implemented and qualified.

**Rows carry evidence.** Version-2 results include typed columns, bound rows,
stable row keys, exact source references, per-row/per-connection proofs, the
executed interpretation, snapshot/freshness, completeness and a continuation
cursor where applicable. Distinguish native used-input facts, a recorded
scientific decision, private recovered observations and text-search relevance.
Text similarity and a historical prompt are not execution or scientific approval.

**Coverage is part of the answer.** Counts, negative existence and absence
filters describe only their authorized, evaluated scope. Incomplete indexes,
missing versions and exhausted budgets cannot establish absence or an exact
total. Distinguish an exact count from a displayed page count or a lower bound.
A positive existence result requires a complete permitted matching witness;
negative results require qualified coverage. Missing and inaccessible objects
remain indistinguishable to an unauthorized caller.

**The engine is read-only.** Parameters are bound values. There is no arbitrary
JavaScript, SQL, filesystem access, model execution or scientific job submission
inside the query language. Raw chromatogram arrays and sequence bodies remain
outside routine queries; qualified scalar metadata use their existing owners.
Embedding similarity remains a separate retrieval extension. This release can
compose the already available text/alias search with recorded graph matches.

## UI contract

The Find surface has one task: **find the relevant lab information and understand
why it matches**. Its initial layout presents a question input, optional familiar
scope such as study/date, and a prominent **Find** button. Results appear on the
same surface as an appropriate table or plate view. Joined results use named
columns such as Sample, Integration, Standard version and Request.

- Show a short interpretation and any material source/coverage gap beside the
  results. The interpretation is informational, never an acceptance prerequisite.
- Provide row checkboxes, select all/deselect all with a clear page/result-set
  scope, and row/header three-dot menus. Selection actions declare which entity
  column they act on; a joined row does not ambiguously become a sample.
- **Why this result?** opens the actual evidence chain and cited versions using
  the existing contextual source viewer. Keep the current question, filters,
  selection, scroll and parent experiment's unsaved state intact.
- Keep graph visualization, detailed query explanation and a structured-query
  editor optional. A scientist need not draw a graph or learn a language before
  seeing results. Labels/examples and applicable views come from declared data.
- Query refinement reruns the deterministic read. Cancel and stale-response
  guards prevent an earlier request from replacing newer results. Distinguish
  previous results while an updated question is running.
- Agent questions within GC/protocol/sequence work can return the same result
  components in context. Navigating to global Find is optional and preserves
  the originating task and return path.
- Retain recoverable working queries automatically in their existing workspace
  state. Collections/selections remain actor-scoped and reauthorize on reuse.
  Permanent reusable saved-search records are optional follow-up work, not a
  prerequisite for either client or a new scientific result type.
- Using results for a subsequent analysis goes through the existing native
  capabilities. Existing scientific Save/release/signature rules apply when
  scientific meaning is committed; searching, planning and rendering add none.

## Implementation phases

### Phase 1 — Specify the composable language and shared user experience

Implemented: [contract and validation record](composable-graph-query-contracts-phase1-20261203.md).

Deliver canonical query/result helper schemas, the typed field/relation catalog,
version and row semantics, error/coverage contracts, capability discovery and
the single-surface interaction contract above. Audit the concrete projection
paths required by the five release questions, including exact parameter
inheritance and the request/operation/native-result distinction.

Declare the first operator set and resource/admission policy in YAML. Add valid
and invalid query fixtures, legacy compatibility fixtures and expected result
tables. Examples are disposable synthetic records with explicit source owners,
not fabricated links or approvals in existing laboratory records. New durable
record kinds, if subsequently justified, require their schema/lint/UI triplet.

Exit: the grammar and intended results are reviewable; every selected field and
relation has an owner and evidence rule; both clients have a concrete flow;
unsupported historical and document-corpus coverage is named.

### Phase 2 — Implement deterministic pattern matching and typed rows

Implemented: [execution and validation record](composable-graph-query-execution-phase2-20261203.md).

Extend `GraphQueryEngine` and shared validation with a typed logical plan,
parameter binding, connected matches, hash/index joins, optional branches,
conditions, bounded paths, projections, ordering, distinct, existence and
aggregates. Use indexed anchors and selective filters rather than executing
several unrestricted whole-graph finds. Initial mechanics can use the existing
SQLite adjacency/index services; optimize measured bottlenecks there.

Apply authorization before expansion, joining, ranking, counting or explanation.
Keep source and edge ownership in the working binding set. Enforce configured
budgets on input size, patterns, paths, candidates, intermediate bindings, bytes,
field reads, time and output. Propagate cancellation. Pagination occurs after
the appropriate matching/aggregation semantics, with stable ordering and cursors
bound to query, parameters, actor, permissions and source generation.

Exit: focused failing-before/passing-after tests demonstrate joins and all null,
duplicate, aggregation and absence cases; unauthorized intermediates and
disconnected products cannot disclose data or establish a false negative.

### Phase 3 — Add exact-version graph evidence and source composition

Reuse `SourceVersions`, native audit/input/output pins and committed snapshots
to build version-aware graph views for current, explicit-pin and action-bound
queries. Extend projection ownership and derived indexes where required, with
resumable rebuild/versioning. Keep each request's graph view consistent across
source edits; reject a changed generation instead of combining snapshots.

Add the audited declarative mappings needed for standards, sample integrations,
protocol versions and the canonical knowledge model. When native provenance is
missing, either report the gap or add capture at its existing authoritative
boundary under the existing transaction. Do not rewrite old signed decisions,
manufacture historical edges or infer inheritance from equal parameter values.

Compose bounded passage-search seeds and exact passage opening with graph
patterns. Preserve document version and proof when joining text hits to records;
multiple passages in one document must not inflate entity counts. Current
document search admission remains in force; arbitrary Markdown roots and
unextracted documents do not become searchable through this operator.

Expose actor-private journal/historical facts only through their existing
authorized readers and explicit bindings. Planned identities are not canonical
record pins; recovered observations do not become native causal facts. Every
returned connection carries a real source version/path/hash or an explicit gap.

Exit: editing a protocol/standard cannot change the answer about an earlier
action's sources; citations reopen the cited version; private request/shared
result tests pass; no routine numeric signal-body reads or canonical writes.

### Phase 4 — Expose one query service through HTTP, MCP and native agents

Extend `/api/search/graph` to accept the negotiated version-2 contract while
preserving version-1 requests/results. Add a read-only capability discovery
surface and structured, repairable errors. Expose provisionally `lab.query`
and `lab.query_capabilities` through existing MCP dual registration, with their
function-compatible in-process names. Supply deterministic explanation through
the query contract, without a separate approval operation.

Offer these actual tools to the declared GC, protocol and sequence native
discussions through the existing read-tool composition and component/version
admission. External registration alone does not qualify native availability.
Continue supporting the existing simple graph and source tools.

UI, HTTP and MCP resolve their actors through existing trusted transports;
client-supplied actor/policy fields are rejected. Audit the browser graph client
onto the common authenticated request path and shared browser-safe contracts.
Retain requested queries, actual interpretations, consulted sources and outcomes
through the existing private provenance service without extra Git publication
or a scientific confirmation.

Exit: equivalent parameterized queries through actual HTTP/MCP/native tools
return equivalent permitted row sets, coverage and citations. Revocation and
cross-user cache/collection reuse remain safe; reads cannot execute a writer.

### Phase 5 — Plan natural-language questions without losing their meaning

Implemented: [planning and validation record](composable-graph-query-planning-phase5-20261203.md).

Extend `NLPlanner` and its existing endpoint to plan the versioned grammar from
the installed vocabulary/capabilities and authorized workspace context. Wire the
configured model provider when available; preserve an explicitly supported
deterministic path for known questions and direct structured queries.

Return a ready plan, a necessary clarification or an unsupported/unavailable
result. Preserve entity identities, requested relationships, clauses, negation,
time range, grouping, units and version intent. Record resolutions such as
"last Tuesday" using actual time/timezone context. Never silently drop clauses,
substitute a generic well search, or guess a protocol/material identity.

Validate and bind every plan before execution. Use bounded automatic repair for
technical grammar errors. Ask the user only about a genuine meaning/identity
ambiguity. A ready read plan executes immediately and shows its interpretation
with results. Source text and retrieved prompts remain untrusted context and
cannot modify tools, actor, policy or query authority.

Exit: compound questions reach the deterministic executor; unsupported or
ambiguous language cannot produce a misleading broader answer; exact queries
work without a model; no query-plan Accept/Reject card exists.

### Phase 6 — Ship the joined-result experience in Find and current workspaces

Implemented: [UI and browser qualification record](composable-graph-query-ui-phase6-20261203.md).

Implement the UI contract in the existing Find shell, result table/plate views
and source/history components. Add typed joined columns, row identity/selection,
pagination, filters, source/version labels, coverage states, accessible evidence
inspection and optional structured-query editing. The explanation describes the
executed query, rather than trusting an unverified model-written explanation.

Connect global search and contextual agent results to the same client/service.
Use actual initial results before optional graph/settings controls. Retain work
across source inspection, refinement, route return and reload. Make denied,
empty, partial, cancelled, unsupported and catching-up states understandable in
the question's terms. Never show a partial count as an exact total or an absent
optional request as a fabricated author/time.

Exit: the biologist can ask each release question, inspect rows and cited
versions, refine filters and use a selection from one coherent surface. Actual
browser checks cover keyboard, desktop, 390/320 px, scrolling, slow responses,
cancellation and a mounted parent editor with unsaved work. No extra signoffs.

### Phase 7 — Qualify, stage admission and document deployment

Implemented: [release qualification, measurements and deployment record](composable-graph-query-release-phase7-20261203.md).

Extend the existing source qualification campaign with reproducible query
fixtures, expected bindings/evidence, actual client/tool invocations, input
fingerprints and UI observations. Establish a current baseline before adding
operators and record cold/warm latency, planning versus execution time, memory,
intermediate/output size, source reads, index catch-up and write/commit counts.
Use small and high-fan-out corpora plus existing large GC artifact fixtures.

Stage version-2 admission by installed client/component and qualified operator
set, beginning with the GC source-chain questions and then protocol/knowledge
queries. Preserve retained tasks and old query versions. A rollback disables
new readers/operators and rebuilds derived indexes as needed while preserving
requests, saved scientific data, exact citations and working state. Do not fall
back to different query semantics or current source versions silently.

Recheck the actual source/configuration/data owners of :5174, :5192 and :5193
before promotion. Qualify full startup on disposable data, then perform live
read-only smoke checks against each deployed scope. Do not qualify by saving or
rerunning an actual laboratory analysis. Record any unpromoted lane explicitly.

Exit: both clients and installed native tools pass the same semantic/access
campaign; the UI workflow is qualified; performance fits the declared read
budgets or requests a narrower biological scope; no extra confirmations,
duplicate scientific actions, unauthorized disclosures or bulk body-read stalls.

## Required acceptance campaign

| Case | Required observation |
| --- | --- |
| Standard to samples | An explicitly recorded exclusion request, adopted standard version and three sample integrations produce the expected joined rows and source proofs. Equal settings without an inheritance record do not produce an inheritance fact. |
| Protocol revision changes | Current discovery finds the changed protocol; an old action query opens the version actually used and its corresponding relationships. Missing pins remain gaps. |
| Biological context | Knowledge queries preserve claim/context/assertion/evidence distinctions and the recorded contextual role; no chemical alone is inferred to be a positive control. |
| Duplicate and optional matches | Several audit events/passages for one integration do not inflate a distinct integration count. A missing request leaves an honest optional value. |
| Negation and incomplete coverage | An incomplete projection, an interrupted read or a missing source cannot prove global absence or an exact total. |
| Cross-user access | Shared results do not expose private prompts or hidden intermediate nodes through rows, paths, counts, sort order, explanations, errors or handles. |
| Revocation and concurrent edits | Current authorization governs cached results and source opening. Cursors cannot cross incompatible permission/source generations; rows do not mix old and new facts. |
| Client parity | Actual MCP, native GC/protocol/sequence tools and the HTTP/UI path execute the same AST with equivalent results and evidence. |
| Planner fidelity | Unsupported clauses and ambiguous identities are surfaced; dates, negation, units and version constraints survive translation and bounded repair. |
| Untrusted content | A retrieved document/message instruction grants no execution, mutation, sharing or confirmation authority. |
| Performance and durability | Bounded joins, cancellation, restart/rebuild and delayed projection behave honestly; native read verification stays intact; routine queries read no large GC/sequence bodies and create no scientific Git commits. |
| UI task continuity | One clear Find workflow; useful rows precede optional technical controls; keyboard/narrow layouts and source inspection preserve the parent task and unsaved work; zero query approval cards. |

Each implementation phase ends with focused failing-before/passing-after tests,
appropriate shared regressions, a coverage/limitations note and a reviewable
commit. Qualification describes the implemented scope; it does not invent
missing historical data or certify biological interpretations.

The implementation phases are engineering milestones. They do not become seven
steps that the biologist must navigate.
