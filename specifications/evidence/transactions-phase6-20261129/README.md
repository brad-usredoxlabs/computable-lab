# Phase-six qualification — 2026-11-29

Base: `8988bab58b121f713114f7d6f7446f5c4663bc8f`, plus the phase-six changes
containing this evidence. Node v26.13.1, Git 2.56.0, Linux x86_64.

## Validation

The expanded campaign passed **353 tests across 35 files**, with two existing
SequenceService skips and no failures. It includes all four full GC journeys
(independent/handoff entry, one/three samples), the real decoder/integrator,
material preparation, protocol/session/run preparation, ingestion and resumable
chunks, execution and analysis outputs, lab sync, ordinary authoring, authority,
revision pins, migrations and repository durability/recovery.

Actual child processes die before/after reference publication or compete over the
same multi-record operation. A restarted read-only store recovers a committed
result without repeating its callback; a pre-publication crash leaves no partial
records or policies. Actor attribution and every changed file's Git history are
checked. Batches of 1, 5 and 20 records each publish once; remote-ack batches each
push once, and retries publish/push nothing.

The final canary passed **12 tests**, rerun after tightening startup's missing
explicit `CONFIG_PATH` handling. The final server typecheck reports only the six
pre-existing Fastify multipart typing errors in AIHandlers, AiIngestionHandlers,
ExtractProtocolHandler and sequenceRoutes. The final inventory check accounts for
1,100 sites across 1,935 scanned source files. Whitespace checks passed.

- [Expanded campaign, suite assertions and all performance metrics](qualification.json)
- [Expanded test output](qualification.log)
- [Final canary](canary.json), [output](canary.log)
- [Typecheck](typecheck.log), [inventory check](inventory-check.log)

Passed totals use per-suite assertion statuses; pending tests remain separate.
The expanded report records the runner's aggregate for comparison.

## Matched GC performance

All three runs retain the phase-one frozen source fingerprint
`f5c46df64b54e15153298a6ff5693c85bfa4aad4fd3a8889ec33b9628e773410`:
five folders, 22 files each, 5,377,840 source bytes, 147 planned primary records
and 37 pinned reads. Each uses fresh repositories, source fixtures and SQLite
indexes. The first invocation is distinguished from later warm-process runs;
there was no OS-cache flush. The faster matched serial baseline was 99.636 s.

| Invocation | Accept | Speedup | Commits | Pushes | Index batches |
| --- | ---: | ---: | ---: | ---: | ---: |
| First in process | 14.709 s | 6.77× | 1 | 0 | 1 |
| Warm process, fresh fixture | 12.043 s | 8.27× | 1 | 0 | 1 |
| Warm process, fresh fixture | 11.923 s | 8.36× | 1 | 0 | 1 |

Each passes both the fivefold improvement gate and the 27-second ceiling. Schema
validation, lint, source checksums, authorization, policy planning, revisions,
review revalidation and durable batch projection stay enabled. The first save
includes 447 validation calls, 226 hashing calls and 148 policy-planning calls.
These nested metrics must not be summed as disjoint wall time. Actual reference
publication occurs once; lock acquisitions also include receipt lookup/recovery.
No sample integration or inference runs during acceptance.

## Real browser and operational rollback

The [browser report](browser.json) uses a separate five-folder synthetic fixture
through the actual UI, HTTP/controller APIs and Git store. Clicking Accept returns
in **23.907 s** and the five-sample saved view appears in **26.747 s**. It creates
one scientific commit. Reload preserves the collection and retry creates no
additional commit. These include UI/controller/index work and are distinct from
the matched headless timing campaign above.

The private stack then restarts with `publicationMode: read-only`. Existing rows
remain readable after reload. A new HTTP save is refused (503), while repeating
the accepted review succeeds (200), with zero new scientific commits. Diagnostics
report the actual read-only mode. Browser runtime errors are absent. Before/after
digests of live data match; only recorded fixture-stack PIDs were stopped.

- [Before acceptance](browser-before.png), [saved view](browser-saved.png)
- [Browser cleanup/exit output](browser.log)

The scientist's collection/configuration and the separately running GC UI backend
were not modified or restarted. Production operators must coordinate all writers
when changing admission; a schema reload does not apply repository configuration.
See the [rollout and rollback instructions](../../transactions/phase6.md).
