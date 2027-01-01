# Composable graph queries — Phase 3 qualified sources

Implemented against the [accepted plan](composable-graph-query-implementation-plan-20261203.md)
and the [Phase 2 executor](composable-graph-query-execution-phase2-20261203.md).

## Delivered behavior

The shared graph service now installs a version-aware source reader for internal
version-2 execution. Queries can bind current committed records, explicit native
revision pins, exact committed sources, and inputs/outputs recorded for an action.
Per-node exact and as-used selectors compose with an otherwise current query.
An older protocol's fields and cited text remain available after a current edit;
current access permissions still govern whether that version can be read.

This phase adds no confirmation card, scientific Save, instrument execution or
deployment. HTTP, MCP, native-tool and UI advertisement stays off. Phase 4 owns
transport registration and qualification; existing version-1 tools retain their
behavior.

| Owner | Responsibility |
| --- | --- |
| `QualifiedProjection` | Apply the installed, Ajv-validated source mapping policy to bounded scalar fields and recorded references. |
| `VersionedSourceStore` | Open actual committed sources, native revisions and authorized retained snapshots; verify content and create source-owned proofs. |
| `VersionedGraphSources` | Assemble a consistent authorized binding view, correlate entries and qualifiers, compose passage seeds, and recheck the source generation. |
| `SourceVersions` | Reuse repository/blob/ancestry verification and actual native revision snapshots; reject a non-revision record in a revision slot before reading its body. |
| `GraphEdgeIndex` | Keep disposable, immutable source projections, keyed by source content and the policy/catalog/schema fingerprint. |
| `SourceRetrievalService.lexicalSeeds` | Search only admitted text in the versions present in the graph and reopen the actual citations. |

The source policy is
[`config/agent/composable-graph-sources.yaml`](../config/agent/composable-graph-sources.yaml),
validated by
[`schema/query/composable-graph-sources.schema.yaml`](../schema/query/composable-graph-sources.schema.yaml).
Domain paths, native event phases, target kinds, contextual qualifiers and
unavailable relations live there. The executor has no GC or biological
schema-name branches.

## Exact evidence and relationship meaning

Native audit pins establish `used_input`, `produced` and `request_context` only
for the declared native phases. Protocol use additionally requires a protocol
typed input pin, either in the audit inputs or an analysis run's frozen inputs.
Successful operations and recorded output references do not become scientific
approvals. A generic document reference establishes only `refers_to`.

Saved GC collections project distinct sample entries owned by the collection
version and concrete array path. Each entry's measurement and selected
integration stay paired. The policy supports both saved collection references
and the current source-value `bindings` shape. Standards retain their pinned
reviewed integration; collections and reports retain their pinned comparison
standard. A comparison reference does not establish settings inheritance.

Knowledge projections preserve the canonical claim/assertion/context/evidence
distinctions. A contextual role and its context qualifier must come from the
same recorded `roles` item. A chemical's presence alone cannot establish a
positive-control role. Evidence support remains recorded support, with the
actual target and source context retained.

Every connection carries the owning source version, concrete field path and
proof hash. Paths quote keys containing path syntax. Generic references reuse
the bounded JSON-LD extractor and retain the original referring field. Numeric
artifact kinds are excluded before their bodies are opened.

Native pins missing an optional hash can acquire it only by reopening the
actual stored revision and verifying its snapshot. The reader never captures a
new revision while querying. When a current and pinned locator represent the
same record/schema and the complete payload hashes match, a current query can
join that verified equivalent version. Its edge proof still retains the native
pin's actual source field. Equal parameter values never establish inheritance.

## Private and recovered sources

Private sources use explicit descriptors containing the owner, journal group,
entry identity and integrity hash. The admitted groups are requests, actions,
retained sources and historical projections. Group-specific entry prefixes are
validated by the query schema. No caller-supplied path or broad journal scan is
admitted. Discovery uses explicit action/record bindings through the existing
authorized readers.

The initiating request is the first request recorded by the action, matching
`WorkingHistory.initiatingRequestId`. It is not inferred from text or timestamps.
A native compiler may retain a source snapshot before publishing its planned
revision. That snapshot stays an actor-private journal source and still requires
current access to its source record. An exact canonical pin cannot silently
fall back to this private descriptor.

