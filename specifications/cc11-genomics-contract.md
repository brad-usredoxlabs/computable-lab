# CC-11 genomics adoption contract

Date: 2026-11-22. Baseline: `5e851ccd13217324237104fc732f6af986c613e9`.
Status: CC-11a audit and CC-11b–f native adoption are implemented and verified for the located acceptance sources. The original DNA wording gap remains assigned to CC-16. The machine-readable inventory is
[cc11-genomics-audit.yaml](cc11-genomics-audit.yaml).

The later [Genomics Stage 1 contracts](genomics-component-contracts.md) replace the
single-project filing restrictions below with optional filing and explicit reuse
of authorized source revisions. They retain the scientific computation and
provenance requirements. Strict component-profile adoption remains a separate
delivery from the historical CC-11 qualification.

## Acceptance sources and scope

The located oligo acceptance contract is [oligo-placement.md](oligo-placement.md).
The longer vignette is section 6, “Sequences → alignment → discriminatory regions
→ primers → specificity”, of the November 16 architecture map at
`/mnt/vast/home/brad/git/computable-lab/.hermes/plans/2026-11-16-journey-architecture-map-and-integration-next-steps.md`.
Source fingerprints are in the audit. CC-10's located upstream contract remains
[project-sequence-alignment.md](project-sequence-alignment.md).

These sources establish the known work: retain retrieved sequences, select a
comparison set, align it, inspect conservation/differences, select source regions,
design and review primers/probes, and assess specificity against an explicit
comparison set. The separately mentioned original DNA utterance or
`journey-architect.md` remains unlocated after tracked-path checks in the six
known checkouts and a bounded source-directory inventory. Preserve the existing
`original-dna-prompt` corpus gap. Its absence does not prevent auditing these
located contracts, and this audit does not recover or paraphrase missing wording.

## Requirements

| ID | Required behavior |
| --- | --- |
| S1 | Use successful saved alignments and immutable sequence, oligo, endpoint, method and artifact revisions. |
| S2 | Compare readable oligos/project DNA on a fixed backbone, preserving modifications, contextual roles, orientations, scores and all base mappings. |
| S3 | Record the human biological objective, target/comparator membership and the exact supported conservation/discrimination computation. |
| S4 | Save selected regions with alignment columns, per-source coordinates, strand, convention and source revision provenance. |
| S5 | A real design algorithm evaluates declared primer/probe constraints; saving supplied bases is a separate authoring operation. |
| S6 | Specificity findings name explicit comparator revisions, parameters, engines, output limits and the scope of any negative result. |
| S7 | Accepted scientific decisions are revisable through native owners; preserve history and manual work, and identify affected descendants precisely. |
| S8 | One action per scientific decision, visible artifacts, Journey Map navigation, durable parent/child state, typed native results and interruption recovery. |

## Existing owners and reuse decisions

