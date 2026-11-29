# Repository transactions: phase two

Phase two implements the repository primitive from the
[app-wide plan](../app-wide-record-transactions-plan-20261129.md). Both Git adapters
expose `transactionCapabilities`, `captureSnapshot`, `publish` and `lookupReceipt`.
The filesystem adapter explicitly returns `unsupported` for publication.

The record unit of work, policy/revision staging, batch index notifications and
native acceptance migration remain phases three and four. A collection save still
calls the record writer serially. Repository support alone does not make the whole
collection acceptance atomic.

## Publication and recovery

[`GitObjectRepository`](../../server/src/repo/GitObjectRepository.ts) owns the shared
implementation. `ObjectBackedRepoAdapter` routes the existing file APIs through the
same publication protocol, so a legacy file write cannot overwrite a concurrent
transaction using a stale shared index.

1. Validate the complete bounded plan and its receipt. Prepare Git blobs and an
   isolated tree using a private temporary index. Preparation does not modify any
   reference, shared index or worktree. Verify that the tree changes only intended
   paths. Preserve executable modes; reject symlink/submodule replacements.
2. Acquire a kernel `flock` under the real common Git directory. All adapter writers
   use this lock. Transaction lock waits honor the remaining staging budget.
3. Resolve an existing receipt first. Otherwise require the current committed head
   to equal the reviewed base. Verify create/update/delete preconditions, positive
   and negative file dependencies, and trusted domain/authority/discovery checks
   under the lock. Recheck the time budget before publication.
4. Create one commit containing the complete file set and receipt. The file-backed
   reference publisher uses Git's exclusive `<ref>.lock` protocol: first persist a
   private ref inode and recovery journal, then claim the lock pathname by an
   exclusive hard link. Recheck the expected reference while holding that lock,
   publish by atomic rename, and fsync the affected directories. Git object writes
   run with `core.fsync=all`. Other ordinary Git writers honor the same ref lock.
5. For embedded Git, the authoritative reference is in the bare repository. There
   is no per-record worktree commit followed by an embedded push. For remote Git,
   local publication is durable first; `remote-ack` then performs one ordinary
   non-force push. Local pre-push hooks are skipped; remote receive hooks still run.

This implementation conservatively conflicts on *any* base-head movement. It does
not automatically rebase or rebuild a scientist's reviewed intent. Dangling
preparation objects are not an authoritative publication. Temporary indexes are
removed on ordinary exit; a crash during staging may leave disposable temporary
files for system housekeeping. Recovery never resets a shared working tree.

[`AtomicGitReference`](../../server/src/repo/AtomicGitReference.ts) closes the
hard-crash window inside reference publication. Its journal records the owner PID,
Linux boot/start identity, prepared commit and private inode name before claiming
the ref lock. Recovery runs under the common publication lock and checks physical
inode identity; it removes only its own abandoned hard link. A live publisher or
an unrelated Git lock fails closed. After a crash just after rename, recovery
finishes directory durability before resolving the committed receipt. No shared
index, staged file or working edit is reset. Temporary metadata is removed after a
normal operation; unrelated lock files are never treated as stale just by age.

A committed receipt is loaded from Git and verified against its actual containing
commit, parent, changed paths, preconditions and exact bytes. It is not trusted just
because it is valid JSON. Replay returns that commit without another scientific
write. A changed actor/repository/operation fingerprint conflicts. A lost reference
acknowledgement is reconciled from authoritative state; an unavailable recovery
read returns `outcome-unknown`, requiring receipt lookup under the same identity.

A failed push returns `committed` with local durability and synchronization pending
or failed. Replaying the same operation retries synchronization. If the remote
already contains the commit, the operation is acknowledged without a new push.
Remote divergence is reported without force-pushing or rebasing. A configured
`autoPush: true` repository refuses weaker `local-commit` transaction requests;
`remote-ack` remains required. Index state stays `pending` for phase-three consumers.

