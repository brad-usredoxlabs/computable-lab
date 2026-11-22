# CC-10: conversation-owned DNA import, collection and MAFFT

The installed `dna-alignment` component keeps the original project, conversation,
objective and native action through DNA intake, collection review and explicit
MAFFT execution. The existing sequence ingestion and collection staging owners
serve the combined native draft adapter; SequenceService and AnalysisRunner remain
the scientific writers and executor. Standalone sequence tools remain usable.

Native workspace acceptance establishes the project and action. Working FASTA and
retrieved source metadata are stored through ArtifactBlobStore as checksum-pinned,
actor-owned data references. Controller state contains the reference, not another
copy of the bases. Collection names, accession input, corrected selections, engine
and parameters persist as working fields. Debounced edits flush before native
review or Run. Dirty fields survive polling; competing edits require reconciliation.
The current full FormDraft review restores on another device.

Import acceptance publishes the reviewed sequences and their explicit project
membership. Collection acceptance saves immutable member and collection revisions.
Neither completes the objective or starts an engine. Questions continue the same
review; requested AI changes compile through its native owner. Review rejection,
invalid batches, stale source changes and unauthorized access cannot publish DNA.
Repeated Save delivery reuses the accepted receipt.

Run MAFFT captures a durable request, pinned collection, endpoint and parameters
before calling the existing native executor. Failed attempts and their settings
remain in history; a new attempt requires an explicit action. A missing queued
record is distinguished from a saved running or failed run. GET inspects existing
records only. Recovery reuses the original request identity and never blindly
restarts a running engine.

Completion verifies the successful saved run, frozen method/endpoint, parameters,
alignment artifact, exact member revisions, ungapped source residues, equal row
widths and per-residue coordinate maps. Typed `DnaAlignmentReference` returns the
observed collection revision, run, method revision and alignment artifact. The
original conversation receives a saved-result link; reload opens those results
without execution. Computational alignment does not assert biological identity.

On phones, a pending native action sharing its original URL does not reopen an old
workspace reply over its form. A completed result still reveals its conversation.

## Evidence

Native lifecycle tests use actual schemas, YAML storage, authorization, native
FormDraft acceptance and the installed MAFFT 7.526 executable. Fixture DNA is
explicit synthetic test input. Browser navigation proposals are deterministic
fixtures; they do not qualify live model planning or the longer CC-11 design
vignette. The verified browser and deployment receipt follows.

The missing separately mentioned original DNA prompt remains an inventory gap.
This slice implements the located project-sequence-alignment acceptance contract;
it does not certify the complete corpus, oligo design or image analysis.

## Verified native/browser release on :5192

The final complete browser case passed from disposable project `STU-cc10-N21F`
and original task `TASK-9d7d7ff8-60c3-41d1-9d24-38bdb9354a73`.
The successful conversation is
`CNV-9742305b6e15e2b4ee9a91956cfffe85a1b0fbb114684e2b859cd9c0ba4260ec`.
It imports the two supplied synthetic DNA references, reviews the corrected
collection, restores the same review on a second device, and runs real MAFFT
7.526 with explicitly selected `globalpair` and two refinement iterations.
The result is `ANR-f964b8621f428b0890be90fe`; the proof independently checks the
saved bases, gap maps, frozen selection and exact parameters.

The browser case restarts the actual :5192 API with the import review open,
drops the accepted import acknowledgement, then drops the completed execution
acknowledgement. Recovery publishes exactly one original-task result and reopens
its saved artifact without another execution. Desktop, 390 px review and 320 px
saved results retain the original conversation and reachable native controls.
Earlier retained attempts exposed project chat scoping, same-route drawer
reopening, accessible select names and a late-catalog hydration race. Those
issues were corrected; the successful final run starts from a fresh project.

Private evidence is under
`/home/brad/.local/state/computable-cc10-20261121`: source checksums and served
working-tree identity, native/browser logs, exact record/artifact read-back,
phone/desktop screenshots and disposable-fixture archive receipts. This is the
CC worktree at base `d31c9d7f7` plus its recorded working sources. Deployment is
verified on :5192; :5174, :5193 and :5396 are not updated by this receipt.

186 distinct focused native and UI checks pass (93 server and 93 UI), plus the
complete real-engine browser case. One unrelated optional engine case remains
skipped. Typechecks retain the six existing server
multipart and ten app RJSF/Ajv/test typing errors. The protected-scientist proof
covers 255 existing records, all unchanged after cleanup. All 141 disposable
scientific/identity records and their task/source artifacts were archived; the six
test actors return 404, and the original scientist run remains readable. No scientist records or original external source files are
used as disposable fixtures.
