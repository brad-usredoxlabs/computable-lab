# GC acceptance feedback and save latency

The reported five-sample collection draft was accepted successfully. Accept uses
the deterministic native draft writer: it revalidates source versions and the
compiled plan, then persists records and ownership policies. It invokes no model
and does not run an integration.

The original `/save` request took 136,970.815 ms. Its plan contains 147 records:
115 file references, five acquisition packages, five methods, five measurements,
16 record revisions and one collection. The record repository contains 147
corresponding data commits plus 147 access-policy commits. The first data commit
is at 14:54:09 UTC and the last at 14:56:10 UTC: approximately 121 seconds of the
137-second request are in the serial write loop. The plan references about
5.4 MB of source files. The primary measured cost is per-record persistence,
rather than model inference. Three save requests completed; the later requests
reused the accepted receipt.

The shared proposal flow now enters a visible saving phase synchronously and
guards the in-flight save independently of rendering. Accept, reject and new
proposal commands cannot submit a competing action while that save is pending.
Older hydration cannot restore a review over its saving state, and receipt-driven
invalidation cannot resurrect the old card after acceptance. Retryable failures
retain the original draft identity. Generic and chain cards show progress; GC's
footer follows the same state and collection confirmation is restored from the
server's last accepted receipt.

This fixes feedback and duplicate submissions. It does not batch record commits
or remove source, policy or schema checks; the measured storage latency remains.
The browser fixtures hold deterministic save responses to check visible progress,
response loss, retry and accepted-draft recovery without calling an AI endpoint.
