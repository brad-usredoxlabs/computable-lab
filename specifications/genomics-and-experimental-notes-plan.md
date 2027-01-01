# Genomics Components and Experimental Notes Implementation Plan

**Status:** Stages 1–4 implemented; Stages 5–8 remain planned. **Baseline:** `694bb4d08`, 2026-11-25. The stages below are new work, separate from the completed GC Analysis stages A–E.

Build independently usable genomics components around the existing scientific owners, then connect their reviewed outputs to materials, plate runs and assay validation. Add shared experimental notes to projects and runs as an early delivery. The complete workflow should preserve the distinction between a sequence definition, a physical oligo and evidence that an assay works for a particular purpose.

## Agreed behavior

- Collections and analyses default to the active project. Project association is optional, and authorized sources can be reused across projects without copying their scientific identity. Opening a run does not move its supporting analyses into the run.
- Sequences are digital scientific definitions. An oligo specification adds the exact sequence and chemistry. Ordering and receiving connect that specification to physical lots, stocks and aliquots.
- A primer's target and role belong to a particular assay configuration and intended use. The same oligo can participate in several assays with different evidence.
- Candidate assays can be used in experiments that test them. Experimental validation is not a prerequisite for conducting those experiments.
- Computational findings, experimental observations and reviewed conclusions remain distinguishable. Supporting, contradicting and inconclusive evidence all remain available.
- Runs retain the material, assay and evidence versions actually selected. Later changes create new versions and dependency reviews without rewriting earlier experiments.
- Every project and run has four optional free-text sections: Experimental Design, Experimental Conclusion, Deviations and Open Questions. Empty sections never block work.

## Existing implementation and remaining work

| Area | Existing foundation | Work in this plan |
|---|---|---|
| Component framework | Registered owners, native review, typed handoffs, evidence inspection, recovery and the `native-ai-v1` admission profile | Adopt and qualify the genomics owners; extract Sequence Library as an independent component |
| Sequence intake and collections | FASTA/accession intake, retained search decisions, immutable collection members and native saves | Separate intake from alignment; support optional project filing and explicit reuse |
| Scientific analysis | MAFFT alignment and oligo placement, region review, Primer3 design, BLAST and virtual PCR, saved decisions and source maps | Preserve these owners and engines while completing the component contracts and entry paths |
| Oligos and assays | `sequence`, `oligo-spec`, `assay-definition`, design and specificity decisions; optional `oligo-spec.materialSpecRef` | Complete the reviewed material handoff and scoped assay qualification |
| Physical materials and plate use | Material concepts/specifications, receiving, instances, aliquots, preparation and distinct event material references | Connect genomic definitions and assay roles through the existing material authorities |
| Evidence and interpretation | Contextual assertions, evidence that supports/refutes/assesses, model-derived versus observed outcomes | Bind assay versions, actual runs, controls and reviewed fitness for use |
| Experimental notes | Project description, general run notes and structured execution deviations | Add the four shared narrative fields, editing, history and AI context |

The current project record is `study`; this plan does not introduce a second project model. Runs already support `projectIds`. Some genomic decisions and native checks still require a single `studyId`, so optional filing and reuse require service and schema changes together. Adding UI selectors alone will not resolve that constraint.

## Component boundaries

| Component | Responsibility | Durable output and handoff |
|---|---|---|
| Sequence Library | Upload/paste, search GenBank through the existing connector, review sources and organize collections | Sequence revisions and reviewed collection revisions; usable without running an alignment |
| Multiple Sequence Alignment | Select saved sequence versions, run and inspect alignment, retain source coordinate maps | Verified alignment run/artifacts and exact input pins |
| Region Analysis | Review target/background groups and supported conservation/discrimination calculations | Reviewed region sets mapped to source sequence revisions |
| Primer and Probe Design | Generate candidates, inspect calculations and select designs using the existing Primer3 owner | Candidates, design decisions, oligo specifications and assay definitions |
| Oligo and Assay Review | Import existing oligos, review chemistry, roles and binding placement; assemble an assay | Reviewed oligo and assay revisions, with placement evidence where performed |
| Specificity Assessment | Run checks against an explicitly declared comparator scope and review findings | Saved check outputs and scoped specificity decisions |

Oligo intake can remain a child surface of Oligo and Assay Review. A new component does not need a new engine or a new record kind if an existing authority already supplies its output. Receiving, preparation, event editing and knowledge review remain shared components outside genomics.

The journey offers useful next steps, including Sequence Library → MSA → Region Analysis → Primer Design → Specificity. Existing primers can enter through Oligo and Assay Review and proceed directly to suitable checks or experiments. Each component can also open independently with explicit prerequisites.

