# GC-FID standard review — from endless bureaucracy to three scientist actions

**Current status, 2026-11-26:** The simplification decisions below are historical context.
The production workflow now continues from an accepted annotated-standard revision into
GC Analysis: saved/raw sample collection → explicit integration → reviewed matches →
within-sample matrix → saved report → CSV/JSON/printable HTML. The shared component
transition retains the conversation, frozen standard and unfinished edits. The quick
single-sample preview remains a separate, unsaved exploratory tool. See
[the current comparison specification](gc-comparison-and-quantification.md) and
[Stage 5 qualification](framework-gc-stage-5-20261126.md) for the current owners and evidence.

**Date:** 2026-11-22
**Scope:** the GC-FID standard-review surface (`/runs/:runId/gc`, `gc-review` adapter)
**Status:** implemented and in daily dogfooding; Phase 4 (calibration + sample quantification) still open

---

## 1. The complaint, in the scientist's words

> "Biologists want: exclude solvent prompt, match up peaks, next step. Not pages of poorly
> explained HTML forms. Yet again there is an accepted workspace and nothing happens."

> "I have no idea what to do next."

The GC standard review worked — evidence was recorded, provenance pinned, engines ran — but the
*experience* was a maze:

- **Five gates for three decisions.** Attach → review card → accept → integration-settings card →
  accept → a second "Run" button → per-peak "review provisional name" (one draft+accept **per peak**)
  → "review standard completion". Three of those gates re-asked the same question in a different
  component.
- **Silence during work.** Accepting a draft greyed the button for ~30–60 s (re-hashing the `.D`
  files, writing revision snapshots) with no progress and no result. It read as a broken app.
- **Wrong turn after success.** After a successful accept nothing advanced: the page stayed on the
  attachment form (the measurement id lived only in conversation working values, which a settled
  task drops), so the scientist scrolled up and re-clicked Review — into a policy refusal
  (`Choose a successful integration…`) caused by the ordering, not by their mistake.
- **The plot disappeared.** The chromatogram existed only on the attachment board. It vanished
  exactly when peak matching started.
- **Two naming homes.** A library assignment table on one board and a per-peak ontology editor on
  another, neither aware of what the other had.
- **No next step.** After "standard reviewed" there was no path to comparing a sample — the actual
  question the standard exists to answer.

None of this was scientific rigor. It was internal ceremony leaking onto the bench.

---

## 2. What was deliberately kept

Every simplification preserved the invariants that make the data trustworthy:

- **Compile before anything is written.** Every write still passes `POST /drafts/compile`
  (Ajv + policy + `canAccept`) and then `POST /drafts/accept`. Nothing bypasses the compiler.
- **Provenance pinned.** Method revisions, peak artifacts, acquisition packages and source
  documents are pinned and re-verified; a changed source still refuses.
- **No invented facts.** No automatic solvent region, no default threshold presented as a finding,
  no elution order inferred from a certificate's line order, no zero for a component that could not
  be determined.
- **Unknown ≠ zero.** C4:0 under solvent interference is a retained row marked *not determined*, not
  a zero-concentration measurement.
- **AI proposes, the scientist disposes.** AI-delivered intents still arrive as review cards;
  only the scientist's *own* clicks stopped asking a second UI for permission.

---

## 3. The simplification rules we settled on

1. **One explicit action per scientist decision.** A decision is a click on the board that shows
   the consequence. Attach = one accept. Integrate = one click that compiles, accepts and runs.
   Name + finish = one save.
2. **The compile/accept boundary belongs at record commits, not at every internal step.** Looking at
   a trace, dragging a solvent boundary, or sorting peaks writes nothing, so nothing about it should
   be reviewed as a document.
3. **The current board derives its state from records, never from a local receipt.** Reload must
   land where the records say you are. (A save receipt that a reload forgets is not state.)
4. **Never hide the plot mid-task.** The chromatogram is present at every step of the standard
   review, before and after integration.
5. **Say what happened and what is next.** Progress during long saves; a receipt after; the next
   board reachable from the one you are on.
6. **Declared data over hardcoded defaults.** Solvent regions and thresholds are declared per
   analysis; a library may carry a *suggested* starting threshold with a reason, applied only on an
   explicit click.

---

## 4. Before → after

