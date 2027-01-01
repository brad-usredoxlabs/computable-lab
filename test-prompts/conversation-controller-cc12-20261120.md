# CC-12 — conversation-owned GC standard review

Date: 2026-11-20. Baseline: `aaa4549b6`.

The Conversation Controller now owns the GC standard detour: original run/thread,
attachment fields, native review tuple, accepted receipts, integration selection,
ontology search/assignment fields, and a typed `GcStandardReference` return.
The chat remains mounted on the focused `/runs/:runId/gc` surface. The existing
storage/acquisition services, FormDraftService `gc-review` adapter, AnalysisRunner
and chromatogram/ontology controls remain the native owners.

Attachment records provider identities and checksums for every original package
file and selected reference document. The working GC method is derived from a
pinned source method. Accepted experimental execution supplies actual/context
pins when present. Archived data without that evidence is explicitly historical;
attachment does not invent a sample, preparation, physical execution or timestamp.
Original files remain in their configured provider, outside git and record payloads.

Review/Reject creates no scientific records. Accepting integration saves a queued
attempt with frozen method, engine, input revisions and settings; a separate
explicit action runs the real engine. Reload and cross-device recovery never
launch integration. Naming uses measured retention time, the producing peak
artifact and an ontology identity. Remaining unresolved peaks require an explicit
explanation. Reviewed completion returns pinned method/run/artifact references
to the original conversation. Quantification and Analyzed remain CC-13.

Recovery fixes include serialized Reject/Review transport, durable workspace and
GC proposal delivery, replay protection for subsequent scientist edits, and
actor-scoped GC snapshots so a shared engine does not reuse another scientist's
private derivation snapshot. No source access policy is broadened.

Browser PASS on :5174: the real `machine1/RES35077-5.D` acquisition and the
ChemStation manual/composition source are selected from the configured NAS.
Attachment Review/Reject changes no scientific record; Accept preserves original
checksums and source run/method/canvas. Reviewed OFF/ON settings queue one frozen
attempt. Explicit execution uses ENG-PEAKINTEG-1 and the bundled native v181 reader.
The saved trace endpoints independently match the source header, measured peak
height matches signal-minus-baseline, and the excluded interval has no peaks.
Generated artifact records and binary references reject a second active scientist.

A fresh 390 px phone after restart reopens the saved integration without another
run. The native CHEBI:77322 provisional identity/window review survives another
restart unchanged. Dropping the save acknowledgement and reloading yields one
assignment. Reviewed completion returns pinned method/run/artifact references to
the original conversation. Original source bytes, source method, run and empty
working graph are unchanged; no experimental Executed milestone is asserted.
The separate full 36-peak standard qualification remains unverified.

Final verification: 162 server checks across 18 suites and 78 selected UI checks
pass, covering controller, source integrity, runner, revision, workstate and native
field behavior. Type checking retains the existing six server multipart and ten app
form/dependency errors, with no new errors. Nine legacy acquisition-page tests
also fail on clean baseline `aaa4549b6` because their protocol/surface mocks are
incomplete; those are not counted as passing checks. Model navigation is seeded
deterministically; configured storage, ontology lookup, native scientific writes,
the real Python engine and recovery are exercised rather than mocked.
Private evidence: `~/.local/state/computable-cc12-20261120/`.

Scientific limitation found by the real-file check: the current bundled engine
with the reviewed settings (Area Reject 100 pA·min and OFF/ON 1.788/6.802 min)
returns five candidates, including saturation/overlap warnings, rather than the
manual's expected 36 resolved FAME peaks. The manual's displayed Area Reject
number is not evidence of equivalent units or behavior across integrators.
The browser's first C6 identity is explicitly provisional, following the manual's
proposed first assignment; it is not a validated identification or calibration.
CC-13 must reconcile integration, units and resolution with the reference before
reporting standard/sample quantities. This receipt does not certify ChemStation
equivalence or a complete 36-peak standard.

Release browser PASS on :5193 for runtime implementation `8a85fe0e0` and
fixture-isolation follow-up `33f3e0025`. The same real-engine, phone, native-review,
dropped-acknowledgement and conversation-return checks pass against the populated
store. Its pre-existing acquisition/analysis records remain unchanged. The source
receipt accounts for all 22 original acquisition members and both reference docs.

All four worktrees were fast-forwarded; :5174, :5192, :5193 and :5396 serve the GC
surface. Disposable CC12 fixtures, actor metadata and generated output blobs were
archived from both tested stores, with per-file hashes. Original NAS sources were
not moved. All six protected scientist files match their pre-task hashes. The
standard qualification and sample/calibration outcome remain explicitly blocked
with CC-13; corpus completion is not asserted.