| Work | Existing owner and boundary | Required adoption |
| --- | --- | --- |
| Source intake/alignment | `DnaAlignmentTaskService`, `AlignmentWorkspace`, `sequenceSources`, native ingestion/collection adapters, `SequenceService`, `AnalysisRunner`. CC-10 owns its delivered scope. | Consume verified alignment/result pins. The longer search vignette must also retain query, selected/rejected candidates and retrieval coverage; an accession import alone is not that search workflow. |
| Oligo placement | `OligoPlacementWorkspace`, `oligoPlacement`, `sequenceRuntime`, native `oligo-placement` FormDraft adapter and `OligoComparison`. Compile stages a queued run; explicit execution runs MAFFT fragments. | CC-11b adds task ownership, durable unfinished values/child intake, typed verified result and safe revision/recovery. Reuse the existing runner and viewer. |
| Conservation | Declaration/schema reader, `computeConservationIntervals`, `alignmentRowsFromSnapshot`, `planConservationIntervals`. These are pure helpers. CC-11c now wires `save_conservation_intervals` through `SequenceService` and native FormDraft review. | Registered calculations enforce their actual policies, pin artifact/run/declaration/source revisions, expose selected columns and retain exact source maps. Unsupported methods are refused. |
| Source intervals | `save_interval` saves a `sequence_interval` on a pinned source sequence with 1-based inclusive bounds. | It does not retain a selected alignment artifact/declaration or compare target/outgroup populations. CC-11c must supply that lineage and mapping validation. |
| Primer/oligo authoring | `create_oligo`, `save_oligo`, native `sequence-authoring`; `save_assay` pins oligos and a reference collection. | CC-11d now adds qualified Primer3 computation and an exact source/region/run/artifact/candidate/oligo/assay chain. Specificity adoption remains CC-11e. |
| Specificity | `run_blastn`, `run_virtual_pcr`, `sequenceRuntime`, `sequenceEngine`, `AnalysisRunner`. Frozen inputs and endpoint revisions already exist. | CC-11e binds assay roles, explicit comparator scope, source coordinates and saved findings to the same task. BLAST currently builds a temporary database from the supplied references; it does not search every public database. |
| Interpretation | `SequenceService.interpret` rejects using a sequence prediction as an observed measurement. | Retain this layer distinction. Successful computation is not evidence of experimental binding, amplification or assay performance. |

CC-11b installs `oligo-comparison` and its `oligo-intake` child; `genomics-design`
remains `implemented: false`. The comparison reuses native review, authoring,
MAFFT execution and artifact viewers. It retains the original task, server-owned
unfinished fields and frozen scientific sources. The scientist uses one Run or
Save; AI proposals remain inspectable before adoption. Saved comparisons support
read-only inspection and explicit revision under the same task, preserving prior
results. This bounded revision does not implement region/design/specificity
dependency invalidation. Evidence and limits are recorded in
`test-prompts/conversation-controller-cc11b-20261122.md`.

A schema variant, helper, native screen, configured executable and controller
component are separate availability facts. CC-11a's baseline findings remain
historical; current adoption evidence is tracked separately in the audit.

## Historical CC-11a findings and CC-11c resolution

At the CC-11a baseline, the conservation code computed pooled modal base agreement using a
weighted row denominator. It accepted arbitrary metric/numerator descriptions
and copied their labels into results. A synthetic alignment of `AAAA` and `AATA`
has three all-identical columns out of four (0.75), but a declaration naming that
metric returned 0.875. The existing fixture also labels an uncertainty method as
jackknife while asserting the implemented `sqrt(p*(1-p)/n)` expression.

Other observed gaps: metric denominator alternatives are not dispatched;
`impute` is schema-valid without an imputation implementation; changing the
uncertainty method label does not change its computation; `zero_based` relabels
the existing 1-based coordinate values; the snapshot reader accepts a fractional,
short coordinate map; and the pure compute accepts non-integer region bounds.
These are audit findings, not approved scientific behavior. CC-11c must restrict
unsupported declarations or implement and independently verify them before
publishing results. Preserve the useful supported-policy and mapping tests.

At that baseline the declaration could name `taxon_discrimination`, but the helper had no
explicit target/outgroup binding and computes the same pooled statistic. A
conservation score cannot establish discrimination. Define and record the actual
group comparison and its denominator, ambiguity, sampling and coverage policies.

The pure interval output identifies a declaration and the string
`alignment.coordinateMap`, but not an immutable producing alignment artifact.
Its deterministic ID excludes the artifact revision and coordinate map. The
native owner must reconcile record identity and provenance, including how a
changed artifact/policy creates a new scientific revision. Do not add a second
interval store or silently overwrite a conflicting result.

The architecture map references historical conservation wiring commits
`eaeb112d09a790ad80e15c905b8e55ded7646c16` and
`7453abef4a8a4beb836da2191d5ec42695ea86b5`. Neither object nor its referenced
lane report is available in this checkout/session. CC-11c checked both objects and all-ref history, recovered the earlier service acceptance tests from `6c975ffaf`, and reused the present declaration, compute, snapshot and persistence helpers. No unavailable implementation was assumed or cherry-picked.