| Decision | Before | After |
|---|---|---|
| Attach acquisition | compile → card → accept (silent 30–60 s) | one card, with a progress banner; receipt advances the board |
| View the trace | only on the attachment board | always: live preview, then the measured trace |
| Integrate | settings card → accept → *separate* Run button | **"Integrate this standard — runs the peak integrator"**: one click, progress, results |
| Solvent region | declared on one board, **not passed to the engine** | carried into `timed_events`; shown as *"Solvent exclusions carried into this integration: 1.79 min"* |
| Name peaks | one draft+accept **per peak**, on a different board | one matching table (library dropdown per peak, `Apply declared order`) → **one save** |
| Finish the standard | separate fifth gate | folded into the same save |
| After saving | nothing | receipt (names · method revision · reviewed) + **Compare a sample** |
| Compare to a sample | did not exist | stacked standard/sample figure, shared time axis, matched table |
| Empty page state | "Review before saving…" | *"No integration has been run… latest integration failed/queued"* with the run id |

---

## 5. Bugs the simplification exposed (all scientific, not cosmetic)

Making the workflow legible exposed defects that the ceremony had been hiding:

1. **Area-reject units.** ChemStation's Area Reject is `pA·s`; the engine parameter is `pA·min`.
   Passing `100` unchanged made the threshold 6 000 pA·s and collapsed 36 FAME peaks to 5.
2. **Prominence floor scaled by the largest peak in the window.** One solvent front inside the
   analysis window raised the detection floor to ~253 pA and silently dropped the 200–600 pA
   analyte peaks. The board now prints the floor and names the visible peaks it suppressed.
3. **Solvent exclusion never reached the engine** (see above) — 10 peaks instead of 33.
4. **`analysis.standard` was undeclared** in the `gc-method` schema, so the first identification save
   failed validation entirely.
5. **The "method changed after integration" guard** stripped only `compound_assignments`, so naming
   a peak invalidated the method it was naming against.
6. **Assignments were not anchored to the producing artifact**, and the folded completion carried no
   reviewed-draft identity (`NaN` revision).

Each one now has a regression test.

---

## 6. The workflow as it stands

```
Attach ──► Integrate ──► Match peaks ──► Save (one) ──► Compare a sample
```

1. **Attach** — pick the *standard's* `.D` folder and its `.M` method; the live chromatogram,
   solvent exclusion, detection floor and candidate peaks appear before anything is committed.
2. **Integrate** — one click compiles + accepts + runs the pinned integration with those settings.
3. **Match** — the measured peak table with the declared library's components (`C10:0 · Methyl
   decanoate`, CAS and certified fraction in the tooltip); unmatched and *not determined* rows stay
   visible.
4. **Save** — one accepted save writes every name, anchors each to its measured retention time and
   peak artifact, and marks the standard reviewed.
5. **Compare a sample** — stacked standard/sample chromatograms on one shared time axis (one zoom
   for both), matched peaks with ΔRT, standard/sample area ratio, share of matched FAME area and
   share of total sample area — with each denominator printed, and a sample-specific minimum peak
   area so faint minor constituents are not filtered out.

---

## 7. Follow-up status

- **Saved comparisons and exports — implemented.** GC Analysis publishes versioned
  comparisons and reports with CSV, JSON and printable HTML; the quick preview is unsaved.
- **Controller routing and journey boards — implemented.** “Compare multiple samples”
  uses the shared native transition. The six GC Analysis milestones open their actual
  active or historical boards, including after reporting.
- **Co-eluting groups — implemented for combined areas.** One measured group peak is
  one matrix/report row. Standard members and declared fractions remain provenance;
  sample member amounts stay undetermined.
- **Calibration and mass basis — separate scope.** Absolute quantities require certified
  stock concentration, lot, dilution and the FAME→fatty-acid conversion.
- **Long-save performance — separate optimisation.** Acceptance and exports verify
  original source bytes. Current workflow qualification includes these waits.
- **Engine v3 — proposed separately.** It is not a prerequisite for multi-sample comparison;
  existing results retain their pinned producing engine and parameters.

---

## 8. Verification

- `app/src/run/gc` — 175/177 (the two failures are a pre-existing `GcEvidenceRunPage.route.test.tsx`
  harness issue, unrelated).
- `server` analysis/schema suites — 217 passing, including the folded-save contract
  (`identify-gc-standard` with `complete`) and the declared-library checks.
- Live checks on the scientist's own data: integration with the carried exclusion produced 33 peaks
  (vs 10 without); naming saved 33 identities with method revision receipt; the comparison board
  matched them against a sample `.D` end-to-end.
