# Conversation-owned GC comparison and quantification (CC-13)

The native `gc-analysis` interaction retains one run/thread, selected frozen
standard/sample integrations, matching decisions, reference fractions, calibration
facts, reviews and explicit engine attempts. It uses the existing gc-review
FormDraftService writer, AnalysisRunner, calibration_fit, quantification and shipped
analysis renderers. Preview/reject performs no scientific writes or computation.
Accepted queueing and explicit execution remain separate. Finishing records an
accepted analysis receipt on the sample measurement; reanalysis appends history.

Two quantity bases are distinct. A relative response profile uses reviewed
sample/standard area ratios and reference fractions, normalized over the selected
matched subset under explicit comparable-response/common-factor assumptions.
It is not absolute concentration or original-sample mass fraction. Calibrated
quantities require actual lot/certificate, stock/vial preparation, a reviewed
calibration model and declared sample factors/range. Single-level through-origin
calibration is explicitly provisional; it does not demonstrate linearity. Missing
facts, ambiguous matches, null/saturated areas and rejected out-of-range results
cannot establish a successful quantitative result. No biological claims are minted.

The source manual specifies the 20201024-RESTEK-RESTEK-H.D and
20201025-RESTEK-H-KERRYGOLD.D pair. Older RES35077/AOAC files cannot be substituted
based on their names. Recorded method names and selected instrument assets are
compared and retained; the scientist reviews compatibility and unmatched content.
An incomplete standard remains incomplete; do not force the count to 36 or blindly
name peaks by order. Standard preparation is currently undocumented for absolute
quantities; manual examples and SAMPLE.XML defaults are not facts about the vial.

Integration v2 bounds plateau membership to the measured peak window and uses
absolute distance from the apex; the legacy engine remains unchanged by default.
The original reader matches the independent instrument CDF export to floating-point
export precision. Explicit pA*s / pA*min threshold units normalize before queueing;
old 100 pA*min records are never silently reinterpreted. Agilent's 7890B Advanced
Operation Manual, table 42, specifies pA-sec for its data-system area units:
https://www.agilent.com/cs/library/usermanuals/public/G3430-90015.pdf

Analyzed derives from accepted, successful, source-pinned result receipts with
accessible artifacts and the declared interpretation. It remains separate from
actual experimental Executed and biological evidence. Failed reanalysis retains
the previous accepted result. Actual-context changes cannot reuse an old analysis
as evidence for a new execution. Archived history remains explicitly historical.
