# Phase-five transaction evidence — 2026-11-29

[Implementation and boundaries](../../transactions/phase5.md).
Authoring base: `b318e221995ae7d3a5787b1e60079c237e75cb46`.

## Frozen GC save

Both invocations used the existing synthetic five-folder fixture: 22 files per
folder, 5,377,840 source bytes, 147 planned primary records and 37 pinned reads.
No live configuration, collection, NAS data or integration engine was used.
Temporary repositories and files were removed after each run. Setup commits are
excluded. These are independent process runs; “repeat” does not claim an already
running browser or application cache.

| Run | Accept wall time | Publication commits | Pushes |
| --- | ---: | ---: | ---: |
| [First](gc-first.json) | 13.955 s | 1 | 0 |
| [Repeat](gc-repeat.json) | 13.629 s | 1 | 0 |

The matched phase-one fixture took 99.6 and 100.2 seconds with 296 commits and
296 pushes. Phase five remains over seven times faster and below the 27-second
acceptance target. Record/policy/draft acceptance remains one shared transaction;
no GC-specific batch writer was added. The JSON reports include validation,
policy planning, publication, lock wait, indexing and data-refresh measurements.
Browser paint is not measured.

## Validation

[Deduplicated test summary](validation-summary.json): **245 passed, 2 skipped,
24 test files**, across the retained green runs. Counts below overlap; they must
not be added to obtain a total.

| Evidence | Coverage |
| --- | --- |
| [Repository qualification](qualification.log) | Real Git publication, process/crash/retry cases, dirty worktrees, remote durability and shared contract behavior. |
| [Final save regressions](save-final.log) | Prepared and nested rollback, concurrent result recovery, HTTP barriers, 130-item resumable import with source-change refusal, device dispatch intent recovery, runtime graph/provenance promotion, protocol intake, native acceptance and sequences. |
| [Domain checks](domains-final.log), [final workflow checks](final-regression.log) | Analysis engines, completed output publication, extraction, semantic drafting, bootstrap and migrations. |
| [Focused services](final-focused.log) | Candidate supersession, biology seeding and operation helpers. |
| [Store regressions](store-final.log) | 47 checks for record authority, revisions, ordinary HTTP authoring, and execution tasks. The execution fixture now explicitly selects temporary configuration/data. |
| [MCP checks](mcp.log) | Structured refusal preserves validation details while rolling back; prepared calls retain the authenticated context actor. |
| [Inventory tests](inventory-tests.log), [inventory check](inventory-check.log) | Source inventory matches the reviewed writer ledger; new writer symbols cannot inherit a general external-state exception. |

The real Git application tests prove that a small accepted publish changes outputs
and final candidate/bundle/job status once, a failed publish changes none, and a
retry returns the original IDs. Large imports retain committed chunks, reject a
changed approved source, and resume without rewriting previous outputs. Queued task
and execution-run creation publish once; task completion is another unit. An inbound
event and its final inbox mirror publish together. An instrument read publishes its
intent before dispatch, its result/log afterward, and refuses an ambiguous repeat.

[Type checking](typecheck.log) retains six baseline Fastify multipart typing errors:
three `AIHandlers.parts` sites, `AiIngestionHandlers.parts`,
`ExtractProtocolHandler.parts`, and `sequenceRoutes.file`. No new TypeScript errors
were introduced. Some isolated older bootstrap fixtures intentionally contain only
a subset of schemas; their non-fatal missing-schema/seed diagnostics remain visible
in the full logs and do not turn their tests into skipped checks.

During early verification an older execution test resolved the default data
directory rather than its temporary directory. It was stopped before test actions.
The authoritative repository audit found no transaction/test commits from that
invocation. The fixture now writes and selects an explicit temporary config/data
path; it passed on rerun. No live data was reset or restored.

The implementation was prepared in `cc/conversation-controller`. Integration starts
at the same base and has 22 GC UI work-in-progress files; none overlap this change.
The integration hash check is recorded separately after the fast-forward.
Production restart, browser workflows and broad rollout are phase six.