## Scientific handoffs and completion criteria

### CC-11b: fixed-backbone oligo comparison

Inputs are the original study/objective, a successful saved MAFFT alignment,
its immutable backbone artifact (including a storage-backed data pin), readable
oligo/sequence revisions, explicit `primer` or `probe` roles, and the selected
endpoint/scoring policy. Plain sequence candidates retain the existing project
scope; reusable oligo specifications retain their readable-library scope.
Chemical modifications remain attached to the oligo and are displayed; the
placement scorer evaluates sequence bases, not modification thermodynamics.

The native MAFFT path uses both supplied and reverse-complement orientations,
`--addfragments --keeplength --mapout`, and the frozen scoring policy. Verify every
backbone row/column, every original query base including unmapped bases, both
orientation scores, explicit ties and no-placement results. A placement role
`primer` is not an assay's `forward_primer` or `reverse_primer` assignment.

Completion requires a succeeded native run, verified comparison artifact, frozen
method/endpoint/algorithm identity, pinned oligo and backbone inputs, score/base
maps and a result returned to the original task. A queued run or browser success
flag cannot complete the step. Restore an existing accepted/queued/running attempt
after interruption; do not blindly rerun it. Missing oligos open a child intake
that retains parent selection, roles, label, parameters and pending review.

### CC-11c: conservation, discrimination and saved regions

Inputs are the verified alignment artifact and row revisions, explicit human
objective and group memberships, supported versioned metric/gap/ambiguity/coverage/
uncertainty policies, and integer 1-based inclusive alignment regions. Accept
rows only from the pinned artifact; validate maps against each pinned sequence.
Refuse unsupported metrics or policies with a specific explanation.

Completion requires readable saved outputs naming the producing alignment/run,
artifact revision/content identity, declaration version, group memberships,
numeric result or explicit unresolved state, denominator, coverage and uncertainty.
Selected regions additionally retain source-sequence revisions, strand/convention,
exact mapped positions and the reviewed decision. An all-gap row has unresolved
source positions. A bounding interval must not conceal unmapped/discontinuous
bases. Conservation alone makes no primer-suitability claim.

CC-11c implements `conservation-regions-v1` through `sequence-regions`, using
one native Save and the shared Journey Map. An accepted workstate proposal opens
the pinned alignment; the scientist chooses groups, calculation, coverage and
columns. Unfinished values, notes and searches live in the original server task.
Saved inspection is read-only; explicit revision appends another decision.

The registered methods are `identical_columns_v1` (exact identical unambiguous
columns), `modal_agreement_v1` (maximum weighted base mass, distributing each
IUPAC symbol uniformly over its possibilities), and
`target_outgroup_separation_v1` (`max_b p_target(b) * (1-p_outgroup(b))`). These
are distinct statistics. Gaps either exclude a column or contribute zero mass
while retaining its denominator. Unique-taxon weighting requires explicit
NCBITaxon assignments; it is not inferred from labels. No observed outgroup
bases means unresolved separation, never evidence of absence. All-gap or
below-threshold regions remain unresolved. `column_standard_error_v1` is the
sample standard deviation of observed scorable column scores divided by the
square root of their count, unresolved with fewer than two columns. It describes
column variation, not biological replication or experimental confidence.
Arbitrary numerator/denominator labels, imputation, jackknife and coordinate
relabelling are refused.

Native append-only declaration, interval and region-set records retain exact
artifact revision/content hash, producing run, row revisions, group assignment,
full per-base source positions, null gaps, strand and discontinuous segments.
Each mapped nucleotide is checked against its pinned source. A revised region
set records supersession and an immutable dependency review of readable native
records reachable through exact structured revision references. It neither
rewrites descendants nor discards manual chemistry. Label-only changes reuse
scientific intervals and produce no scientific dependency review.

