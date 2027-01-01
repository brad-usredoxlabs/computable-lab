# GC peak groups — one measured peak, several declared compounds

**Date:** 2026-11-22
**Status:** implemented for standard review and combined-area multi-sample comparisons/reports (updated 2026-11-26)
**Read with:** `computable-lab-principles.md` (§1 context, §5 vocabularies, §9 never hardcode),
`gc-fid-workflow-simplification.md`, `journey-component-contract.md`

---

## 1. The scientific situation

Two components co-elute so completely that the integrator returns **one** peak with **no visible
valley** (e.g. C23:0 and C24:1 at ~53 min, or the two C20:3 isomers). The scientist knows both are
present — from the certified mix, from a co-injection, from the expected composition — but the trace
cannot separate them.

Two wrong answers, one right one:

| Answer | Why it is wrong / right |
|---|---|
| Split the peak at an invented boundary and give each half an area | Fabricates a boundary, a **second retention time**, and two areas that were never measured. Indistinguishable later from a real shoulder split |
| Report one compound and ignore the other | Loses a compound the scientist knows is there; falsifies composition |
| **Declare a group: one peak, N compounds, with an explicit allocation basis** | Keeps the measurement intact; records the interpretation with provenance; apportions only when a basis exists |

A **split** still exists for the case it describes: a visible shoulder, where two integration *regions*
are real even if the compounds are not resolved.

---

## 2. Decision rule (the one the UI states)

> Is there a place on the trace where these separate? — **Yes: Split** (two regions).
> **No: Group** (one peak, several names).
> Do you have a declared basis for the ratio? — **Yes: declared-fraction** (amounts derived).
> **No: unresolved** (no per-compound amounts).

---

## 3. Record shape

A group is **one assignment entry** on the working method (`gc-method.analysis.compound_assignments[]`),
with `group` in place of `compound_ref`:

```yaml
label: "C23:0 + C24:1 (co-eluting)"     # display label; default = members joined
expected_rt_min: 53.65                   # the MEASURED apex of the single peak
rt_window_min: 0.15
assignment_state: verified               # verified | provisional (unchanged)
group:
  id: GRP-<content hash>                 # stable identity of this group
  basis: unresolved | declared-fraction
  members:
    - compound_ref: { kind: ontology, id: FAME-LOCAL:methyl-tricosanoate-n23, namespace: FAME-LOCAL, label: "Methyl tricosanoate — C23:0" }
      declared_fraction: 0.5             # ONLY when basis = declared-fraction
    - compound_ref: { ... }
      declared_fraction: 0.5
provenance: { entered_by, recorded_at, source_run_ref, source_peak_label, source_peak_artifact_ref }
```

Invariants enforced at intake (named refusals, never silent repair):

1. `members.length >= 2`.
2. `basis: unresolved` → **no** member carries `declared_fraction`.
3. `basis: declared-fraction` → **every** member carries one, each `> 0`, summing to `1` (±1e-6).
4. A group is anchored to **one measured peak**: its `expected_rt_min` and `source_peak_label` come from
   that peak's row (as every assignment does). It never carries more than one retention time.
5. An assignment carries **either** `compound_ref` **or** `group`, never both, never neither.

### What a group deliberately does not do

- It does not create integration regions, a second RT, or two rows in the peak table.
- It does not apportion area unless `basis: declared-fraction`, and then the per-compound areas are
  **derived** (`group area × declared_fraction`) — never presented as measured.
- It does not imply chemical resolution: reports label it *co-eluting*.

---

## 4. Consumption

- **Review table**: the group appears as one row; its identity cell shows the group label; the row
  tooltip lists members and the basis. Pending groups are visible before saving.
- **Save**: one `identify-gc-standard` intent carries the group entry as written. Nothing else changes.
- **Comparison / reports:** matching happens at the **group level** (one measured RT and one
  explicitly reviewed sample peak). The combined measured area participates once in the within-sample
  denominator. Frozen group members and the standard's declared basis survive saving, reopening,
  CSV, JSON and printable HTML. Missing, competing or saturated matches remain unresolved.
- **Allocation scope:** the standard's declared fractions describe the standard, not a sample.
  Multi-sample comparisons do not calculate individual member amounts, even when the standard
  carries `declared-fraction`. A future allocation feature requires a separate reviewed sample-specific
  basis, derived-value provenance and denominator rules. It is not part of this combined-area workflow.
- Old accepted comparisons/reports keep their recorded values and metadata. New functionality never
  recalculates or promotes an old unresolved group result.

---

## 5. Non-goals for this slice

- No group editing after save beyond the ordinary "Save name changes" path.
- No automatic fraction suggestion (no inference from peak shape or library order).
- No deconvolution and no claim that a group is resolved.
