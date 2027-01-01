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

Validation: 66 app tests and six Chromium cases pass on both the author checkout
and the running integration checkout. The latter retains its 22 existing local
files byte for byte. Typechecking reports the same ten unrelated baseline errors,
with none in changed files. [Evidence and measured save timing](evidence/gc-accept-feedback-20261129/)
are retained with this change; the controlled browser responses are not a new
full scientific-workflow qualification campaign or a storage benchmark.

Live read-only inspection displays “Saved collection 202610-Butters with 5 samples.”
It leaves all action working values unchanged and invokes no scientific save or
integration. The original accepted collection is reused throughout verification.
