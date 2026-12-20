# Observable-Bound Controls and Empirical QMS

**Status:** Canonical design specification (target architecture; implementation status per section noted explicitly).
**Authority:** Subordinate to [Foundational Principles](computable-lab-principles.md) (especially Principles 1–4, 6, 9, and 12) and [AI drafting and native projection](ai-drafting-and-ui-projection.md).

---

## 1. Core Thesis

In traditional labs, science lives in spreadsheets or an ELN while Quality Management lives in a separate binder of training matrices, SOP signoffs, and blank CAPA forms. The two never touch—so QMS degrades into paperwork theater while experimental controls degrade into bare labels (*“Well A1 = positive control”*).

In computable-lab, **a context-derived, observable-bound control is the bridge between science and QMS**:

```text
Event Graph (open-ended materials, standards, buffers, cells, primers, temps, times)
  + Observable (raw acquisition channel OR pinned AnalysisRun / AOA-* output + target/gate selector)
  + Biologist's Plain-English WHY (requirements & expected criteria)
        │
        ▼  [AI translates → Deterministic Compiler validates]
  Observable-Bound Control (Context + Context-Role + Observable Binding + Assertion)
        │
        ▼  [Measurement / Analysis lands]
  Verified Control Evidence (EVD-* evaluated on that exact observable)
        ├── PASS ──► Establishes run validity + feeds evidence-backed TRN- competency
        └── FAIL ──► Pinpoints broken Context / Observable / Calibration link
                     ├── POL-SANDBOX:   recorded as scientific evidence (zero friction)
                     ├── POL-TRACKED:   brief acknowledgement
                     └── POL-REGULATED: AI drafts Deviation pinned to exact REV- & event node
```

Better science automatically produces better QMS. No scientist should need to be a computer scientist—or fill out blank QMS forms—to record a real control across any instrument modality or satisfy the spirit of regulated provenance.

---

## 2. What a Control Actually Is (Modality-Agnostic Model)

The space of controls across biology and analytical chemistry is infinite—and **not plate-reader-centric**:

| Modality | Subject & Context | Observable (what is actually evaluated) | Example “pass” criteria |
|---|---|---|---|
| **Plate reader** | Plate wells + cells/enzymes/buffers/dye/temp | Raw acquisition channel (`Abs 620 nm`, `Fluo 644/665`, `Luminescence`) | Fold-change / delta vs. vehicle or blank on that channel |
| **Flow cytometry** | Tube/well + stained cells + compensation | **Derived gated population** from a pinned `analysis-run` / `AOA-*` (e.g., events matching `VSSC-H ≥ t1 ∧ B610-H ≥ t2 ∧ Y585-H ≥ t3` → count or % parent) | Gated event count / % within expected range vs. unstained/FMO control |
| **GC-FID / GC-MS** | Certified reference standard injection (e.g., Restek 35077 FAME mix) + method/column | **Peak table / compound-match artifact** from a pinned integration `analysis-run` / `AOA-*` | Expected standard peaks present, resolved, within RT/area criteria |
| **Multiplex qPCR** | Reaction well + primer/probe assay + template | **Derived `Cq` / melt metric** bound to `(molecular target sequence + fluorophore channel)` | Target A (FAM) `Cq` in range; Target B (HEX) undetected; IC (Cy5) present |

**Rule: never hardcode “what a positive control requires” or assume controls are scalar plate-reader wells.**

Every control has four universal parts:

1. **Subject & Observed Context (`CTX-*`, derived, open-ended):**
   Computed deterministically from the event graph for *any* subject—plate wells, a flow tube, a GC vial/injection, or a qPCR reaction—preserving the full material provenance hierarchy (`Concept ≠ Formulation ≠ Instance ≠ Aliquot ≠ Composition`) and conditions (buffers, temperatures, times, primers, reference standards).
2. **Observable Binding:**
   Names *what* the control validates, supporting two first-class forms:
   - **`raw-readout`:** a `measurement-context` (`MCTX-*`) + `readout_def_ref` (e.g., plate-reader Abs 620 nm or Fluo 644/665), carrying pinned equipment and `CAL-` calibration references.
   - **`analysis-artifact`:** a pinned `analysis-run` + `analysis-output-artifact` (`AOA-*`) + typed selector (e.g., flow cytometry gate/population ID, GC standard peak set, or multiplex qPCR `(target_ref, channel)`), leveraging Pillar D’s immutable analysis chain (`analysis-revision → analysis-run → AOA-*`).
   *Why observable binding is mandatory:* the same subject can simultaneously play different control roles on different observables (e.g., Channel 1 positive control vs. Channel 2 viability normalization; or in multiplex qPCR, positive control for Target A on FAM and negative control for Target B on HEX).
