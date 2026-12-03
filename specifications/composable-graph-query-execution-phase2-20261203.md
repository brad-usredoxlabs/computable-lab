# Composable graph queries — Phase 2 execution

Implemented against the [accepted plan](composable-graph-query-implementation-plan-20261203.md)
and [Phase 1 contracts](composable-graph-query-contracts-phase1-20261203.md).

## Delivered behavior

`GraphQueryEngine.executeComposable` now executes the version-2 language through
an explicitly installed, authorized `BindingView`. The existing nine primitives
retain their API and results. Their shared engine also checks the canonical
query shape before dispatch, including engines constructed without an
application authorization callback.

The YAML catalog admits **internal engine execution** and keeps every HTTP,
MCP, native-tool and UI transport unadvertised. The production service has no
version-2 reader installed yet and returns `version-not-admitted` if this new
method is called. There is no new query approval, laboratory Save, engine run
or deployment in this phase.

| Owner | Responsibility |
| --- | --- |
| `ComposableCatalog` | Load and validate the installed vocabulary, semantics, admission and budgets through the existing Ajv registry. Query input cannot replace them. |
| `ComposablePlan`, re-exported by `GraphValidation` | Typed logical plan, parameters, lexical variables, kind/field/relation validation, connected patterns, correlation, qualifiers, grouping and unit checks. |
| `ComposableEngine` | Deterministic binding execution, typed projection, optional matches, predicates, paths, grouping, distinct, ordering, coverage and pagination. |
| `ComposableView` | Trusted source-reader interface and adapter over the existing SQLite adjacency and `authorizedGraphView`. Source materialization is lazy and cached per operation. |
| `ComposableBudget` | Input/work/candidate/binding/field/source-read/byte/evidence/time bounds and cancellation. |

An identity selector uses the indexed identity directly. Otherwise, planning
chooses a selective kind/selector anchor and follows outgoing or incoming
adjacency to join already-bound endpoints. Ready scalar filters apply before
further expansion. A disconnected product is rejected instead of executing
several unrestricted whole-graph searches. Joins compare the bound identity,
source version and projected source path; projected entries keep their own
identity rather than joining unrelated array items.

Required and optional branches preserve their lexical variables and local
filters. Nested existence branches do not leak local variables. Conditions use
three-valued logic; an unavailable value cannot become a positive null assertion.
Dates compare instants, including equivalent timezone offsets. Date intervals
retain explicit inclusive/exclusive operators. Identity references can compare
to an identity parameter; exact sources use explicit selectors. Unsupported
source/list comparisons fail during planning, rather than reaching a different
runtime interpretation.

Paths have declared bounded length, explicit zero-hop identity and simple-path
cycle handling. Qualifier comparisons retain their paired edge witness. The
executor interprets catalog meanings; it contains no GC, protocol or biological
schema-name branches and does not infer scientific relationships.

## Rows, aggregates and evidence

Bindings remain bags until explicit distinct projection. Distinct identities
ignore source versions, while version expressions preserve them. Distinct rows
retain their combined evidence and choose a deterministic representative.
Grouping and aggregates run before display pagination. Ordering compares typed
numbers/dates and follows explicit null placement with stable row-key ties.

Implemented aggregates are `countRows`, `countDistinct`, `sum`, `mean`, `median`,
`min`, `max` and sample `stddev`. `countDistinct` skips null. Numeric aggregation
requires declared compatible units, with no implicit conversion. An unfiltered
missing numeric population yields an unavailable aggregate; empty numerical
populations and single-value sample deviation remain null.

The result schema now permits an empty `proofIds` list for an aggregate with
zero observed input bindings. No row witness exists in that case. A verified
complete authorized snapshot can establish count zero; incomplete inputs return
an unavailable aggregate. This closes a Phase 1 contract gap without creating a
fictional source record. Ordinary matched rows still acquire their source
proofs through the trusted reader.

