# Phase-two transaction evidence — 2026-11-29

The repository primitive uses real private-index Git object staging and reference
CAS. The qualification tests use temporary repositories, separate Node/Vitest
publisher processes and actual SIGKILL before publication, while the owned reference lock is held,
immediately after rename, and after acknowledgement. They do not write
to the scientist's saved standard, collection or acquisitions.

Reference recovery proves lock ownership by inode and checks PID/start/boot
identity. It never removes a foreign Git lock; lock uncertainty never becomes a
false receipt absence.

The publisher tests assert one authoritative commit for one or twenty input files,
zero embedded pushes, one remote first-publication push and zero synchronization
pushes on acknowledged replay. A record/policy/revision/receipt test verifies the
exact changed paths. Failure tests cover positive/negative dependencies, forbidden
publication, stale versions, competing creates/updates/deletes, cross-process
serialization, a raw external reference race, lost reference acknowledgements,
outcome-unknown recovery, remote rejection/divergence/replay and configured
remote-ack durability. Dirty worktree/index bytes remain unchanged. Legacy unpushed
history, UTF-8/literal paths, binary reads and SHA-256 repositories are qualified.

| Same five-sample native acceptance | Phase-one runs | Phase-two run 1 | Phase-two run 2 |
| --- | ---: | ---: | ---: |
| Planned records | 147 | 147 | 147 |
| Authoritative commits | 296 | 296 | 296 |
| Embedded pushes | 296 | 0 | 0 |
| Acceptance wall seconds | 99.6 / 100.2 | 40.1005 | 54.0276 |
| Source files / bytes | 110 / 5,377,840 | 110 / 5,377,840 | 110 / 5,377,840 |

Both phase-two runs retain the same frozen source fingerprint:
`f5c46df64b54e15153298a6ff5693c85bfa4aad4fd3a8889ec33b9628e773410`.
These reports use the final journaled reference publisher. The timings vary; this
was not a controlled cold/warm or machine-load experiment.
Record acceptance is still serial: 147 domain commits, 147 ownership-policy commits
and two draft-state commits. The shared record unit of work and native acceptance
migration must collapse that save in later phases. Browser paint remains unmeasured.
The hard final rollout/performance gate is not claimed here.

- [Phase-two GC report 1](gc-1.json)
- [Phase-two GC report 2](gc-2.json)
- [Focused validation](validation.txt)
- [Server typecheck output](typecheck.txt)
- [Implementation and compatibility behavior](../../transactions/phase2.md)

The final combined run passed **279 tests**. Its one skipped helper is invoked
explicitly in separate processes by the five process/crash scenarios. Inventory
and whitespace checks passed.

Validation uses the existing repository, contract, inventory, tracing, record store,
content lock, deletion, authorization, draft acceptance, revision, acquisition and
raw-measurement suites. The helper process test is skipped in the parent and is
invoked explicitly by the process/crash tests. All fixture roots are disposable.
Server typecheck retains six pre-existing Fastify multipart typing errors; no new
transaction/repository errors are reported.

Environment: Node v26.13.1, Git 2.56.0, Linux x86_64, existing TSX runner v4.23.15.
Base application commit: `da913a4abbc98a0a72a95f7d73b247bb1d97264c`.
