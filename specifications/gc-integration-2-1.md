# GC integration 2.1: resolved peaks and inspectable decisions

Status: implemented; qualification and deployment are recorded with the change. This is a focused correction to v2. The broader drift/noise-aware v3 proposal remains separate.

## Problem and scientific rule

Engines 1 and 2 apply expected-width spacing across every candidate in a timed segment. A smaller maximum can disappear beside a larger maximum even when the signal returns to baseline between them. Lowering a width rejection factor does not address that suppression; lowering expected width also changes width gates and baseline refinement.

Engine `ENG-PEAKINTEG-2-1`, version `2.1.0`, applies spacing only among maxima in the same connected region above the segment's detection floor. A sample at or below that floor separates regions. The floor remains `slope_sensitivity × (segment maximum signal − segment minimum baseline)`. Candidate ordering remains descending raw signal, with lower sample index breaking ties. This is resolution by an observed valley, not deconvolution or an inferred compound count.

The existing two-pass baseline refinement, timed events, equivalent-width/area/height gates, bounded plateau rule and scientist-declared splits remain in effect. Width rejection means `area_pa_min / height_pa`; it is not FWHM. An obvious feature rejected by an explicitly declared gate remains a candidate with an inspectable reason, rather than being treated as absent signal.

## Version and execution boundary

The new recipe is `config/analysis/gc-integration-v2-1.yaml`. Newly compiled integrations use it and pin the new engine. Existing analysis revisions, accepted results and engine 1/2 detection semantics remain unchanged. The shared pipeline has explicit per-call detector/decision hooks; absent hooks preserve its original calculations. The preview uses the same version as newly staged integrations.

Installing the change does not rerun an acquisition. The existing native compile, acceptance and execution action creates a new analysis. Historical identities remain bound to their producing integration and artifacts. New-engine notes describe future integrations rather than relabelling an existing result.

## Decision evidence

The new engine publishes `peak_decisions`, retaining final-pass local maxima, baseline-corrected heights, effective prominence/spacing settings and candidate decisions. Measured acceptance or width/area/height rejection includes native measurements, effective settings, boundaries and flags. Split-created windows remain distinct. Below-floor maxima remain recorded; they are not silently replaced by aggregate rejection counts.

Candidate statuses include `below_detection_floor`, `suppressed_spacing`, `candidate`, `integration_off` and `scientist_split`. Native measurement statuses include `accepted`, `rejected_width`, `rejected_area` and `rejected_height`. Candidate detection is not acceptance or chemical identification.

## AI evidence contract

`config/analysis/gc-engine-semantics.yaml` defines the mathematics, coupling and scope of the producing version's parameters. Unknown IDs or mismatched versions do not receive a guessed algorithm contract. Both standard review and sample comparison expose these definitions through the shared native context/inspection interface.

- `inspect_gc_graph` reads the complete selected graph as an explicitly aggregated signal/baseline min/max envelope and accepted markers.
- `explain_gc_peaks` supplies compact interval decisions, actual thresholds, blocking neighbours even outside the query interval, and saved measured decisions when available. Below-floor candidates are summarized explicitly; `includeBelowFloor: true` returns the complete interval list without a fixed row cap.
- `inspect_gc_trace` retains every saved sample within the requested interval at full resolution.

For old engines, a qualified replay can explain final detection against the saved baseline and producing settings. It cannot establish an unrecorded later rejection reason or predict a recomputed baseline. Inspection never runs an integrator, accepts an edit or writes scientific records. Selection/artifact pins, ownership, authorization and final-answer freshness checks apply to all three tools, including the decision artifact.

## Qualification

Synthetic truth covers separate peaks less than expected width apart, competing maxima without a resolving valley, plateaus and boundaries, explicit area rejection, recorded decisions and unchanged legacy calls. Server checks cover producing-version semantics, timed overrides, graph extrema, compact/full evidence, stale/forbidden reads, and zero scientific mutations.

The complete in-memory replay of `ANR-GC-FD5304C8EC2FD94DDAA0750F` first reproduces the old 35-peak table and baseline exactly. With the same settings, including 15 seconds after 40 minutes and the split at 44.907 minutes, version 2.1 returns 36 accepted peaks: all 35 previous retention times plus 42.8144208 minutes. The added peak has height 266.934 pA and area 16.11062 pA·min. The baseline is recomputed; the largest difference is 0.3271 pA. This fixture verifies the reported omission, not universal analytical-method validity or compound identification.

Private evidence: `/home/brad/.local/state/computable-gc-resolved-20261125/`. No original acquisition bytes or accepted scientific results are rewritten by this qualification.
