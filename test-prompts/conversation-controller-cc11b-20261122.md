# CC-11b conversation-owned oligo comparison — 2026-11-22

Base: `ba4c72b18569296e1f046be3ad02cfb60d2a8ead`. This slice adopts the located
fixed-backbone oligo contract. The longer conservation/design/specificity
workflow and the original DNA wording inventory gap remain open.

## Delivered behavior

`OligoComparisonTaskService` owns one conversation task from an accepted native
workspace review through comparison results. The backbone is immutable; selected
oligo revisions, contextual primer/probe roles, modifications, label, endpoint,
native review tuples and execution identities survive reload and device changes.
Missing supplied oligos open native child intake and return typed frozen
references to the exact retained parent. Cancel returns without creating an oligo.

The scientist has one **Run comparison** and one **Save oligo and return**.
Native compilation/acceptance stay inside those explicit commits. AI proposals
remain inspectable before adoption. The alignment stays on the board, secondary
settings collapse, and the shared Journey Map shows child branches and saved
comparison revisions. Explicit authoring uses the existing human-reviewed
creation classification; the full policy checks still run. The live policy
fixture caught and corrected an automatic-creation misclassification.

Saved inspection uses an explicit historical action cursor and performs no
scientific write or engine submission. Revise saved comparison appends a fresh
decision under the original task, retaining prior runs/artifacts and contextual
choices. New Run is explicit. This bounded revision does not implement arbitrary
region/design/assay/comparator descendant invalidation.

Native reads reconcile accepted/queued/succeeded receipts, never accept unfinished
reviews or invoke engines. Uncertain/running attempts refuse blind reruns;
confirmed failures require an explicit new attempt. Completion checks the scoped
accepted review, frozen native run and method, authorized artifact, unchanged
backbone, both orientations, scores, and every original base including unmapped
positions. Only then is `OligoComparisonReference` returned to the original thread.

## Evidence

Private logs, screenshots and fixture archives:
`/home/brad/.local/state/computable-cc11b-20261122/`.

- Native regression: 60 passed across seven suites, including nine controller
  tests and real MAFFT 7.526. Covers actor/source/review guards, child chemistry,
  dirty parent/cancel, regulated-policy explicit Save, lost native acceptance and
  rejection acknowledgements, unfinished-save reads, uncertain execution,
  confirmed failure/new attempt, scoped completion, output ownership, forged
  receipt/artifact refusal and explicit comparison revision.
- UI regression: 84 distinct tests across 15 suites cover the simplified comparison/intake, retained native reviews,
  dirty edits, page-exit flush, saved inspection, Journey Map, session serialization
  and existing DNA task recovery. Logs are `ui-final.log` and
  `ui-final-extra.log` (the latter repeats four map tests). Audit/coverage:
  14 passed across three suites in `audit-final.log`.
- Chromium on :5192 exercises desktop, cold 390px and cold 320px. The scientist
  chooses a modified probe, adds supplied modified primer bases in a retained
  child, restarts the API, loses successful child-save and execution responses,
  reopens saved results, explicitly revises a contextual role, cancels another
  child and runs a second comparison while preserving the first result. Native
  read-backs verify backbone equality, chemistry, both orientations, full base
  accounting and declared numeric scores. The 320px revised Run is keyboard
  operable. `browser-a225.log` proves the workflow; `browser-a226.log` adds the
  final successful execution-status reconciliation and keyboard assertion.
  Its reporter and `.last-run.json` both report passed; the tool wrapper returned
  exit 143 after the report. Independent `final-scientific-readback.json` confirms
  the completed original task and both successful comparison runs.
- The backbone and comparisons execute real MAFFT. Only the initial navigation
  proposal is a deterministic fixture; this does not qualify model planning.
  Three standalone viewer browser checks passed at 390px, 320px and 1280px using
  declared mock responses; these are separate from the real-engine task proof
  (`browser-standalone.log`).
- Final typechecks retain the six baseline server Fastify multipart typing errors
  and ten baseline app typing errors. No new type error remains. CC-11a's three
  unrelated native route fixture failures (missing blob-storage setup) remain
  documented in its receipt; they are not counted as passing here.

The delivery is installed on the common CC/integration base while preserving
separate coding worktrees and runtime datasets. Integration's unrelated GC
working changes are retained. Health and installed component read-backs are
recorded in the private deployment proof. No scientist dataset is copied between
instances. Disposable actors, canonical records and task/session metadata are
archived outside the indexed data tree (354 canonical fixture records across six
disposable actors); the cleanup receipt verifies the 375
pre-existing canonical scientist records are unchanged. Provider content blobs
are retained rather than deleting shared storage content.

GG-01/02 and GS-01–03 are verified for this comparison contract. GS-12/13 retain
partial evidence for the broader genomics workflow; GG-10/11 and CC-11c–f remain
open. `genomics-design` remains uninstalled. Neither full CC-11 nor the full
corpus is certified. The next implementation slice is CC-11c.