Source search uses the existing nucleotide tool and native `sequence-search`
review. It freezes the query, filters, raw response/hash, accession versions,
provider total or unknown total and truncation. Reviewed selections/rejections
belong to the saved objective; unreviewed candidates stay unreviewed. A selected
accession must already be in the alignment. New sources require intake and a new
alignment. This evidence is bounded source acquisition, not specificity against
all public sequences. Receipt: `test-prompts/conversation-controller-cc11c-20261122.md`.

### CC-11d: design and region-to-assay carry

Inputs include saved region/source references, intended target/comparator scope,
explicit forward/reverse/probe roles, algorithm/version and supported constraints.
Declare which length, product size, thermodynamic/chemistry, degeneracy,
secondary-structure and exclusion constraints the algorithm actually evaluates.
Missing or unsupported consequential criteria remain visible. Constraint values
and acceptance thresholds are supplied/reviewed in the native design step; this
audit supplies no numerical defaults or invented suitable pair.

Completion requires actual generated candidates and their evaluated criteria,
failed/unresolved criteria, source mappings and algorithm provenance. Saving
chosen candidates and an assay creates native sequence/oligo/assay records with
an inspectable design lineage. Preserve manually supplied candidates as authored
inputs; never relabel them algorithm-designed. Keep chemical modifications and
readout roles, and do not infer experimental performance from design rank.

CC-11d implements this boundary using upstream **Primer3 2.6.1**, adapter
`primer3-regions-v1`, a pinned local executable digest and a recursively hashed
thermodynamic parameter bundle. The full upstream regression suite passes.
`--default_version=2 --strict_tags -D` retains effective engine defaults alongside
reviewed Boulder input and output. Example settings require an explicit native
button and remain editable. Supported constraints include primer/internal length,
Tm, GC, homopolymers, self/hairpin and pair thermodynamic limits, product size,
pair Tm difference, GC clamp/end stability, exclusions and declared reaction
concentrations. The scope excludes degenerate/modified-base thermodynamics,
whole-template mispriming, off-target specificity and experimental performance.
The engine and profile are bounded implementations, not a validated assay claim.

The reference is an explicit DNA target from a saved region decision. Binding
windows are within the chosen mapped interval or explicitly reviewed flanks;
probe sites remain internal. Output bases, reverse-complement orientation, full
1-based source/alignment maps, GC and product endpoints are independently checked.
Known target mismatches fail; ambiguous/gapped binding sites remain unresolved.
This is homologous-site comparison of supplied rows, not an off-target search.
Generated pairs and checked supplied bases have distinct recorded origins.

Native **Run design** prepares and executes the existing AnalysisRunner; it does
not complete the task. Candidate selection and the existing readout are explicit.
Native **Save assay** accepts only an eligible pair from the current verified run,
then saves immutable candidate/decision provenance and ordinary native sequences,
oligos, assay and exact comparator collection. Reporter/quencher/internal chemistry
and contextual roles survive save. The saved checkpoint prepares pinned inputs
for specificity without executing it. Read-only inspection verifies saved evidence;
explicit revision appends a superseding decision. Annotation/chemistry-only changes
reuse the computation. Scientific input changes require an explicit new Run.
Accepted queued/succeeded work is reconciled after interruption; inspection never
starts a queued run or accepts unfinished review.

