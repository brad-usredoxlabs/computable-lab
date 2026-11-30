# Conversation-owned GC comparison and quantification (CC-13)

**Design policy update 2026-11-29:** [Biologist intent and surface design](biologist-intent-and-surface-design.md)
requires select standard/samples → inspect and refine actual chromatograms/tables
→ deliberate scientific Save, with applicable final review. Additional samples,
settings, exclusions and re-integration stay in the analyzer. Workspace layout,
collection persistence and engine preparation do not justify approval cards.
Phase 1 classifies the current operations and implements shared consent policy;
both GC owners remain `legacy-review` until their actual effects migrate. The
historical receipt/board descriptions below do not establish the target UX or
prove human review/signature. See the [implementation plan](scientist-first-analysis-implementation-plan-20261129.md).

**Coverage update 2026-11-26:** Stages 1–5 now provide the shared saved-standard
handoff, modern GC Standard Review, independent GC Analysis entry, mixed-source
sample collections, six active/historical boards, matching/matrices and pinned
reports/exports. Reuse an existing verified annotated standard even when pending
`review` is null. The default matrix uses selected compound areas within each
sample; sample peak naming, nominal standard fractions and calibration facts
are not required. The original pairwise response/calibration operations remain
separate optional workflows. Native workflow/math, real-runner and rendered-control
fixtures have distinct retained evidence in [Stage 4](framework-gc-stage-4-20261126.md).
Stage 5 passed the full live browser/model release campaign and enforces shared gate
requirements; component installation alone is not whole-release qualification. Retained
proof applies to its exact source fingerprint; later combined GC changes require a new campaign.

Stage B adds the versioned handoff between **GC Standard Review** and **GC
Analysis**. Accepting `finish-gc-review` publishes a new
[`gc-annotated-standard`](../schema/knowledge/gc-annotated-standard.schema.yaml)
record, schema version 1, together with the existing measurement completion.
Its revision-pinned `annotatedStandardRef` is the reusable output. Preview,
rejection, browsing and restoration do not publish one, integrate data or migrate
old reviews. A historical completion without an annotated-standard output needs an explicit new
completion review to publish it. A completion that already carries a verified output
is reused even when there is no pending review; it is never republished for navigation. Each accepted completion is a distinct version;
acceptance retries reuse the same receipt and output.

The handoff freezes the exact reviewed compound IDs, labels, assignment states,
measured retention times, RT windows and provenance. It pins the measurement,
working method, acquisition, integration, analysis revision, producing engine,
accepted peak table and saved signal, including promoted artifact data references.
Effective integration parameters and producing-engine provenance remain attached.
Declared library content/revision, ordering assumptions, unavailable-component
reasons and unassigned measured peak numbers are retained when supplied. Missing
identity or quantity remains unknown. Coeluting groups retain their recorded
membership; this does not resolve their individual areas or enable automatic
per-compound comparison.

GC Analysis explicitly selects an accepted annotated standard. Selection binds
the corresponding standard measurement and integration and clears previous
matches/calibration selection. The UI and AI context use the frozen identities.
Later method caption edits and newer standard reviews do not change a selected
version. Comparison/calibration inputs and result lineage retain the handoff pin.
Source ACLs, receipt contents, output ownership and revisions are checked by the
native owner; source bytes are verified when selecting, compiling or executing.
The browser list checks saved metadata without rereading every acquisition folder
or loading every chromatogram. A changed or unreadable source blocks use instead
of substituting another standard. Direct old measurement/run inputs remain an
explicit legacy compatibility path with their original freshness checks.

The implemented workflow includes the typed handoff and selector, multi-sample intake,
matching, the selected-compound/group percentage matrix and export. The default percentage is each compound's area divided by the sum of selected
compound areas **within that sample**, times 100. It is distinct from the existing
relative-response calculation below. Samples support saved integrations and
original GC folders with explicit integration; the standard is an optional,
clearly marked reference column.

Stage C implements a **versioned sample collection** on GC Analysis. The
`save-gc-sample-collection` native operation accepts a pinned annotated standard,
collection name, and zero or more sample selections. Each selection is either a
readable measurement with an optional successful integration, or an original
folder identified by configured storage-device ID and directory key. Accepting the
review attaches new original acquisitions and publishes the collection through
FormDraftService; preview and rejection publish neither. It never runs integration.
An explicit revision can add/remove samples or select a different successful
result; previous accepted versions remain readable.

Each member pins its own measurement, working method, acquisition, source run,
and any explicitly selected successful integration and output artifacts. Saved
integrations from other readable runs retain their original source context. The
analysis run owns the collection; it does not become the experimental source of
those existing acquisitions. Repeated acquisition selections and inclusion of the
standard as a sample are refused. Original recorded acquisition methods and
required acquisition-asset hashes must agree with the standard. This verifies
recorded compatibility, not identity, calibration or biological comparability.
Integration engine revisions and rejection thresholds need not be identical;
each result keeps its own producing evidence.

The native table distinguishes membership state (`awaiting-integration` or
`ready`), queued/running/failed/succeeded attempts, and the selected integration.
A succeeded attempt remains unselected until an explicit collection review pins
it. Failed reanalysis retains earlier selected evidence. Opening, switching,
browsing folders, reading metadata and restoring a task never start an engine.
Source bytes and access are checked again for native use. Unavailable member
rows show diagnostics and can be explicitly removed in a new collection review.
Folder browsing reads directories without the standard-review live preview.

Selecting a collection member opens the existing native integration editor in
the same conversation. Per-source settings survive switching and restoration.
Existing selected integrations seed their own settings; an unintegrated member
starts from the annotated standard's integration settings with specimen-specific
manual split positions removed. These are starting settings for review, not a
claim of equivalent sample peak structure. Queueing requires acceptance and Run
is an explicit action. No successful-result substitution or automatic retry occurs.

