# Composable graph queries — Phase 4 transports

Implemented against the [accepted plan](composable-graph-query-implementation-plan-20261203.md)
and [qualified source reader](composable-graph-query-sources-phase3-20261203.md).

## Delivered behavior

One `QueryGateway` now serves structured version-2 graph queries through the
existing application service. It installs no writer and requires an authenticated
server-owned actor, the qualified catalog, an enabled source reader and private
capture. Reads execute immediately without an Accept card or scientific signoff.

| Surface | Contract |
| --- | --- |
| HTTP | `POST /api/search/graph` accepts the version-2 query object. Existing unversioned version-1 requests/results retain their route and behavior. |
| Discovery | `GET /api/search/graph/capabilities` returns versions, installed grammar references, vocabulary, relationship meanings/availability, operators, defaults and budgets. It accepts no actor/policy query parameters. |
| MCP | `lab.query` and `lab.query_capabilities` register beside the existing search/source/history tools, with read-only annotations. |
| In process | `lab_query` and `lab_query_capabilities` use the same handlers and canonical schemas through `ToolRegistry`/`ToolBridge`. |
| Native discussions | GC review/analysis, protocol workbench/handoff and sequence discussions declare and offer the same capabilities through existing read-tool composition and component/version admission. |
| Browser client | `graphQuery` and `graphQueryCapabilities` use the common authenticated request helper and shared browser-safe wire types. Existing graph client methods now use that helper too. |

The installed catalog advertises HTTP, MCP and native execution. The Find
experience remains unadvertised pending Phase 6. Natural-language query planning
remains Phase 5 work; this phase supplies deterministic structured execution.

## Validation, evidence and errors

Ajv remains the structural authority. Model/client arguments cannot install an
actor, policy, reader or tool. HTTP resolves its actor through the existing
identity service; MCP uses its trusted transport context; native tools use their
bound actor and current-task verifier. Existing reader disable switches and
component version restrictions apply at discovery and execution.

MCP advertises the complete portable JSON Schema, including conditional and
recursive exact-source contracts. The SDK object adapter preserves submitted
fields for Ajv instead of stripping unknown fields or introducing a second
validation authority. Its advertised schema explicitly retains the canonical
2020-12 dialect. Tests validate actual `tools/list` output and invoke tools over
the SDK transport, rather than assuming registry metadata matches the wire.

Version-2 responses preserve structured diagnostics and recovery instructions
for unsupported versions, invalid clauses, unbound parameters, source/index
availability, budgets and cancellation. HTTP uses appropriate error statuses;
MCP retains the JSON diagnostic and marks the tool result as an error. Browser
`ApiError` retains the diagnostic code and full repair details. HTTP responses
are `no-store`. Version-1 response envelopes remain unchanged.

An explicit explanation is derived from the validated query: kinds, aliases,
relationships, qualifiers, parameters, versions, seeds, filters, optional
branches, projection, grouping, distinct and ordering. No submitted or
model-written interpretation can override what executed. Coverage, evidence,
authorization and pagination continue to follow the Phase 2/3 contracts.

The gateway rechecks current source generation, permissions and admission after
private capture, before returning a successful result. A changed generation or
failed capture withholds the result. Empty authorized passage-seed domains
produce an empty binding domain without submitting an invalid empty source
scope to the passage reader.

## Private query history

The existing actor-private journal retains the redacted submitted query,
deterministic interpretation, exact consulted source proofs, outcome, result
hash and observation time. Consulted sources include records read and filtered
out, so an empty result does not erase its evaluated source set. Captures are
bounded by the installed query-history limits and contain no copied result
table or model reasoning.

A successful transport response's `queryId` is its actual private read-action
identity. The existing working-history reader can reopen it with
`target: {kind: action, id: queryId}`. A native conversation's parent action also
retains the query capture, and returned passage citations flow into its existing
retrieval context and subsequent source citations. Working history reauthorizes
the capture's proofs before returning it; denied captures are omitted with a
coverage gap rather than returning old counts or source identities.

`journal.privateOperations` declares `graph-query/query` as private. These read
actions do not enter the canonical publication queue. Flush also refuses to
publish their stale pending markers, even if canonical provenance capture is
enabled for other operations. Query capture is not a scientific confirmation,
does not capture a new canonical revision, and performs no Git publication.
An existing parent conversation keeps its own capture/publication policy.

## Verification

The transport test uses actual disposable Git records, current authorization,
the HTTP handler, MCP SDK client/server transports, registry/bridge and native
read-tool composition. It compares permitted rows, coverage, proofs and
interpretations across those transports. Its fixtures are synthetic and do not
run a laboratory engine.

Checks cover advertised schema fidelity, capability parity, authority-field
rejection, private query history, citation propagation, empty results with
consulted evidence, publication suppression, capture failure, access changes
during capture, revocation, collection isolation and reader/component admission.
The actual GC, protocol and sequence discussion tests invoke both new tools.
Application startup tests exercise the installed HTTP routes with the actual
identity service. Browser tests check identity/session forwarding on every
existing graph endpoint and preservation of structured errors.

Shared graph, retrieval, provenance, schema and history regressions remain part
of the gate. The write inventory and provenance adoption fingerprint are updated;
canonical writer ownership remains unchanged. No dependency or deployment
change is part of this phase.

Verified results:

- **265 backend tests across 35 suites pass**, combining the broad run with a
  successful focused rerun after updating an older HTTP reply mock for the new
  `no-store` header. All six new transport/security tests pass.
- **26 tests across five browser/API suites pass**: identity/error handling,
  source/history UI and the graph plate view. The broader, unchanged Find-panel
  suites still have seven failures from a missing `getProtocolContext` mock and
  older navigation expectations; no Find component is changed in this phase.
- Inventory `--check` passes: 2,011 files scanned, unchanged I/O counts and all
  421 canonical writer sites unchanged. The adoption hash matches file bytes.
- Server type checking reports the same six multipart errors. Browser checking
  reports ten errors in unchanged form/widget test files; none refer to the
  changed API code or shared graph contracts. No server implementation is pulled
  into the browser type dependency graph.
- `git diff --check` passes. Read qualification observes zero numeric signal-body
  reads, canonical creates/updates or changed commits.
