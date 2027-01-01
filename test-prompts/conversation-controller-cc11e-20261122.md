# CC-11e — bounded assay specificity

Baseline: `a8c185825` (CC-11d). The bounded CC-11e workflow is implemented and browser verified.

The conversation now owns specificity checks for a saved native design/assay.
The scientist selects a saved comparator collection, describes its coverage,
includes/excludes exact source revisions with reasons, selects BLASTn and/or
virtual PCR and reviews supported settings. Example settings require an explicit
button. One **Run selected checks** compiles/accepts native preparation and runs
the selected existing AnalysisRunner jobs. One **Save findings** records the
reviewed evidence after every selected job succeeds. AI changes remain proposals.

An append-only `specificity-scope` pins original candidate, assay and region refs,
source/included collection revisions, per-member accession/version, URL, topology,
length, residue digest, inclusion and group. Original target/outgroup intent and
upstream retained search snapshot refs remain attached. Missing original source
revisions stay unsearched even when a newer revision of the same record is used.
External databases are explicitly not searched. A supplied collection never
establishes exhaustive public coverage.

Actual NCBI BLAST 2.17.0 Linux binaries were downloaded from the official
[versioned distribution](https://ftp.ncbi.nlm.nih.gov/blast/executables/blast%2B/2.17.0/),
and the published archive checksum verified. Both `blastn` and `makeblastdb`
versions and executable digests are pinned. The native adapter retains complete
format 7 reports, query counts including explicit zero hits, aligned bases,
original query/subject endpoints, orientation, coverage, e-value, scores, native
arguments and database-builder output. Local configuration is disabled and task,
e-value, subject limit and DUST filtering are explicit. Empty or partial stdout
is refused. Returned bases and coordinates are checked against pinned sources.
A reached subject cap leaves unreported members unresolved. Primary references:
[NCBI command-line manual](https://www.ncbi.nlm.nih.gov/books/NBK279690/),
[format 7 and reporting limits](https://www.ncbi.nlm.nih.gov/books/NBK569862/), and
[BLAST configuration](https://www.ncbi.nlm.nih.gov/books/NBK569858/).

Native virtual PCR 1.0.0 retains mismatch and exact 3′ rules, primer/probe roles,
original oriented sites, circular wrapping, template versus primer-incorporated
product bases and exact internal probe sites. Product overflow refuses the run.
Saved inspection validates returned products locally against source bases and
coordinates; it does not rescan references or submit another PCR job. The
native engine remains unchanged. BLAST searches references in their stored linear
representation; this profile does not reconstruct origin-spanning circular BLAST
alignments. PCR does model circular-origin products.

Per-member findings distinguish hits/products reported, no result reported under
settings, unresolved hit limits, ambiguous sequence, explicit exclusion and
missing original revisions. Counts mean reported computational results. A capped
or ambiguous finding can be saved as qualified evidence; it cannot be promoted
to universal specificity or experimental performance. Chemical labels and
readouts remain authored metadata, preserved from the original assay.

The append-only `specificity-decision` pins scope, original design/candidate/assay/
region and succeeded run/artifact/data revisions. Native read-back validates
scope, frozen settings, exact inputs, raw evidence and report digests. Server
receipts cannot be edited. Lost acknowledgements reconcile accepted native
preparations/saves; queued work resumes explicitly and succeeded work is reused.
Uncertain execution refuses blind replay. A completed decision opens read-only;
explicit revision appends a superseding decision and preserves previous evidence
and notes. Metadata-only revision reuses runs; changed science requires a new Run.

Verification artifacts are private under
`/home/brad/.local/state/computable-cc11e-20261122`:

- The eight-suite selected server regression passes 64 tests covering real native
  engines, scoped task lifecycle, installed components, shared interaction
  contracts, append-only configuration and full human-reviewed policy evaluation.
- The latest four-suite science/controller run passes nine tests, including
  added local PCR evidence validation and exact-original-revision coverage.
  Tests run real Primer3 to prepare the chosen assay and real BLAST/PCR for the
  selected checks. They cover reverse hits, wrapped products, internal probes,
  zero reports, capped reports, exclusions, ambiguity, product overflow,
  unauthorized/stale/forged input, accepted queued recovery, interrupted native
  save and append-only metadata revision. A spy proves inspection does not invoke
  the PCR search function; scientific record hashes remain unchanged on reads.
- Sixteen app tests pass across five page/hook/map and existing design/tab suites;
  eleven more shared Journey Map tests pass after the mobile layout correction.
- Scope verification is reused only within one actor's read/save request. It is
  not cached across requests or actors; native source and permission checks remain.
- A preliminary browser run passed both engines, interrupted Run/Save recovery
  and saved desktop inspection, then caught a 320px layout failure: the expanded
  map left the Save button partly clipped. The map now has a bounded scroll area,
  preserving space for the form. The final browser rerun uses fresh fixtures.
- Final typechecks retain six pre-existing server Fastify multipart errors and
  ten pre-existing app RJSF/Ajv/test errors; no new error remains.
- `browser-e222.log` passes the complete actual-engine browser workflow.
  Desktop selects scope/exclusions and both engines. A cold 390px device restores
  the exact settings/notes after API restart, loses the accepted Run response and
  recovers the same succeeded runs. Independent checks validate raw query counts,
  descending BLAST coordinates, capped/excluded/ambiguous outcomes, original PCR
  source bases, orientations, product endpoints and circular wrapping. Losing
  native Save's acknowledgement still completes the original task with
  `SpecificityReference`. Desktop saved inspection is read-only. A cold 320px
  device reopens after another restart and saves a metadata revision by keyboard;
  prior results, native run refs, original assay/chemistry and backbone remain
  unchanged. Screenshots and `scientific-readback.json` retain the proof.
- The first harness attempt requested data during API startup before readiness;
  it performed no native work. The harness now awaits readiness explicitly.
- Fourteen final audit/coverage tests pass. The existing SequenceService suite
  passes eleven tests with real MAFFT and BLAST enabled, preserving standalone
  engine behavior. A semantic comparison preserves all 23 existing action
  definitions; the only legacy addition is an optional explicit DUST setting.
- Cleanup archived 466 canonical disposable record versions across two actors,
  including the interrupted layout-test run, outside the indexed data tree.
  All 378 pre-existing scientist records are byte-for-byte unchanged. Actor task,
  transcript and session metadata were archived; shared provider bytes remain.
- Code commit `4240ce08d` is fast-forward integrated on main, with the separate
  CC coding tree preserved. Both :5192 and :5174 APIs/frontend modules are healthy;
  `sequence-specificity` is installed and the broader `genomics-design` component
  remains uninstalled.
- Each dataset has its own native qualified BLASTn 2.17.0 and virtual PCR 1.0.0
  endpoint, configured through the existing native endpoint operation. Live
  version and executable/built-in digest checks pass. Dataset contents were not
  copied between instances. Private `deployment-proof.json` confirms all 378
  protected scientist records and 18 unrelated modified/untracked integration
  files are unchanged, and both disposable fixture actors return 404 after index
  rebuild.

The browser fixture uses synthetic sequences and a deterministic workspace
proposal. Its backbone/design use actual MAFFT/Primer3, and specificity uses
actual BLAST/native PCR. It does not qualify live public search or model planning.
GG-08/09/13 and GS-09–11 are verified for the bounded supplied-collection contract.
The full continuous workflow and cross-stage revision proof remain CC-11f;
`genomics-design` stays uninstalled and full CC-11/corpus verification stays open.