3. **Requirements & Rationale (`context-role` — the WHY):**
   The biologist’s plain-English explanation of what must be true for this control to work, linked to concrete elements in the `Context` (and flagging any missing element explicitly).
4. **Evaluation Criteria (`assertion` + declarative evaluator kind):**
   The expected behavior on that observable—evaluated by a modality-appropriate deterministic evaluator (`scalar-comparator`, `gated-population`, `standard-peak-set`, `multiplex-target-cq`, etc.), all emitting the **same** `EVD-*` record shape.

Existing schemas to build on: `schema/knowledge/{context-role,claim,assertion,evidence,analysis-run,analysis-output-artifact}.schema.yaml`, `schema/lab/{measurement-context,well-group,well-role-assignment}.schema.yaml`.

---

## 3. Low-Friction Authoring

Exposing five linked knowledge-layer forms to a biologist violates friction-first design. Authoring a control must stay fast on every surface while capturing full mechanistic provenance.

### 3.1 Native fast path (two clicks, zero AI required)
- **Plate / Event Editor:** Select wells (or a sample/vial) → **Mark as Control** → pick role (`Positive control`, `Negative control`, `Vehicle`, `Blank`, `Reference standard`), pick the **observable/channel** (auto-selected when only one exists), preview the auto-derived `Context`, and optionally add a one-line plain-English rationale.
- **Analytical surfaces (Flow, GC, qPCR):** Designate a standard injection, gated population, or multiplex target as a control directly on its native surface, binding the `analysis-run` / `AOA-*` observable without leaving the workflow.
- **Non-blocking gaps:** leaving expected criteria or rationale blank saves with an explicit unresolved gap (*“Control role recorded; expected criteria pending”*), resolvable later in review or when data lands.

### 3.2 Lab memory (one-click reuse)
Once a lab has defined a control pattern (e.g., `Enzyme A + blue dye + pH 7.4 + 37°C/30m` on `Abs 620 nm`, or `Restek 35077` on GC FAME method, or a 3-parameter flow gate), selecting a subject with a matching context/observable signature pre-fills the `Context-Role` and `Assertion` automatically.

### 3.3 AI as translator and gap-finder (Principle 12)
When the scientist explains a control in plain English (e.g., *“count events above threshold on VSSC-H, B610-H, and Y585-H”* or *“A1:A4 are positive for Target A on FAM and negative for Target B on HEX”*), the AI:
- reads the subject’s actual event graph, attached channels, and available analysis artifacts;
- maps each stated requirement onto concrete `Context` and `Observable` references;
- asks a targeted follow-up **only** when something is missing or ambiguous (e.g., missing incubation event, unselected channel, unpinned gating revision);
- submits a declarative proposal through the deterministic compiler for native review (Accept / Revise / Reject).

The AI never invents missing events, thresholds, or results, and never commits records without scientist acceptance.

---

## 4. Observable-Exact Control Evaluation

When a measurement or pinned analysis run lands:
1. Each control is evaluated strictly on its bound **Observable** (`raw-readout` or `analysis-artifact` + selector) by its registered deterministic evaluator.
2. Evaluation produces a versioned `evidence` record (`EVD-*`) referencing:
   - the derived `Context` (and exact material `REV-` pins),
   - the bound `Observable` (`MCTX-*` + `readout_def_ref` and/or `analysis-run` + `AOA-*`, including pinned `CAL-` refs),
   - quantitative summary metrics appropriate to the modality (e.g., fold-change/CV/`n`; gated event count/% parent; matched standard peaks/ΔRT; per-target `Cq`),
   - `assessment: supports | refutes | inconclusive` linked to `Assertion` (`supports` / `refutes` / `assesses`).
3. **Failed controls remain durable scientific evidence.** A failed control is never silently discarded; its context and observable graph pinpoint which requirement (expired aliquot, wrong passage, missing incubation, shifted gate/RT, drifted calibration) explains the failure.

---

## 5. Empirical QMS Driven by Control Evidence

