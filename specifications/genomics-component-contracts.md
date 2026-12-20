# Genomics Component Contracts and Project Scope

**Status:** Stages 1–4 implemented, 2026-11-26. Sequence Library, Multiple Sequence Alignment and Region Analysis are independently installed under `native-ai-v1`; downstream design/review/specificity adoption remains Stage 5. See [Sequence Library](sequence-library.md) for its delivered scope.

Genomics uses the existing record, revision, native review, authorization and analysis execution services. Components exchange explicit source versions. Project filing organizes work independently of source identity, physical custody and scientific fitness for use.

## Component ports

The authoritative adapter declarations remain in `config/agent/components/<component-id>.yaml` — one declaration per component — with the shared discovery policy in `config/agent/interaction-adapters.yaml`. The domain handoff schema is `schema/sequence-analysis/genomics-handoff.schema.yaml`, exposed with the project-filing schema by the existing `/sequences/contract` response. These bundles describe scientific inputs and outputs; they do not replace native receipts or complete a journey step.

| Component | Inputs | Outputs | Current owner and remaining adoption |
|---|---|---|---|
| Sequence Library | Optional project filing and existing collection | Sequence revisions; collection revision containing exact member revisions | Installed `sequence-library` native owner at `/sequences/library`; existing `dna-alignment` intake remains compatible |
| Multiple Sequence Alignment | Selected collection revision, reviewed settings and configured endpoint | Successful native run, method revision, alignment artifact and source maps | Qualified `dna-alignment`; independent exact-collection or saved-result review, native MAFFT and read-only coordinate inspection |
| Region Analysis | Successful alignment/run/artifact, objective, groups and coordinate policy | Reviewed region-set revision, declaration, source maps and statistics | Qualified `sequence-regions`; independent or journey entry, native calculations and saved source/declaration pins |
| Primer and Probe Design | Region set, chosen target reference, settings and qualified endpoint | Candidate, design decision, exact oligo revisions and assay revision | Existing `primer-design`; strict profile adoption remains Stage 5 |
| Oligo and Assay Review | Supplied/imported oligos, chemistry, roles and optional alignment | Reviewed oligo/assay revisions and any performed placement results | Existing `oligo-intake` and `oligo-comparison`; broader assay review remains Stage 5 |
| Specificity Assessment | Assay/oligo revisions, explicit comparator collection and check settings | Scope revision, native check results and reviewed findings | Existing `sequence-specificity` currently also requires its design decision. Direct imported-assay entry remains Stage 5 |

The `library`, `alignment`, `regions`, `assay` and `specificity` bundles use immutable record-revision references. An `assay` bundle explicitly distinguishes `designed` from `imported`: a designed assay requires its design decision; imported primers do not acquire an invented candidate or design history. Both forms require exact forward/reverse oligo roles and can include a probe.

`inspectGenomicsHandoff` performs authorized read-only inspection of source kinds and relationships. Existing native region, design and specificity readers verify their scientific lineage. Inspection creates no revisions or results and grants no execution authority. A bundle of the right shape is insufficient when a source is inaccessible or its native relationships disagree.

The `material` and `run-evidence` bundles reserve the later handoffs. Material inspection requires a reviewed oligo-to-material-spec link, and a supplied instance must refer to that specification. Run evidence requires a reviewed assay binding. These definitions do not install receiving, plate binding or experimental validation operations; those remain Stages 6–8.

## Project filing

`projectIds` is the canonical optional list of destination projects on new genomic records and analysis runs. An explicit empty list means unfiled work. When it is absent, readers accept the existing root `studyId` or `links.studyId`. Project IDs resolve to readable saved `study` records through the existing authorization service; project membership is not an access grant.

Native import and collection review accept unfiled and shared inputs. Existing project-oriented task entry points still select a project, and the independent Library exposes unfiled entry and explicit authorized cross-project source browsing. Native task owners default a new decision to their active project context, falling back to the selected upstream decision's filing. An explicit empty list overrides a default. `SequenceService.apply` also accepts an `activeProjectId` context for new native callers.

Every selected sequence is read or pinned independently. An alignment collection may contain accessible versions filed in several projects or none. Selecting them creates a new collection/decision without refiling or copying the sources. Project catalogue queries and alignment suggestions honor `projectIds`; suggestions do not silently add other projects' sequences.

New records saved through the genomic native owner retain `originProjectIds`, stamped at creation. Current filing can change while that origin remains fixed through the ordinary record API. Legacy records retain their original content and revision history; reading them does not stamp new metadata. Source revisions retain the original sequence, chemistry and project context even if a current source is later edited or refiled.

Native review still checks the active task, accepted workspace, actor, reviewed source revisions and freshness. A proposal cannot silently move its destination to a different project through an unrelated field edit. Explicit selection of a readable source from another project is a separate decision and remains allowed.

## Scientific identity rules

| Object | Identity and meaning |
|---|---|
| Sequence | Exact bases, alphabet, topology and provenance. Matching bases alone do not merge distinct source records or their annotations |
| Oligo specification | Pinned sequence plus exact chemical modifications. A labelled probe and an unmodified oligo are distinguishable specifications. A vendor/order entry does not prove delivery |
| Material specification | Reusable material concept and intended formulation linked to an oligo definition. It does not assert custody, amount, concentration or availability |
| Physical instance or aliquot | Received/prepared material with lot identity, quantities and derivation through the existing receiving/preparation authorities |
| Assay | Versioned target/use, forward/reverse/probe role assignments, readout and supporting evidence. A role is contextual rather than a permanent property of the sequence |
| Scientific evidence | Computational or observed evidence that supports, refutes or inconclusively assesses a contextual assertion |
| Assay qualification | A later reviewed fitness-for-use decision against stated scope, criteria and evidence; separate from vocabulary curation and physical stock status |

Candidate primers remain usable in experiments that test them. Computation does not establish observed amplification or experimental specificity. A failed experiment does not automatically invalidate every use of an oligo. New versions and dependency review preserve older assay decisions and the experiments that used them.

## Stage 1 verification

The schema and native service fixtures cover unfiled work, active-project defaults, shared inputs, multi-project indexing, unchanged legacy records, source pins after edits/refiling, denied/revoked access, read-only handoff inspection and imported-assay ports without fabricated design evidence. Record API fixtures cover immutable origin and compatibility with editors that omit the new field.

Stage 3 replaces the reserved Library entry with its qualified native owner. Stage 4 additionally adopts Alignment and Regions. Design, oligo review and specificity retain their explicit legacy admission status until Stage 5; ports alone do not grant conformance.

Stage 1 acceptance passes **56 checks in seven suites**. Broader regression checks include actual MAFFT, Primer3, BLAST and native virtual-PCR execution, saved analysis recovery and unchanged historical source pins. Twelve existing order-import/storage fixture failures and the existing prompt-size budget failure reproduce on the unchanged `694bb4d08` baseline. Typechecking has the same six existing Fastify multipart diagnostics as that baseline, with no new diagnostics. These baseline failures remain outside this delivery's qualification claim.

Stage 4 adoption and its recovery/qualification scope are documented in [Alignment and Region Analysis](alignment-and-region-components.md). Legacy saved intake URLs and native tasks remain readable; new AI turns use the generic native proposal envelope.