GC Analysis is enrolled in Stage A's `native-ai-v1` profile. Its complete proposal
payload schemas and instructions live in the owner declaration, with no new
shared AI intent branch. `npm run qualify:component -- --id gc-analysis` runs the
mandatory shared and declared component suites. The separately run
`GcSampleCollectionIntegration.test.ts` exercises a synthetic chromatogram through
the real Python runner; neither check certifies instrument or scientific validity.
The model receives candidate source metadata, current collection membership and
selected-source evidence, without copying all sample chromatograms into context.

Stage D adds multi-sample matching and a versioned `gc-comparison` output. GC
Analysis inspects only the selected collection's accepted peak tables and frozen
standard identities. Unique candidates inside the standard's measured RT window
are suggestions for review. Multiple candidates and overlapping windows remain
unresolved. Each selected compound needs one explicit peak or unresolved decision
per sample; one sample peak cannot serve two compounds. An out-of-window manual
correction needs a reason. Co-eluting groups match at group level: one measured RT, one sample peak and one
combined-area row. Their frozen member identities and standard allocation basis travel
with comparison/report rows and exports. Neither unresolved nor declared-fraction
standard groups establish sample member identities, fractions or individual areas.
A standard ratio is provenance, never a sample allocation. Unknown group matches
remain unresolved and one peak cannot be reused for another compound or group. Library order, nominal fractions and certificate RTs do not supply
sample identities.

The matrix defaults to `selected_area_percent`: 100 × compound area / sum of all
selected compound areas **within the same sample**. Every selected area must be
finite, nonnegative and unsaturated, and the sum must be positive. Missing,
ambiguous, saturated or unusable selections leave that column's percentages null;
they never become zeros or silently shrink the denominator. A real measured zero
area stays zero when the other selected areas establish a positive denominator.
The field selector also exposes measured area, retention time, height and percent
of all accepted peak areas, with definitions and units declared in
`config/analysis/gc-comparison.yaml`. The all-accepted-area metric has its own
complete, usable denominator. The optional **Standard (reference)** column uses
its own areas and never normalizes sample columns.

`save-gc-comparison` records the selected standard peaks, per-sample decisions,
notes, exact collection/standard pins, metric definitions, calculation evidence
hash and computed matrix through native review/acceptance. Inspection, preview,
rejection, metric switching and reopening do not integrate or publish results.
Acceptance checks source access, acquisition bytes, successful integration
ownership, frozen source revisions and the observed table evidence again. Retries
reuse the receipt; revisions retain older results. The original analysis task
retains the chosen comparison, metric, reference-column visibility and draft
matches across reload. Selecting a different collection clears those source-bound
draft/result choices. Saving a comparison does not finish the overall task or
establish calibration, concentrations or experimental execution.

The component's schema-defined proposal uses the shared `native_proposal` path.
Read-only `inspect_gc_context` section `comparison` supplies the complete matrix
evidence on demand, without adding every chromatogram to the default AI context.
Portable proposal schemas preserve cross-document aliases before resolving local
references. The automated component qualification includes native math, source
changes, review restoration, AI/controller carry and UI metric/selection tests.
Stage E publishes a versioned `gc-analysis-report` through
`finish-gc-comparison`. The scientist chooses an accepted comparison, a declared
metric, reference-column visibility, a title and review notes. Native publication
copies the saved values without recalculating percentages, checking source
access, original bytes and exact comparison/collection/standard revisions again.
It records the metric definition and unit, denominator diagnostics, matching
states and an explicit `complete` or `partial` classification. Null values stay
null; real numeric zeros stay zero. A caller cannot certify a partial report as
complete. Unsaved comparison edits must be saved or discarded before reporting.

Acceptance completes the GC Analysis component with verified report and
report-revision outputs. The accepted result remains the read-only surface. An unfinished
producer keeps the outer task active; returning to its retained edits is explicit. Lost responses and reopening reuse the accepted receipt
and report; they never integrate or publish again. Legacy engine-backed
`finish-gc-analysis` retains its measurement, analysis-run and artifact evidence
requirements. Reporting completion is distinct from experimental execution.
Only a current, complete accepted report can establish the run's analytical
milestone. Accepted partial reports remain accessible without claiming complete
analysis, and later failed reanalysis does not replace the selected report.

Accepted reports offer actor-authorized CSV, JSON and printable HTML downloads
from GC Analysis, including after the conversation task has finished. Downloads
check pinned source metadata, access and bytes, return no-store attachments, and
perform no scientific writes. CSV contains exact saved numbers, explicit blank
unknowns, states, diagnostics, selected-area denominators, units and version
identities; textual spreadsheet formulas are neutralized. JSON retains the full
report, comparison, collection, annotated standard and frozen per-sample
integration parameters and producing-engine provenance. Printable HTML escapes
scientific labels and notes and includes the reporting scope and pinned source
identities. Printing to PDF uses the browser; no PDF computation service or
implicit calibration is introduced. Source drift blocks a current export and
leaves the accepted report record intact.

The declarative completion contract supports operation-specific `requiredFor`
output bindings, verified against the exact accepted native receipt. GC Analysis
declares `recovery.completedSurfaceFor: report` so completion retains its registered
surface for report downloads. These shared traits introduce no domain branch in
the AI orchestrator. The component qualification covers reporting math carry,
native completion/recovery, legacy output bindings, access/source failures and
export controls. Synthetic browser checks cover desktop, 390px and 320px layouts,
keyboard navigation and explicit downloads; they do not certify instrument or
biological performance.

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
