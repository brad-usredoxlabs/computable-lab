# Composable graph queries — Phase 1 contracts

Implemented in `cc/conversation-controller` against the
[accepted implementation plan](composable-graph-query-implementation-plan-20261203.md).
This phase defines and validates the grammar, meanings, catalog, client contract
and acceptance fixtures. Version-2 execution and tool/UI admission remain off.
The existing nine query primitives and their result envelopes remain unchanged.

## Artifacts and boundary

| Artifact | Purpose |
| --- | --- |
| `schema/query/composable-graph-query.schema.yaml` | Strict version-2 parameterized match grammar. |
| `schema/query/composable-graph-result.schema.yaml` | Typed joined rows, evidence, coverage, immutable source snapshot and repairable errors. |
| `schema/query/composable-graph-catalog.schema.yaml` | Validates vocabulary, semantic obligations, defaults, limits and the contract-only admission state. |
| `config/agent/composable-graph-query.yaml` | Catalog of actual record/field owners and schema pointers, source/evidence rules, correlation requirements and Find interaction policy. |
| `server/src/graph-query/composableTypes.ts` | Browser-safe type mirrors; no parser, interpreter or execution dispatch. Reuses existing source/version/citation and scope types. |
| `test-prompts/composable-graph-query-contracts.yaml` | Five release questions and expected tables, valid/invalid syntax, future semantic-error oracles, legacy examples and diagnostic examples. |
| `server/src/graph-query/ComposableContracts.test.ts` | Real Ajv registry/portable-schema, catalog audit, compatibility and actual disposable Git source-version checks. |

These are helper schemas and projection vocabulary, not new scientific record
kinds. They do not require a new canonical record/lint/UI triplet. In particular,
`action` and `gc-sample-entry` are projected identities owned by their actual
source record/version, never fabricated canonical records.

The v2 query schema has its own `$id`. It is deliberately not added to the v1
runtime discriminator: `GraphQueryEngine` has no `match` execution branch yet.
Accepting a valid v2 shape is not proof it can execute. Tests ensure the existing
runtime query contract still rejects v2 and accepts all nine legacy operations.
The data catalog requires `stage: contract-only`, `execute: false` and
`advertise: false`; each planned HTTP/MCP/native/UI entry remains unadvertised.

## Query language

The envelope is `queryVersion: 2`, `op: match`, a required connected `match`
pattern and a required `return` list. Parameters, scope, snapshot, text seeds,
optional branches, conditions, grouping, distinct, ordering, page and explanation
are optional. Their defaults are declared in the catalog, not inferred by a model.

Each pattern declares named nodes with catalog kinds and directed, named
relationships between variables. Reused variables join the same binding.
An optional edge alias can retain its witness. Edge qualifiers bind the paired
context/other discriminator when a source array represents a compound fact.
An explicit bounded simple path has `min`, `max` and `mode: simple`; zero-hop
identity is possible only with an explicit minimum of zero. Cycles may not
repeat a node within a simple path. Path bounds must also pass semantic checks.

Typed parameters are text, number, boolean, datetime, identity, exact source,
quantity or a flat scalar list. Values reference a named field, parameter,
literal, scalar list, identity/version reference or the node's cited passages.
No arbitrary SQL, JavaScript, filesystem operation or custom function is part of
the grammar. Strings containing such words remain literal data.

Conditions provide `eq`, `ne`, `gt`, `gte`, `lt`, `lte`, `contains`, `in`, `notIn`,
`and`, `or`, `not`, `isNull`, `isNotNull` and correlated `exists`/`notExists`.
Optional-branch filters are local to that branch; an unmatched optional request
does not erase an otherwise matched sample. Comparison with null yields unknown;
only explicit null tests establish nullness. Unknown/false filters do not match.
Existence evaluation may correlate to outer variables; isolated products are
not allowed merely because they are syntactically well formed.

Return columns have stable aliases and expressions. Aggregate expressions are
`countRows`, `countDistinct`, `sum`, `mean`, `median`, `min`, `max` and `stddev`.
Bindings have bag semantics until an explicit distinct operation. The processing
order is required matches, optional branches and their conditions, global
conditions, grouping/aggregates, returned projection/distinct, ordering and
display pagination. Grouping requires every nonaggregate selected value to be
grouped; aggregates cannot smuggle an ungrouped value into a row.