## Records and evidence relationships

| Object | Meaning and version rule |
|---|---|
| Sequence revision | Exact bases, alphabet, topology, annotations and source provenance; collections reference selected versions |
| Collection or analysis revision | Curated membership or a saved computation/decision; carries optional project associations and immutable scientific inputs |
| Oligo specification | Exact sequence revision plus modifications/chemistry; a labelled probe and an unmodified oligo are distinguishable specifications |
| Material concept and specification | Reusable material identity and intended formulation linked to the oligo definition; no claim of physical availability |
| Assay revision | Target/use, forward/reverse/probe roles, oligo revisions, readouts and conditions; references the supporting evidence |
| Physical material | Received lot/instance, reconstituted stock or aliquot with actual identity, amounts and preparation lineage |
| Run evidence | Planned and actual material use, assay revision, conditions, controls, measurements and source files |
| Qualification decision | Reviewed fitness of an assay revision for a defined use under stated criteria and conditions |

Use the existing assertion/evidence records for scientific claims. Extend them only where the assay context cannot be represented. Add a small typed assay qualification decision if needed to record operational approval, criteria and reviewer; do not create a parallel evidence store or a global `validated` flag on a sequence.

Project filing, record access, physical availability and scientific fitness are separate facts. Reusing a source in another project requires authorization and explicit selection. It must preserve provenance without silently widening access or merging records solely because their bases match.

## Delivery stages

### Stage 1 Shared contracts and project scope

**Implemented:** native contracts and project-scope support. See [the Stage 1 contract](genomics-component-contracts.md) for the current guarantees and later component adoption boundaries.

Define typed ports for the six components and the assay-to-material-to-run handoffs. Use the existing schemas and native services as the authority for every save and Run action. Record which existing contracts already satisfy a requirement and which need extension.

Normalize optional project associations across sequences, collections and analysis decisions using the existing study/project filing conventions. Preserve origin/audit context separately from current filing. Replace hard single-project assumptions with explicit authorized source selection and project-scoped decisions where needed. Retain existing `studyId` records and routes through compatible reads; do not migrate all scientist records as a prerequisite.

Document identity rules for oligo chemistry, material specifications and assay roles before adding the material bridge. Keep curation state, physical stock status, computational findings and assay qualification separate.

**Completion:** schema/service fixtures prove unfiled work, active-project defaults, explicit cross-project reuse and unchanged historical source pins. Unauthorized sources remain inaccessible. The port definitions can describe both newly designed and imported primers.

### Stage 2 Shared experimental notes

**Implemented:** shared project/run notes, guarded native saves, history and reviewed AI edits. See [the experimental notes contract](experimental-notes.md) for the persistence and conflict guarantees.

Add a reusable optional `experimentalNotes` object to project (`study`) and run schemas. Its four optional string properties are `design`, `conclusion`, `deviations` and `openQuestions`, displayed with the agreed labels. Use multiline text editing with the application's existing Markdown support; structured forms are not required to write a note.

Provide one shared editor in project and run workspaces and their ordinary record editors. Save through existing native record/draft writers with revision conflict checks. Reuse record history for author, timestamp and earlier versions. Preserve unsaved edits when a conflict occurs. Keep project notes and run notes independent; copying a project design into a run must be an explicit action.

Preserve existing project descriptions, general run notes and structured execution deviations. Link relevant records, results and deviations from the narrative without automatically converting prose into execution events, claims or validation decisions. A later note edit must not change an already-pinned report or evidence revision.

Expose the current notes and their record revisions to the appropriate project/run AI context. AI edits use the same review/save path as manual edits. Long notes can use declared read-only detail tools instead of duplicating their entire history in every prompt.

**Completion:** all four sections can be saved, cleared and reopened on both record types; old records still load; concurrent edits preserve unrelated fields; AI proposals can be accepted or rejected; blank notes permit ordinary work. Deliver this stage without waiting for the analysis migrations.

### Stage 3 Standalone Sequence Library

**Implemented:** independent registered Library, reviewed FASTA/GenBank intake, source inspection, explicit reuse, collection versions and exact-version MSA entry. See [the Sequence Library contract](sequence-library.md) for qualification and supported source formats.

Extract intake/search/collection behavior from the alignment task into a registered Sequence Library owner and surface. Reuse `SequenceService`, the existing connector and native review; maintain compatibility with saved intake/alignment tasks and URLs.

Support upload/paste, reviewed GenBank search/accession retrieval, sequence inspection, collection membership edits and saved collection versions. Retain source/accession versions, retrieval provenance, search queries and inclusion/exclusion decisions. Offer reuse of an existing sequence while preserving distinct source annotations and records when they differ.