Receipt: `test-prompts/conversation-controller-cc11d-20261122.md`. Upstream primary
references: [Primer3 manual](https://primer3.org/manual.html) and
[2.6.1 release](https://github.com/primer3-org/primer3/releases/tag/v2.6.1).

### CC-11e: bounded specificity evidence

Inputs are pinned candidate/assay sequences, explicit forward/reverse/probe
bindings, and a human-selected comparator collection/database snapshot including
membership/version, coverage and exclusions. Retain the relationship to the
target/outgroup objective; a background comparator set need not equal the
discrimination groups. Queries, subjects, alphabet/topology and endpoint/binary
identities remain pinned.

BLAST declares task, e-value and maximum hits and records query/subject endpoints,
orientation and hit coverage. Virtual PCR declares minimum/maximum product size,
mismatch tolerance, exact 3-prime rule and maximum products; the existing engine
reports strand, circular-origin wrapping, oriented binding sites and optional
exact internal probe sites. Its current product-limit behavior is an explicit
refusal rather than silent truncation. Preserve raw hit and product coordinates.

Completion requires succeeded selected native runs and readable result artifacts
with their exact scope/parameters, per-target outcomes and hit/product limits.
An empty hit list means no reported hits in that searched scope under those
settings, not universal specificity. Unsearched/missing members and capped or
failed searches remain unresolved. Assay interpretation stays computational.

CC-11e implements this boundary as `sequence-specificity`, starting from a
saved CC-11d design/assay decision. Its native `prepare_specificity` freezes an
append-only scope with the original candidate/assay/region refs, exact selected
comparator collection, included/excluded member revisions and reasons, accession,
source URL, length, topology and residue digest. The biological target/outgroup
objective remains attached; additional sources are explicit background. Missing
original revisions remain unsearched even if a newer revision of the same source
is selected. External databases remain explicitly not searched. Retained upstream
source-search snapshot refs/dispositions carry forward; importing a sequence never
establishes exhaustive public coverage.

One **Run selected checks** compiles/accepts native preparation and executes the
selected existing AnalysisRunner jobs. BLAST 2.17.0 pins both blastn/makeblastdb,
uses explicit task/e-value/subject limit/DUST settings and retains complete format
7 reports, per-query counts, aligned bases, original descending endpoints and
actual arguments. Empty stdout is refused. A reached subject cap makes absent
subjects unresolved; ambiguity also limits negative interpretation. BLAST searches
references as stored linear representations; origin-spanning circular alignments
are not reconstructed by this local alignment profile. Native virtual PCR 1.0.0
preserves oriented original primer sites, circular wrapping, mismatches, product
versus template bases and exact internal probe sites; product-limit overflow
remains a failed check. These computations model sequences, not chemical labels
or experimental performance.

One **Save findings** requires every selected check to have succeeded with readable
native output in the exact reviewed scope. It appends a pinned specificity decision
with original assay chemistry/readout lineage, scope and run/artifact/data refs.
Capped/ambiguous findings can be saved as qualified evidence, not universal negative
claims. Unsaved choices and notes survive device/restart recovery. Accepted queued
jobs resume explicitly; succeeded jobs are reused; uncertain execution refuses
blind replay. Saved inspection verifies raw BLAST evidence and local PCR product
coordinates without submitting jobs or rescanning references. Explicit revision
appends a new decision; metadata-only changes reuse computation. Changed comparator
or search settings require explicit new computation and preserve earlier results.

Receipt: `test-prompts/conversation-controller-cc11e-20261122.md`. Primary references:
[NCBI BLAST command-line manual](https://www.ncbi.nlm.nih.gov/books/NBK279690/),
[format 7 and reporting limits](https://www.ncbi.nlm.nih.gov/books/NBK569862/), and
[official 2.17.0 distribution](https://ftp.ncbi.nlm.nih.gov/blast/executables/blast%2B/2.17.0/).

## Coordinate and revision rules

Alignment columns, source-sequence positions and original oligo positions are
different coordinate spaces. Current alignment maps and native intervals use
1-based inclusive coordinates. Null alignment-map entries represent gaps, and
unmapped query bases remain explicit. Reverse-complement oligo positions refer
back to the original supplied 5′→3′ sequence. Carry orientation and both 5′/3′
endpoints; never infer a source coordinate from a displayed column number.
Retain descending BLAST subject endpoints and circular PCR wrapping with their
strand/topology rather than sorting away their meaning. A different declared
convention requires validated conversion or refusal, not a changed label.

| Revision | Preserve | Needs review or a new computation |
| --- | --- | --- |
| Display name or non-scientific note | Existing scientific results and pins | Display/provenance update; do not rerun engines merely for a label. |
| Oligo bases, modifications or contextual role | Prior comparison/assay versions, other selections and manual notes | Actual affected placement/design/specificity dependencies; do not change the backbone. |
| Alignment rows, mapping or producing algorithm | Old alignment and all derived results | Coordinate-dependent comparisons/regions/designs; restore annotations where still valid and expose conflicts. |
| Biological groups, metric policy or selected region | Previous region decisions, candidates and manual edits | Dependent region/design decisions; retain results until explicit review establishes reuse or recomputation. |
| Assay pair/probe or design constraints | Old designs and independent results | Linked candidates and specificity jobs that used those inputs. |
| Specificity comparator membership or search settings | Alignment, regions and unchanged candidate sequences | The affected specificity searches/interpretations. |

Persist working drafts independently from append-only scientific checkpoints.
Completion does not permanently close scientific decisions. Inspection never
changes task current position, accepts a draft or executes an engine. Native
revision commands must reopen/branch a completed decision under the original
objective, with concurrency/source checks and durable identities. The shared
Journey Map currently provides inspection/navigation and is not that revision
command or a universal invalidation scheduler. CC-11b–f own those connections.

## UI and final proof

Apply [the GC simplification memo](gc-fid-workflow-simplification.md) and
[Journey Map](journey-map.md). Keep the alignment and base/coordinate evidence
visible while selecting oligos/regions. Use short scientific milestone names:
choose oligos → run comparison → inspect results; select question/regions → save
regions; set design criteria → design → save selected assay; choose comparators →
run the named specificity tools → inspect findings. Intake appears as a retained
child branch. The actual current and viewed milestones stay independent.

A scientist-authored Save compiles/accepts through the native owner in the same
gesture. A Run action states which engine(s) it invokes and records durable
execution intent; AI-authored changes remain inspectable before adoption. Show
progress, the saved receipt and the next useful action. Collapse secondary
metadata/advanced settings. No extra screen exists only to repeat acceptance of
the same decision. Support keyboard, 320px/390px, reload and device changes.

CC-11f must demonstrate the continuous workflow, scientific read-backs and native
engine evidence, child intake/return, stale/forbidden sources, lost save/execution
acknowledgements, failed/uncertain runs, competing edits, and revising earlier
accepted work after inspecting later samples/results. Preserve original context,
all saved history and unrelated manual work. A static audit or helper test does
not satisfy those workflow scenarios.


## CC-11f implementation and qualification

The original task now continues from its accepted native alignment through oligo comparison, regions, primer/probe design and bounded specificity. Contextual next decisions use the installed adapters, writers and AnalysisRunner. There is no separate monolithic `genomics-design` interaction. The combined Journey Map retains all scientific milestones, child intake, historical inspection and the separate current position. Native completion opens the most recently saved scientific receipt, including after an earlier revision finishes during later work.

Intake shares the retained-search owner with region review. The selected collection pins captured provider responses, query/coverage and explicit accession-version dispositions. Native admission refuses invented selections, unretained searches and rejected candidates without reasons. The pinned alignment collection carries that evidence into region and specificity decisions.

An explicit revision may pause a later pending form and restore its exact fields, chemistry and original pins afterward. Accepted decisions remain append-only. Exact structured consumed references determine affected descendants; explicit updates preserve manual fields, retain old runs in history, clear incompatible execution and require an explicit native Run. One unfinished descendant may also be updated explicitly. Name/annotation edits retain scientific execution. Read-only dependency inspection reports which later decisions have been updated; the immutable dependency review records what was affected at the earlier save.

The [CC-11f receipt](../test-prompts/conversation-controller-cc11f-20261122.md) qualifies the located workflow with actual MAFFT, Primer3, BLAST and native PCR, source/artifact read-backs, desktop/390px/320px, keyboard, cold contexts, restarts and lost responses. Source-provider inputs and the initial workspace proposal are deterministic fixtures. Public database availability and unrestricted model planning are not claimed. `located_workflow_verified` is separate from the unchanged audit baseline and full `workflow_verified`; GG-12 and full-corpus certification remain blocked under CC-16.
