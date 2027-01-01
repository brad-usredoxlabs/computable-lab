# Phase-one transaction evidence — 2026-11-29

Two sequential fresh-repository runs used fixture `gc-five-folders-22-files-v1`.
Both produced the same source fingerprint
`f5c46df64b54e15153298a6ff5693c85bfa4aad4fd3a8889ec33b9628e773410`.
These are repeated filesystem-warm baselines, not a controlled cold-cache comparison.
No scientist collection, live configuration or NAS acquisition was used.

| Result | Run 1 | Run 2 |
| --- | ---: | ---: |
| Planned domain records | 147 | 147 |
| Data / policy / draft-state commits | 147 / 147 / 2 | 147 / 147 / 2 |
| Acceptance commits | 296 | 296 |
| Embedded-bare pushes | 296 | 296 |
| Replay commits | 0 | 0 |
| Source files / bytes | 110 / 5,377,840 | 110 / 5,377,840 |

| Timing (seconds) | Run 1 | Run 2 |
| --- | ---: | ---: |
| Validation | 0.0128 | 0.0132 |
| Acquisition hashing | 0.0284 | 0.0252 |
| Policy planning (inclusive) | 50.9802 | 51.1510 |
| Adapter queue wait | 0.0009 | 0.0010 |
| Publication (includes synchronization) | 92.7354 | 93.5457 |
| Synchronization | 5.7801 | 6.0086 |
| Indexing | 0.1888 | 0.1816 |
| Accept wall time | 99.6356 | 100.2083 |
| Analysis data refresh | 0.4161 | 0.4122 |

Inclusive metrics nest and must not be added together. Raw reports include
`calls`, `totalMs`, `selfMs` (instrumented children excluded) and `maxMs` per phase.
The actual data refresh is measured; browser rendering is explicitly unmeasured.
The baseline injects no competing writer and does not claim cross-process safety.

- [Run 1, including frozen source checksums](baseline-1.json)
- [Run 2, including frozen source checksums](baseline-2.json)
- [Focused validation](validation.txt)
- [Full server typecheck output](typecheck.txt)

Validation: 32 transaction/inventory/tracing tests and 39 existing acquisition tests
passed. Server typecheck reports six pre-existing Fastify multipart typing errors
in AIHandlers, AiIngestionHandlers, ExtractProtocolHandler and sequenceRoutes;
there are no reported errors in the new transaction code. The inventory CLI check
and whitespace check also passed.

Environment: Node v26.13.1, Git 2.56.0, Linux x86_64; the existing TSX runner was
v4.23.15. Base application commit: `9b895a87adb9f576dd9dd86cdc40c622785dddb3`.
Publication instrumentation is inactive outside an explicitly scoped benchmark.
The benchmark repository, source folders and SQLite index were removed after each
run. Phase one leaves the legacy serial writer enabled; the timings are a baseline,
not a speedup claim.