Default filing to the active project and allow explicit unfiled or authorized shared selection. Collection edits create new revisions; downstream analyses keep their selected members until an explicit revision is requested.

**Completion:** a scientist can curate and reopen a collection without running an alignment, then open MSA with that exact collection revision. The component passes its declared `native-ai-v1` qualification, including source freshness and read-only inspection.

### Stage 4 Alignment and region component adoption

**Implemented:** both existing owners adopt `native-ai-v1`, independent pinned-source entry, source-bound inspection, original-task Library → MSA → Regions continuation and explicit alignment revision/dependency review. See [Alignment and Region Analysis](alignment-and-region-components.md).

Make MSA consume reviewed collection revisions through declared ports. Keep native MAFFT execution, result verification, saved inputs and coordinate maps. Expose the selected alignment, row/column selection, gaps, strand and source coordinates to both the surface and its AI inspection tools. Distinguish current settings from settings that produced a displayed result.

Adopt Region Analysis using the existing conservation owner. Preserve explicit target/background groups, supported metrics and ambiguity/coverage policies. Saved regions retain exact alignment and source mappings; trimming or changing alignment inputs requires a new result and dependency review.

**Completion:** Library → MSA → Region Analysis works from independent entry points and as a journey. Real-engine fixtures verify input bases and coordinate mappings. Reload, failed attempts and changed sources retain the correct task and earlier results without an implicit rerun.

### Stage 5 Design review and specificity component adoption

Adopt Primer and Probe Design, Oligo and Assay Review, and Specificity Assessment in separate implementation slices. Reuse the existing design, placement and specificity owners and their computational lineage.

Design review retains candidate calculations, selected/rejected decisions, source regions and exact oligo chemistry. Oligo review supports imported primers/probes and explicit assay role assignment without requiring a newly generated design. Extend specificity inputs where they currently assume a Primer3 design so imported assays can be assessed with honest available lineage.

Specificity review declares target and comparator collections, search/check parameters, engine versions and evidence limits. Results apply to that supplied scope. Preserve inconclusive or missing findings rather than interpreting an unperformed check as a pass.

Expose producing-engine parameter definitions and coordinate conventions through the component context and inspection tools. Retain chemical modifications in the evidence, and state when an algorithm evaluates bases without modelling modification thermodynamics. Use compact context projections with declared detail reads for large alignments and reports.

**Completion:** both newly designed and imported primer pairs reach a reviewed assay with reproducible checks and readable evidence. Each owner passes component qualification before its legacy exemption is removed. The existing supplied-comparator BLAST path is not represented as an unrestricted search of every public sequence.

### Stage 6 Oligo materials and physical stock handoff

Implement an explicit native handoff from reviewed oligo specifications to material concepts/specifications, completing the existing `materialSpecRef` relationship. Reuse existing materials and eligibility policies. Make the relationship navigable in both directions, with exact sequence/chemistry and assay evidence visible for review.

Support vendor/order details for ordered oligos, then use the existing receiving authority to record actual delivery, lot identity and supplied documentation. Connect reconstitution, dilution and aliquots through existing preparation/derivation services. Unknown amounts or concentrations remain unknown; placing an order does not invent available stock.

Keep one material specification reusable in multiple assays; target roles and evidence stay with the applicable assay relationship. Changed chemistry produces an appropriate new specification. New supplier lots retain their own physical identity and evidence.

**Completion:** a reviewed oligo can be selected for planning, received as a physical instance, prepared as a stock and traced back to its sequence and assay evidence. Duplicate acceptance recovers the same native result. No alternate inventory or receiving writer is introduced.

### Stage 7 Plate use and experimental evidence

Connect an assay revision and its material roles to event-editor planning. Let the scientist choose appropriate material specifications for plans and resolve actual lots/stocks/aliquots through existing execution rules. Retain the selected assay/evidence revisions with the run and planned/actual material references with events; avoid copying a full alignment into every well.

Expose candidate versus reviewed fitness for use so scientists can deliberately run validation experiments. Add navigation from a well or material to its oligo definition, assay and supporting analysis. Project Design and run Design can supply context without overriding structured execution requirements.

Bind actual readouts and controls to the selected assay and interpretation rule. Reuse existing `model_derived`/`observed` distinctions and assertion/evidence outcomes: support, refute or inconclusive. Missing or failed controls must not become an automatic successful validation. Keep run Conclusion as editable interpretation, with an explicit reviewed action to create a scientific assertion when requested.

**Completion:** a candidate assay can be used on a plate and produce supporting, contradicting or inconclusive observed evidence. The run retains its exact inputs after later sequence, assay or stock changes. Inspecting results or editing notes changes no execution facts.