Computable-lab’s QMS is a **declarative overlay** (`schema/core/lifecycles/*.lifecycle.yaml`, `server/src/lifecycle/`, `REV-` immutable snapshots, `SIG-` hash-chained e-signatures, `EVT-` append-only audit log, `BypassAudit`). Because every modality emits the same `CTX-*` + `EVD-*` records, the QMS layer stays **100% modality-agnostic**.

### 5.1 Evidence-backed competency (`training-record` / `competency-authorization`)
- **Problem with traditional training matrices:** a supervisor signing that *“Employee A read SOP-12”* proves little, and breaks down for in-house protocols (*who signs off that the protocol developer is competent?*).
- **Computable-lab model:**
  - `TRN-` / `competency-authorization` records MUST support linking directly to verified `RUN-` / `REV-` / passing control `EVD-*` records where the operator demonstrated real competence on the protocol/assay.
  - **Method-developer qualification:** a first-class `qualificationBasis: method-validation` allows a protocol’s author to bootstrap initial competency from empirical validation runs (passing controls, precision/reproducibility evidence) reviewed by an independent peer/QA signer under `POL-REGULATED`.
  - Under `POL-REGULATED`, a single lightweight e-signature attests to that empirical record—satisfying both prospective authorization and legal accountability without paperwork theater.

### 5.2 Policy-scaled friction (existing bundles)
- **`POL-SANDBOX`:** Exploratory research. Controls and evidence are recorded with zero QMS popups or blockers.
- **`POL-TRACKED`:** Failed controls, expired calibrations, or missing prerequisites prompt a brief, audited acknowledgement (`409 CONFIRMATION_REQUIRED`).
- **`POL-REGULATED`:** Hard controlled-use gates (`403 CONTROLLED_USE_BLOCKED`), independent review, e-signatures, and deviation capture on regulated failures.

### 5.3 AI-drafted Deviations / Investigations (zero blank QMS forms)
*Status: specified target (not yet shipped).*

When a regulated run hits a control failure, an expired `CAL-`/reagent, or a broken context requirement:
1. The scientist does **not** fill out a blank Deviation/CAPA form.
2. The AI reads the failed control’s `Context`, `Observable`, material provenance hierarchy, and `EVD-*`, and drafts a structured `deviation` record pinned to the exact `REV-` snapshot and event-graph node.
3. The draft passes through the deterministic compiler into a native review surface.
4. The scientist (and independent QA reviewer when required by lifecycle YAML) edits, accepts, and signs through the ordinary `SIG-` path.

### 5.4 Regulated Integrity Hardening
*Status: partially shipped; tighten the two items below before regulated use.*

1. **Disable `x-user-id` spoofing under `POL-REGULATED`:** `x-user-id` is a local development convenience only. Under `POL-REGULATED`, all governed reads/writes/run-starts MUST require a verified `x-cl-session` token (failing closed with `401`), matching the existing `/signatures` re-authentication boundary.
2. **Distinct e-signature meanings (21 CFR 11.50):** every governed transition requiring a signature MUST declare an explicit, distinct `signatureAction` meaning (e.g., `approved` for `in_review → approved` and `released_effective` for `approved → effective`, rather than reusing `approved` for both). Signed views and exports MUST display signer identity, timestamp, and signature meaning.

### 5.5 One-Click Auditor Packet
*Status: specified target (not yet shipped).*

A read-only export for any run, result, or controlled record producing both open YAML and human-readable Markdown containing:
- derived `Context`, observable-bound control definitions, and quantitative `EVD-*`;
- full material provenance (`Concept → Formulation → Instance → Aliquot`);
- instrument `CAL-` and evidence-backed operator `TRN-` / `competency-authorization` records;
- immutable `REV-` snapshots, hash-chained `SIG-` records (signer, timestamp, meaning), `EVT-` audit trail, and any linked `deviation` records.

---

## 6. Non-Negotiable Boundaries

1. **AI proposes and drafts; the deterministic compiler validates; the authenticated human accepts and signs.** Accepting an AI control proposal or AI-drafted deviation never grants a regulated signature or lifecycle transition.
2. **Never fabricate missing context, observables, or criteria.** Missing events, unpinned analyses, unknown channels, or absent comparators stay explicitly unresolved (`inconclusive`).
3. **Controls belong to `(Subject Context, Observable)`**—whether a raw channel or a derived analysis artifact—never to well coordinates alone.
4. **Exploratory work stays fast.** `POL-SANDBOX` never pays `POL-REGULATED` ceremony.
