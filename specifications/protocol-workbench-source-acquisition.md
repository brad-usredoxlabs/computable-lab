# Protocol workbench — source acquisition (slice 1)

The run chat opens a run-scoped protocol workbench through the existing
workspace-action compiler and compose-workstate compile / preview / Accept
boundary. The registry binds an omitted target to the current turn's runId;
that ref still passes record resolution and permission checks. Navigation does not
change the run or create a protocol. The original run remains a visible return
destination. Search and upload are alternative ways to choose one source.

The generic ingestion door declares a `scopedSurface` for a current run. An
agent's target-less request for that door therefore compiles to the run's
workbench. Outside a run the generic door retains its original meaning. This
is a registry/context join, not a prose matching rule.

The workbench persists an actor/run-scoped `protocol-source-workbench` record.
It stores the selected request, acquisition state and durable document reference;
document bytes remain in the existing content-addressed vendor-document store.
Requests for the same selection share an in-flight operation and replay its
saved result. Reload reads status, never starts acquisition. After a server
interruption, an explicit retry first checks for an already stored source.
Uploads retain a content hash, not another copy of the uploaded bytes.

The registry declares the workbench route and its tab projection. Its target
must be an existing, visible run. The source endpoint uses the resolved actor
and the existing authorization service. Changing the selection while an
acquisition is active is refused. Failure retains the request for retry;
blocked vendor downloads offer browser download and upload of that same source.

The source preview displays stored content and provenance. Its continuation
opens the existing extraction review with the original run context. Extraction,
branch selection, native protocol drafting, acceptance and run attachment are
later slices; source acquisition performs none of those operations.