`countRows` counts matching bindings; `countDistinct` ignores null and compares
the explicitly requested identity or version. The result's coverage count counts
output rows after grouping/distinct and before pagination. It is separate from
the number of evaluated input bindings and the value of an aggregate cell.
Null grouping has one explicit null group, rather than an empty-string alias.
Empty numeric aggregates return null. Missing numeric values require an explicit
filter defining the population or an unavailable/null aggregate. `stddev` means
sample standard deviation with denominator N−1 and is null below two values.
Unit-bearing values require declared compatible units; conversions must be
explicitly qualified, not guessed from names or bare numbers.

Version-2 scope names a container/selection using the existing controlled scope
types. Date intervals use an explicit named datetime field and `gte`/`lt`
conditions, with inclusive lower and exclusive upper bounds. Ambiguous global
`scope.from`/`scope.to` are rejected in v2. A run's start time, integration start,
request capture time and standard publication time cannot replace each other.

## Exact versions and evidence

Snapshots support current discovery, action-bound inputs and explicit actual
source versions. A canonical exact source reuses the existing `SourcePin` or
committed-record locator schema. The source includes a real revision/hash or
repository/commit/path/blob identity. The grammar does not create these values.
A node selector can target an identity, an exact source or an as-used action
reference. Arbitrary historical wall-clock snapshots are not admitted.

Actor-private prompt/action journals have a separate `private-journal` source
descriptor: actual owner, request/action group, native entry ID and exact
integrity hash. It admits neither an arbitrary filesystem path nor a fabricated
canonical revision. The descriptor grants no access: Phase 3 must resolve it
through the current actor's existing authorized journal reader and check the
actual owner and content hash. A changed mutable action entry cannot satisfy an
older hash by substituting its current contents. Recovered historical captures
continue using their existing historical locators. Query snapshots also include
`sourceSetHash` so mixed canonical/private source generations are explicit.

Identity equality compares the recorded object identity. Version equality
requires the actual immutable source identity; a missing pin cannot be satisfied
by loading today's head. A projected node additionally retains its source-owned
path/identity. Text seeds use the same source/version context as graph matches;
several passage witnesses for one binding do not establish several entities.

Binding results identify columns, typed cells, rows with stable keys, source
proofs and optional interpretation/cursor. Cell variants distinguish text,
number, boolean, datetime, quantity, exact reference, citations and honest null
states. A number cell cannot contain null; a missing request cannot be emitted
as a made-up author, timestamp, source or zero.

Proofs retain an actual source version and field path. Their meanings distinguish
recorded reference, used input, produced output, scientific decision, signature,
explicit inheritance, recorded support, recovered observation and text relevance.
Historical text locators reuse the Phase 7 actor-private capture contract.
Recovered observations and references remain observations/references even when
their wording resembles an initiating instruction or an execution receipt.

Coverage is `complete`, `partial` or `unavailable` within the authorized scope.
Complete results require an exact count and a real query/read snapshot. Partial
results require a gap and an unknown or lower-bound count. Unavailable results
contain no rows/proofs, fake snapshot or continuation cursor and have unknown
count. Negative existence and exact aggregates need qualified scope coverage.
A positive witness needs the entire matching permitted path. No public count,
error, null reason or path may distinguish a hidden record from a missing one.

Structural schema validation is only the first step. The catalog explicitly
requires future semantic enforcement for bound variables/parameters, catalog
membership, field/operator types, connected patterns, branch correlation, path
and boolean budgets, grouping/units, result column/cell compatibility, proof
integrity, count coverage, version equality, private-source owner/hash checks
and array-item correlation. The
semantic-invalid fixtures are well-formed syntax with expected future errors;
Phase 1 does not pretend to have executed that validator or query engine.

## Projection audit for the five release questions