Recovered history is exposed as `historical-observation`, with
`recovered-observation` evidence and the original source citations. The existing
historical reader, admission switches and current record permissions apply to
both discovery and exact reopening. Recovery never invents native input use,
execution, authorship or a scientific signoff. Private journal payloads are not
persisted in the shared projection cache.

## Text, consistency and bounds

Lexical seeds reuse the existing passage corpus, tokenizer, ranking, extraction
and exact citation opening. They search the candidate versions actually bound
in the graph, including a per-node as-used selector after an edit. Related graph
passages cannot substitute for a lexical hit. Several passages merge as
witnesses on one versioned entity instead of multiplying its binding count.
This operator does not admit arbitrary Markdown roots, unextracted documents or
private journal text into the canonical passage corpus. Bound private wording
and historical citations remain available through their existing readers.

The reader checks current authorization before expansion and joins. Exact
committed sources verify repository identity, published ancestry and blob hash,
including warm-cache reads. Native revisions verify the actual revision schema,
source record/schema, content hash and domain snapshot. Private sources verify
the owner and actual retained integrity hash.

Before returning a result, the reader checks the repository generation, current
authorized identity set, actor, reader admission and private source hashes again.
A concurrent edit or access change rejects the query instead of mixing source
generations. Cursors continue to bind this source-set/policy fingerprint through
the Phase 2 executor.

Candidate discovery uses requested kinds, identity/exact anchors and the
existing collection/selection scopes. Container scopes use authorized metadata
membership. Scope limits also apply to connected targets; unavailable links are
gaps. Configured source-read, projection-size, path-expansion, binding, byte,
time and cancellation budgets remain in force.

Derived source-cache entries are individually atomic and content-addressed.
Policy, schema and catalog changes select a new generation. Current-head index
rebuilds preserve reusable immutable entries; interrupted work resumes lazily
without a canonical backfill or publication.

## Explicit limits

`inherits_settings` remains a gap: there is no uniformly qualified native
inheritance record. Direct run-to-protocol use also remains unqualified; the
reader requires actual native/frozen protocol input pins. Identity-only links
from an exact source without a pinned or committed target do not invent a
historical target version. Missing or revoked evidence cannot establish absence
or an exact count. No old decision or signed record is rewritten to fill a gap.

The later release queries still need transport/UI qualification and records
containing their required relationships. Internal reader installation is not a
claim that every symbolic release example can be answered from existing data.

## Validation

`VersionedSources.test.ts` uses disposable real Git repositories, native revision
capture, actual queue-metadata transaction receipts, native GC collection saves,
private journals and the existing historical recovery reader. Scientific tables
and historical messages are synthetic fixtures; no instrument engine or live
laboratory data is used.

Coverage includes protocol edits, explicit/as-used/action-bound versions,
reopened citations, repeated passages, GC same-entry joins, contextual role
correlation, actual sharing revocation, private owner/integrity failures, disabled
readers, retained unpublished sources, warm-cache locator forgery and concurrent
generation changes. Read tests observe unchanged Git snapshots and exclude
numeric signal-body reads.

Shared regressions cover the version-1 graph service, passage retrieval, native
source tools, source startup/release qualification, historical recovery, schemas
and provenance adoption. Run from `server/`:

```sh
node ../node_modules/vitest/vitest.mjs run --config vitest.config.ts \
  src/graph-query src/retrieval src/jsonld/JsonLdProjector.test.ts \
  src/schema/portableSchema.test.ts src/schema/ProvenanceRetrievalContracts.test.ts \
  src/provenance/HistoricalRecovery.test.ts --maxWorkers=2 --minWorkers=1
```

The transaction inventory adds one installed-policy filesystem read and three
production source-reader modules. All 421 canonical writer sites retain their
classification. The provenance adoption fingerprint matches the inventory's
actual file bytes. No dependency change is required.

Verified results: **228 tests across 29 suites pass**, including 21 qualified
source tests. Transaction inventory `--check` and `git diff --check` pass.
Server TypeScript checking reports only the same six pre-existing Fastify
multipart errors in `AIHandlers`, `AiIngestionHandlers`, `ExtractProtocolHandler`
and `sequenceRoutes`; this phase adds none.
