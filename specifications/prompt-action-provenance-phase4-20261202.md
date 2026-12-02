# Phase 4: versioned document passages and graph context

Implemented in `cc/conversation-controller`, following Phase 3 (`76550e863`).

The shared backend now indexes admitted request text, run/study/experiment
text fields, protocols, controlled HTML documents and retained PDF extraction.
The source list remains declarative in `config/agent/provenance-retrieval.yaml`.
`config/agent/passage-index.yaml` declares projection metadata, lifecycle
labels, chunk sizes, tokenizer, ranking and extraction limits. Both policies
are validated through Ajv. Disabled legacy conversation archives and repository
Markdown roots remain excluded.

## Exact sources

Each successful manifest records source identity, source content hash, exact
version, adapter and extractor version, lifecycle state and indexing outcome.
Native action pins retain their actual `record-revision` snapshots. Records
without such a snapshot receive a `record-commit` locator containing the real
repository, published commit, path and blob hash. Searching never creates a
revision record or Git commit. A locator cannot read an unpublished Git fork.

Passage hashes cover the readable, redacted field representation. Ranges use
UTF-16 code units. Actual message IDs, PDF page numbers, HTML heading IDs and
protocol step IDs are retained; missing anchors become observed text ranges.
HTML is converted with the existing extractor after removing scripts, and
chunking reuses the existing text chunker. Only declared scalar fields are
visited; nested signal arrays and protocol detail objects are not serialized.

Reopening verifies current source permissions, repository identity, published
history, blob identity, canonical schema, payload hash, field, adapter version,
text hash and range. Historical citations retain their original text after an
edit. Responses distinguish historical text from current discovery and retain
the captured lifecycle state. Missing revisions, replaced content, failed or
empty PDF extraction and exhausted limits are explicit unavailable diagnostics.
A missing original attachment is reported alongside retained extracted text;
the service does not invent original bytes or fetch arbitrary filesystem paths.

## Search and derived storage

`SourceRetrievalService` provides the shared internal search and source-read
boundary. It checks fresh source ACLs before candidate selection, ranking and
pagination, then verifies the authorized snapshot again before returning.
Private sources, relationship owners and revisions cannot enter another
actor's results. An independently shared result grants no request access.

SQLite FTS5 is verified by creating and querying the actual virtual table.
Literal phrase and keyword searches preserve decimal settings, internal ID
punctuation, units and Unicode. Scoring uses permitted rows only, without global
BM25 statistics from private documents. Structured filters select records,
projects and adapters; `relatedTo` supplies explicit graph seeds. Cursor context
binds the query, version, actor, permissions and index generation.

The existing local identity resolver handles record identities and controlled
aliases with remote providers disabled. Text hits seed bounded traversal through
the shared authorized graph engine. Connected source records supply passages;
returned connections carry their actual recorded verb and an exact committed
proof owner. Native action-bound searches use the audit's actual pinned inputs,
outputs and requests and do not substitute today's document body or unrelated
text matches. Text resemblance never establishes scientific causation.

The appliance SQLite cache is derived and rebuildable. Committed write hooks
queue small record IDs; extraction runs afterward in bounded batches. Jobs and
per-source checkpoints survive restart, and an older job cannot acknowledge a
newer edit. Metadata hashes prevent obsolete projections from being served as
current. Blob headers supply sizes before opening source bodies. Numeric GC
artifacts and sequences are outside the passage corpus. Unsupported versions,
lagging indexes and bounded-out sources produce partial results, not claims
that no source exists.

## Validation and remaining rollout

Failing tests were observed before implementing adapters, the service, stored
step anchors, missing-attachment reads and unpublished-history rejection.
Synthetic integration fixtures use real schemas, canonical records, private
ownership policies, record revisions, audit pins, SQLite indexes and disposable
Git repositories. They cover exact reopening after edits, action-bound text,
recorded graph paths, controlled aliases, credential redaction, two-actor access,
revocation, cursor reuse, extraction failure, missing attachments and revisions,
source limits, durable queue recovery and exclusion of numeric signal bodies.

The final targeted regression run passed 263 tests across 26 suites:

```sh
npm run test:run -w server -- src/retrieval src/schema/ProvenanceRetrievalContracts.test.ts src/graph-query src/provenance/ActionProvenance.test.ts src/repo/GitTransactions.test.ts src/repo/RepoAdapter.test.ts src/repo/EmbeddedGitRepoAdapter.test.ts src/security/ReadBudget.test.ts src/index/MetadataRestart.test.ts src/index/ProjectionWatermark.test.ts src/mcp/McpServer.test.ts --maxWorkers=2 --minWorkers=1
```

The reviewed transaction inventory check passed across 1,986 production files.
Canonical record writes, repository writes and Git publication remain at the
same 421 inventoried sites; the added index performs local derived storage only. Server typechecking retains the six existing
Fastify multipart declaration errors in AIHandlers, AiIngestionHandlers,
ExtractProtocolHandler and sequenceRoutes; this phase adds no type errors.
No production latency, startup p95 or Save-overhead measurements are claimed.

Phase 5 still owns MCP/in-process/native tool registration and source-backed
agent presentation. `lab.search`, `lab.read_source` and `lab.action_history`
remain unadvertised. Canonical provenance publication and the outstanding
admission gates remain disabled/pending. This phase adds no approval cards,
scientific confirmations, inference calls, embedding dependency or external
transmission of prompts. Repository Markdown requires a separately qualified
root and access/version provider before it can be enabled.