| Question | Actual sources and joins | Remaining qualification |
| --- | --- | --- |
| Standard → three samples | Standard `sources.integration`; collection `samples[].id`, `measurementRef`, `integrationRef`; report `annotatedStandardRef`/`collectionRef`; native audit input/output pins. Each sample entry is a source-owned projected node. | Generic links/comparison do not prove copied settings. `inherits_settings` is explicitly `native-capture-required`, based on audited working-session configuration and job identity, with overrides still needing native provenance. Until qualified it yields a gap, not inferred inheritance. |
| Protocol version used | Actual protocol-typed native `data.inputs[]` pins and action output pins; source revision read through the existing version owner. | A generic protocol reference does not prove use. `used_protocol` requires native capture/proof qualification; old missing pins remain unavailable. |
| Text passages → connected runs | Existing protocol text adapter, exact source locators and actual native graph connections. | The new match/seed composition and version-aware graph view are later phases. Repository Markdown and missing PDF extraction retain their existing admission/gaps. |
| Context/role/assertion/evidence/measurement | Assertion `claim_ref`, `context_refs`, paired `roles[].role_ref` and `roles[].context_ref`; evidence `supports[]` and `sources[].ref`; measurement `measurementContextRef` when present. | A role edge requires a context qualifier binding the same role-array item. Only actual evidence source references connect measurements; absent links do not establish a read or biological support. |
| Distinct successful integrations by experiment | Same collection entry joins integration and measurement; measurement `sourceRunRef` joins the recorded source run; run `experimentId` supplies its explicit experiment. | No direct integration→experiment edge is assumed. Unlinked experimental context remains unknown. Deduplicate integration identities/versions deliberately; aggregate before pagination. |

The catalog records existing source owners/schema pointers and marks each
relationship as existing, adapter-required, versioned-proof-required or
native-capture-required. `request_context` is deliberately separate from
`initiated_by`, which uses the explicit private working-history initiating
request field. Matching times, equal settings, broad generic references and
shared conversation context are never alternate proof rules.

## UI and MCP contract

Both clients use the same v2 schema and future shared executor. The catalog names
the intended transport entry points: the existing graph HTTP route, `lab.query`
and its function-compatible native name, plus Find. Names are declarations,
not a claim those tools are currently installed. Tests package the actual
installed schemas through `portableSchema`, preserving references/recursion
without introducing another structural validator.

The governing UI purpose is “Find relevant lab information and understand why it
matches.” Its one primary action is **Find**. The workflow is ask → view results
→ inspect/refine. Graph/explanation/structured query are optional controls.
Rows have selection and contextual menus, with a table menu for broad actions.
Source opening preserves question, scope, selection, scrolling and parent
unsaved work. Clarification concerns genuine meaning or identity; interpreting
or rendering a query never creates an approval requirement. Scientific Save
remains with its existing native owner.

Resource policy declares 64 KiB query bodies, bounded patterns/optional branches,
boolean depth, paths, intermediate bindings, result bytes/rows, record reads and
execution time. Defaults specify current discovery, bag results, page size 50
and a one-edge path. Enforcement belongs to the deterministic shared boundary
in the next phases; a caller cannot raise those budgets through query fields.

## Validation and next step

Tests were observed failing before these artifacts existed, then passing against
the real schema registry. They validate every catalog schema pointer/owner,
the five expected-table oracles, valid/invalid syntax and diagnostics, the
disabled admission/approval rules, all nine legacy operations and v1 results,
and portable schema equivalence. Source-version/result fixtures use actual
disposable Git records, native revisions, authorized read views, real graph
generations and actual integrity-checked private journal captures. Expected
tables remain synthetic acceptance oracles; no new match
query is represented as already executed or scientifically certified.

Verified results:

- **97 tests passed across 8 suites:** composable contracts, existing graph
  schemas/execution/validation/authorized retrieval, portable schemas, provenance
  contracts and actual source-agent tools.
- Transaction inventory `--check` passed. The new pure type module increases
  files scanned from 2,000 to 2,001; every existing writer classification is
  unchanged. The inventory fingerprint in the provenance adoption record was
  refreshed without changing admission.
- Server TypeScript checking reports the same six existing multipart typing
  errors in `AIHandlers`, `AiIngestionHandlers`, `ExtractProtocolHandler` and
  `sequenceRoutes`; there are no new errors in this phase's files.
- `git diff --check` passed. No existing UI, query transport or execution
  dispatch was changed, and no laboratory records were modified.

Phase 2 implements deterministic binding execution and semantic enforcement.
Phase 3 qualifies exact-version evidence/projections. Phases 4–6 expose shared
tools, natural-language planning and the real UI; Phase 7 qualifies rollout.
There is no new deployment or laboratory analysis run in this contract phase.