## Snapshot reads and compatibility

`getFile`, `getFileBytes` and `listFiles` accept a `CommittedReadSnapshot` containing
repository identity and a real Git OID. Omitting it captures a current committed
head for that operation. Pass the **same** snapshot to every read in a multi-record
decision. A later commit cannot change the returned generation. Immutable tree/blob
caches are bounded; Git byte reads preserve binary content. Both SHA-1 and SHA-256
Git object formats are qualified.

`RepoFile.sha` retains the existing truncated content token for compatibility;
`blobSha` is the actual Git blob OID and `gitCommit` pins the committed generation.
The raw-measurement resolver now reads metadata and raw bytes from one snapshot.
Its filesystem-only compatibility fallback and external device blob arm retain
weaker, separate storage semantics.

The managed worktree is a compatibility view. Publication leaves its files and
index untouched, including staged and unstaged user edits. It can consequently lag
behind authoritative content. Git status describes that physical view; application
record reads use committed objects. The old seed scans still read immutable bundled
seeds. New runtime readers must use the repository interface, not the worktree.

Existing file APIs still make individual commits and do not promise transaction
idempotency. Successful publication followed by a legacy push failure retains the
commit in its result rather than claiming nothing was saved. Explicit
`commitFiles({files, ...})` requests use exactly their supplied file set. Empty-file
push requests synchronize existing commits; implicit shared-index/all-worktree
commits are rejected and require an explicit file set. Legacy standalone writes
with `autoCommit: false` are rejected; explicit commits/transactions remain available.
These guards prevent an old API from silently weakening a requested publication.

On upgrade, embedded initialization preserves and normally pushes any legacy
committed-but-unpushed history that is a fast-forward of the bare reference. It
never stages dirty files. Divergent legacy history fails initialization for explicit
reconciliation. Remote bootstrap similarly retains a compatible legacy branch and
never discards its index or working edits.

The implementation requires Linux process identities (`/proc`), POSIX locking
(`flock`), hard links/atomic rename/fsync in the Git metadata filesystem, and Git
private indexes with the files reference backend. Reftable publication is refused. Failure
to acquire those primitives fails closed. External commands, NAS files, SQLite
indexes, sidecars and job dispatch do not become Git transactions. Administrative
Git maintenance must use the same coordination and must not prune in-flight
objects or rewrite receipt history.

## Trusted publication checks

The repository checks `file` dependencies itself. Other dependency kinds refer to
domain IDs, authority snapshots or discovery predicates that the repository cannot
resolve. Such a plan is refused unless trusted server code supplies
`TransactionPublicationChecks.verify`. That callback receives a reader bound to the
protected snapshot and the declared dependencies. It must revalidate every domain
condition and permission; it must not call a writer while holding the publication
lock. Clients cannot supply executable callbacks. Phase three will bind this to the
record store and authorization service.

## Qualification

The tests exercise real repositories and Git references, including separate
publisher processes and SIGKILL before publication, while the owned reference
lock exists, immediately after rename, and after acknowledgement. They cover exact file
membership, dirty index/worktree preservation, positive/negative version checks,
competing creates/updates/deletes, external CAS races, bounded waits, forbidden
publication, lost acknowledgements, durable receipt replay, legacy upgrade,
remote rejection/divergence/recovery, configured durability and unsupported storage.
Publication counts stay at one commit for one or twenty files; embedded pushes stay
at zero, remote first publication pushes once, and acknowledged replay pushes zero.

[Recorded validation and the GC fixture](../evidence/transactions-phase2-20261129/README.md)
retain the detailed results. The same five-sample case still stages 147 records and
makes 296 legacy record-level commits, with zero embedded pushes. Timings are
reported for the final crash-recoverable publisher; these were not controlled
cold-cache trials. This is an infrastructure improvement, not the phase-four one-commit collection save or
the final app-wide rollout/performance qualification.
