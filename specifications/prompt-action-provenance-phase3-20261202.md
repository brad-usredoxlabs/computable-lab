# Phase 3: authorized incremental graph retrieval

Implemented in `cc/conversation-controller`, following Phase 2 (`f4de881fe`).

The shared graph boundary now authorizes source records before discovery,
ranking, field expansion, traversal, path search, counts, aggregates, existence
checks or result packaging. It uses the existing ownership, sharing, group and
project policy evaluator. Projected nodes inherit their source record's access;
edges retain their own source record as well as their endpoints. Two readable
endpoints cannot disclose a private relationship between them. Record revisions
inherit access from their current source; an independently shared result does
not grant access to its request.

HTTP graph, JSON-LD and generic record handlers resolve an explicit actor.
External MCP requests get separate server/transport instances and a trusted
request scope. The in-process registry accepts a server-owned execution context;
chat tasks and native inspection owners bind their actor through asynchronous
request scopes. MCP record resources and tools use contextual source facades.
There is no mutable global current user. An unauthenticated stdio transport
requires an explicitly configured restricted principal in
`config/agent/graph-retrieval.yaml`; its default is null. This does not grant that
principal any access beyond existing source policies.

Collections and selections belong to their creating actor. Every reuse checks
current permissions, including AI context packaging. A selection must be a
subset of its readable parent. Generic lists and JSON-LD search apply access
before pagination, ranking and facet counts. Tool hierarchy counts are built
from permitted metadata rather than filtered after counting. Source ACL
snapshots are confined to one read operation. Metadata snapshots carry their
own committed watermark, avoiding cross-process or concurrent-request reuse of
another snapshot's freshness decision.

The canonical graph query and result contracts run through Ajv at the shared
execution boundary. The old Zod tool envelopes remain compatible transport
shapes. Their acceptance is not semantic validation. The YAML retrieval policy
is also validated by Ajv and declares supported relations, source inheritance,
body exclusions and read budgets. Exhausted or stalled reads fail explicitly;
they do not establish absence or trigger another native action.

## Derived indexes

The workspace has a persistent active graph, a resumable staging graph and a
local SQLite metadata cache. Graph backfill uses existing metadata and JSON-LD
refs, processes at most 100 source rows per turn, bounds each source projection
to 1 MiB and yields between batches. Only configured adapters load source
bodies. Completed generations publish atomically; a failed backfill preserves
the previous completed generation. Per-source hashes provide restart
checkpoints. Committed transaction manifests drive atomic graph batches,
including deletions. Equivalent edges can retain independent source owners.

Metadata and graph watermarks advance through an unbroken sequence of actual
committed receipts. Replaying one older manifest against today's head cannot
certify that unrelated changes have been indexed. An interrupted or out-of-order
projection reports incomplete coverage until the gap is resolved. Requests
recheck committed metadata before returning source bodies. Stale metadata
refuses the read rather than applying an outdated parent or source policy.

Operational relationships come from actual request refs, input/output pins,
request correction relations, audit action identities and receipt locators.
Audit milestones retain their actual action ID; receipt nodes retain their
source audit record. These are operational relationships, not new scientific
evidence or confirmation. No relation is inferred from similar text or nearby
timestamps.

Graph startup no longer calls `store.list()`. Ordinary restarts reuse committed
metadata and graph projections without rereading unchanged GC artifacts. The
existing metadata bootstrap still performs one authoritative reconciliation if
its new cache is absent or repository history changed outside the receipt
chain; that migration path is distinct from the bounded graph backfill. It is
not claimed as a zero-I/O cold installation.

JSON-LD startup can seed missing discovery from metadata. New text/ref
projections exclude bulk signal, baseline, sequence and binary content, preserve
numeric settings and sample references, and have explicit visit/text budgets.
Existing JSON-LD text coverage is conservatively reported as partial. Full
versioned passage indexing belongs to Phase 4. Graph responses carry generation,
version, watermark and completeness; authorized metadata can supply a missing
record header during graph backfill. Queries requiring excluded bulk fields
return an explicit adapter/budget error rather than a false empty answer.

## Qualification and remaining admission

Synthetic tests exercise two actors through the HTTP handlers, actual concurrent
external MCP requests, the in-process registry and native actor scopes. They
cover private paths and edge owners, projected nodes, aggregates, existence,
source revisions, selection ownership/subsets, revocation, pagination, failed
backfill recovery, deletion and stalled-read budgets. A fixture retains a
million-point GC signal and makes any source-body read of that artifact fail;
graph startup, restart and queries pass without that read. A separate committed
metadata restart test forbids source file rereads. Numeric settings and sample
refs remain discoverable while bulk-body property accessors deliberately throw.

The shared access implementation is qualified by these tests. The adoption
ledger still distinguishes this coverage from qualification of every legacy
controller and source family. Canonical request publication and the future
`lab.search`, `lab.read_source` and `lab.action_history` capabilities remain
unadvertised/disabled until their remaining admission gates pass. The actor-private
journal from Phase 2 continues operating. No confirmation step, native execution,
scientific save or live service deployment was added.

Verification recorded 349 distinct passing targeted tests across 42 suites,
including the existing native save/provenance regressions, record access and
ownership tests, MCP integration, canonical admission contracts and the new
retrieval tests. The transaction inventory check passes: 1,980 source files,
372 filesystem reads, 334 filesystem writes, 23 Git process sites, 18 Git
publication sites, 367 record writes and 36 repository writes. These are
inventory counts, not new operations performed by retrieval. Backend typecheck
retains the six pre-existing Fastify multipart typing errors (`parts`/`file`);
no additional type errors were introduced.
