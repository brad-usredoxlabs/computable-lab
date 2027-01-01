# Transaction phase-four evidence — 2026-11-29

The [implementation](../../transactions/phase4.md) groups shared native acceptance
and ordinary record authoring into the phase-three unit of work. Source baseline:
`4cf470d51d66f3b85c4eb03fc0d1db7e98fb0c73` (phase three). This evidence uses isolated
repositories and synthetic acquisition folders; no live collection was changed.

## Frozen five-sample acceptance

| Run | Planned domain records | Accept commits | Pushes | Index batches | Accept | Data refresh |
| --- | ---: | ---: | ---: | ---: | ---: | ---: |
| [1](gc-1.json) | 147 | 1 | 0 | 1 | 13,802.863 ms | 1,107.902 ms |
| [2](gc-2.json) | 147 | 1 | 0 | 1 | 12,725.652 ms | 1,116.115 ms |

Both reports have fixture fingerprint
`f5c46df64b54e15153298a6ff5693c85bfa4aad4fd3a8889ec33b9628e773410`, matching the
[phase-two reports](../transactions-phase2-20261129/README.md). Source inputs are
110 files / 5,377,840 bytes. The 147 domain records comprise 115 data references,
five packages, five methods, five measurements, 16 revisions and one collection.
Ownership policies and accepted draft status share that one publication.

The earlier phase-one fixture took 99.6–100.2 s with 296 commits and 296 pushes;
the original reported scientist save took 136.97 s. These are separate runs, not
an assertion that current hardware/load or operational IDs are identical. Browser
paint is unmeasured. The real post-save analysis-data refresh is timed separately.
Fixture setup, copying inputs and compile are excluded from Accept. No AI or
integration engine runs. Repeat acceptance creates no new commit.

Publication spans measure the atomic reference step, not all immutable object
preparation; end-to-end timing is authoritative. Lock wait is uncontended here;
separate publisher process/crash tests cover concurrency. Both runs cleaned up
their disposable repositories and source folders.

```sh
cd server
node --import /home/brad/.local/state/computable-5174/tools/node_modules/tsx/dist/loader.mjs \
  src/scripts/benchmarkTransactions.ts --output /tmp/new-phase4-report.json
```

## Validation and limits

[Validation transcript](validation.txt) records focused and regression results.
The phase-four suite uses real Git publication and covers one-commit acceptance,
complete rollback including hook writes, lost acknowledgement, accepted-draft
receipt integrity, retained legacy creates and updates, stable/verified source
pins, post-commit controller recovery, unsupported filesystem acceptance,
ordinary CRUD/revisions, lifecycle audits, draft copies and graph acceptance.
Other native suites cover GC, materials, receiving, chain, protocol, sequence,
workstate and journey flows. Optional MAFFT tests require an installed executable;
this phase does not claim executable-engine qualification.

Two stale vocabulary expectations were confirmed unchanged on the baseline
archive with only temporary dependency/schema links: the human-reviewed adapter
list omits the existing `sequence-library` adapter; the receiving menu list omits
existing `run_execution`, `gc_review` and `protocol_method` entries. See
[baseline witness](baseline-checks.txt). Their fixture expectations remain untouched;
the focused regression excludes those two tests by name. The transaction contract
suite is also run completely unfiltered; its newline-containing path parameter
would otherwise be excluded by that name filter.

[Type checking](typecheck.txt) has only the six previously recorded Fastify
multipart `.parts`/`.file` errors in AI/ingestion/extraction/sequence route code.
The phase-three evidence already establishes their baseline. No phase-four source
type errors were reported. No server restart, deployment or push is part of this
qualification. Remaining writers and the full rollout remain phases five/six.