Every bound fact retains its supplied exact source and source-owned path. The
indexed adapter filters endpoints and edge owners before calling a source
reader. A reader belonging to a different active actor is refused. Query input
cannot supply a reader or authorization override. Reader generation checks run
before matching and before the result is returned.

A positive existence witness can survive partial coverage. Negative existence
requires complete authorized coverage. Incomplete counts are lower bounds only
when positive binding rows justify them; uncertain grouped/distinct populations
have unknown totals. Incomplete aggregates are null, never an exact number.
Unavailable optional data remains explicitly unavailable.

## Bounded execution and continuation

Budgets are declared in the catalog and validated by its schema. They cover
query bytes, pattern/boolean/path bounds, candidates, intermediate bindings,
field accesses, source reads, execution steps/time, rows, result bytes and
complete proof counts. Oversized results/evidence fail with a structured
narrow-scope recovery; evidence is not silently truncated. Long synchronous
expansion yields to cancellation. A pending asynchronous reader races the same
deadline/cancellation; work checks its budget again before matching continues.

Continuations use a per-engine HMAC and bind the query/parameters, actor,
permissions, repository snapshot, graph generation and source-set hash. Reusing
a cursor after changing any of those inputs or tampering with its contents
fails with a refresh recovery. A restart invalidates old cursors. No cursor
opens a broader actor scope or substitutes current data for an exact version.

## Source qualification boundary

Phase 2 supplies mechanics and the reader interface. It does not qualify all
production projections simply because a generic reference exists. Phase 3
still owns current/explicit/action-bound graph views, GC same-entry projection,
contextual roles, source reopening, native inheritance/initiating-request facts,
private journal/history adapters and version-aware text-seed composition.

Text seeds are explicitly unavailable until that reader is installed. Missing
passages are unavailable rather than a fabricated empty search. An unsupported
exact version is a gap; the indexed adapter never satisfies it with current
contents. Unrecorded inheritance remains a missing fact. The five release
queries pass semantic compilation; their symbolic expected tables remain
acceptance oracles pending the qualified adapters, not claimed execution results.

## Validation

The new suite was observed failing before implementation. It now exercises
actual disposable canonical analysis records, current authorization, SQLite
adjacency and real committed source identities through `SourceVersions`.
Recorded fixture edges come from actual source fields. No numeric engine is
executed and no live laboratory record is used.

Checks cover indexed/reverse joins, local optional filters, null populations,
bag/distinct evidence, every aggregate, empty inputs, date instants, cycles,
absence/partial coverage, exact-source mismatch, private intermediates, actor
mismatch, signed cursors, cancellation and configured resource budgets. Query
checks compare the Git snapshot before/after and observe zero publication.

Shared regressions include graph schemas/execution/services, projection and
index ownership, current authorization/collections, native/MCP source tools,
portable schemas and provenance contracts.

Verified results:

- **167 tests across 20 suites pass**, including 22 new semantic/execution tests.
  The provenance inventory suite was rerun successfully after refreshing its
  changed file fingerprint.
- Transaction inventory `--check` passes: 2,006 files scanned, one additional
  filesystem read, and all 421 canonical writer sites unchanged. The fingerprint
  in the provenance adoption record matches the actual inventory file bytes.
- Server TypeScript checking reports only the same six pre-existing Fastify
  multipart errors in `AIHandlers`, `AiIngestionHandlers`,
  `ExtractProtocolHandler` and `sequenceRoutes`; this phase introduces none.
- `git diff --check` passes. No dependency or production transport change.

Reproduction from `server/` uses the installed Vitest runner with the
`src/graph-query` directory plus `src/schema/portableSchema.test.ts`,
`src/schema/ProvenanceRetrievalContracts.test.ts`,
`src/retrieval/SourceAgentTools.test.ts` and `src/security/ReadBudget.test.ts`.
Use two workers to keep the disposable native Git fixtures bounded.

The transaction inventory adds one installed-catalog filesystem read and five
implementation modules; canonical writer classifications and admission remain
unchanged. No additional approval or user-facing journey step is introduced.