### Stage 8 Scoped assay qualification and routine reuse

Provide a review of accumulated computational and experimental evidence against a specified assay revision, intended target/use, controls, acceptance criteria and operating conditions. Save the decision, reviewer, criteria and exact evidence pins. An unsuccessful individual run can challenge an assay without automatically invalidating the molecule or every use of it.

Allow an accepted assay revision to be selected in reusable protocols and future runs through existing protocol lifecycle authorities. Distinguish assay fitness from a particular lot's QC or physical availability. A new lot does not automatically inherit lot-specific evidence, and it does not automatically require redesigning its sequence.

Extend existing dependency review so changed sequences, chemistry, target scope or interpretation criteria identify affected downstream uses. Future work can select a new revision after review; past experiments remain readable. Record conflicting evidence and superseding/retracted decisions using the existing evidence lifecycle.

**Completion:** the complete workflow supports design/import → review → receive/prepare → validation run → reviewed assay use → another routine run. A second scenario retains negative evidence and revises the assay without altering the original run.

## Qualification and rollout

Every component migration includes its schemas, native operations, typed outputs, current AI context, bounded inspection tools, recovery declarations and board registration. Use the existing [component contract](component-contract.md) and [authoring workflow](journey-component-authoring.md). Do not add genomics-specific branches to the shared AI discussion loop.

Run `npm run check:journey-installation` and `npm run qualify:component -- --id <component>` for each adopted component, alongside the relevant schema, service and UI checks. Engine changes require real-engine fixtures with independently checkable expected results. Browser checks cover the actual component handoffs, narrow screens, keyboard use and task restoration.

The acceptance scenarios must cover old record compatibility, unfiled and shared project use, stale or revoked sources, lost save responses, duplicate acceptance, restart, failed engines, source/chemistry changes, two physical lots, existing imported primers, optional blank notes and contradictory experimental results. Qualification is part of each delivery stage, not a final deferred cleanup phase.

Update the component adoption inventory and scientific limits as each owner passes. Keep legacy routes and saved results usable during migration. Release source and schema changes together through the normal integration workflow; no bulk scientific data rewrite is required for the initial delivery.

## Implementation entry points

| Area | Existing entry points |
|---|---|
| Registration and journey | `config/agent/interaction-adapters.yaml`, `config/agent/component-admission.yaml`, `config/sequence-analysis/journey.yaml`, `config/journey/presentation/genomics.yaml` |
| Notes | `schema/studies/study.schema.yaml`, `schema/studies/run.schema.yaml`, corresponding UI schemas, shared record editors and project/run workspace surfaces |
| Native writes and revisions | `server/src/drafts/FormDraftService.ts`, `server/src/api/handlers/RecordHandlers.ts`, `schema/governance/record-revision.schema.yaml` |
| Sequence Library and MSA | `server/src/sequences/SequenceService.ts`, `server/src/sequences/AlignmentWorkspace.ts`, `server/src/agent-runtime/DnaAlignmentTaskService.ts`, `app/src/sequences/IntakeSearch.tsx`, `app/src/sequences/DNAAlignmentPage.tsx` |
| Region/design/specificity | `server/src/sequences/ConservationWorkspace.ts`, `PrimerDesignWorkspace.ts`, `OligoPlacementWorkspace.ts`, `SpecificityWorkspace.ts`, their native task owners and `app/src/sequences/` surfaces |
| Oligo and assay contracts | `schema/bio/oligo-spec.schema.yaml`, `schema/lab/assay-definition.schema.yaml`, `schema/sequence-analysis/`, `schema/bio/sequence-interpretation-rule.schema.yaml` |
| Materials and plate use | `schema/lab/material-spec.schema.yaml`, `material-instance.schema.yaml`, existing receiving/preparation owners, `server/src/receiving/MaterialReceivingDraft.ts`, event material references and `schema/scientist-intent/material-eligibility/` |
| Evidence and dependencies | `schema/knowledge/assertion.schema.yaml`, `schema/knowledge/evidence.schema.yaml`, `schema/sequence-analysis/scientific-dependency-review.schema.yaml` |

Experimental notes can proceed independently of the genomics stages. Genomics follows Stage 1 → Stage 3 → Stage 4 → the individual Stage 5 component migrations → Stage 6 → Stage 7 → Stage 8. Carry the material identity and assay port decisions from Stage 1 into every downstream stage.

Start with the shared contract decisions and experimental notes, then deliver Sequence Library → MSA as the first complete genomics handoff. Extend that working pattern through the remaining owners before connecting materials and assay qualification. This keeps each delivery usable while moving the whole workflow onto the same component contract.
