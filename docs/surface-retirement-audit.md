# Surface retirement audit

1 January 2027 · Computable Lab on port 5223 · integration checkout at `79a08472e` with local changes

## Decision

Replace two obsolete entry points. Keep the work that happens behind them. No complete component met the test for safe deletion. The registry contains 29 IDs, including four ways into the same run and three actions that depend on another workspace. It is a poor proxy for the number of independent screens.

A destination earns a place when a scientist needs to inspect, compare, edit or review something there, or resume work at a stable location. A calculation, creation request or confirmation can be initiated by Pi and completed in its owning workspace. Keep the saved state, permission checks, compiler decisions and accountable review regardless of where the interaction starts.

| Treatment | IDs | Effect |
| --- | ---: | --- |
| Replace old entry | 2 | Register Library and Gather directly. Retain compatible links. |
| Narrow scope | 1 | Keep claims and evidence review in the document workflow. |
| Group within Run | 4 | Keep deep links and mode boundaries. |
| Offer within a parent | 3 | Require the relevant object or task before offering the action. |
| Retain | 19 | Preserve distinct scientific work or shared editing capabilities. |

These are recommendations. No registry entries, saved state, routes or services were changed by this audit.

## Replace two old entry points

| ID | Evidence | Migration condition |
| --- | --- | --- |
| `knowledge` | The registry declares `/knowledge`, but its entry path is `/literature`. Chromium landed on `/library`. The app still uses knowledge as context for other pages. | Add a direct Library shelf destination. Keep old bookmarks, contextual literature views, and the context key until its consumers migrate. |
| `ingestion` | Chromium landed on `/gather` from `/ingestion`. The Pi resolver converts the ID to “open ingestion”, which matches both Ingestion and a Paper Intake alias. | Register Gather by ID and use that ID directly. Preserve search and project scope, batch links, focused material selection, vendor PDF review and saved task URLs. |

See [the router](../app/src/App.tsx), [surface declarations](../schema/registry/surfaces/surfaces.yaml), [Pi navigation](../app/src/agent/piNavigation.ts) and [the workspace resolver](../app/src/shared/surfaces/resolveSurface.ts). A bare URL and a URL with saved state can have different owners.

## Narrow one workflow

`paper-intake` has two jobs. Chromium confirmed the bare route opens Gather. [The Library reader](../app/src/library/Reader.tsx) uses the same route with a paper ID and version for **Select evidence**. [PaperIntake](../app/src/literature/paper/PaperIntake.tsx) still edits claims, binds evidence and reviews findings for save. Move that review into the reader before retiring the separate host. Test a saved draft, an older paper version and a return from term selection. Preserve the source passage and author for each claim. Update bare links in PaperDrafts and LiteratureExplorer that promise review but currently open Gather.

## Present four destinations as one Run

| ID | Existing selection | Preserve |
| --- | --- | --- |
| `run-plan` | `mode=protocol-planning` | Protocol planning and step selection |
| `run-design` | `mode=plan` | Event design and pending changes |
| `run-execute` | `mode=execute` | Explicit entry into execution and its existing checks |
| `results` | `section=acquisition` | Run-owned acquisition, including runs without instrument sequences |

All four resolve to [RunWorkspacePage](../app/src/run/RunWorkspacePage.tsx). The first three are [modes](../app/src/run/lib/mode-toggle.tsx). Acquisition is a section. Label it **Acquisition** when that is what opens. Preserve mode-specific effects and old URLs. Review return paths currently reference `run-plan`, and Pi uses `run-design` to open a newly saved run.

## Offer three actions in context

| ID | Owner | What prevents deletion today |
| --- | --- | --- |
| `equipment-create` | [Record editor](../app/src/shared/shell/RecordHostPage.tsx) | A preset of the generic creation route with a separate adapter. Preserve physical existence attestation and the creation receipt. |
| `oligo-intake` | [Oligo comparison](../app/src/sequences/OligoComparisonPage.tsx) | The same page renders a child editor. Keep its parent alignment ID, editor state, save and return to comparison. |
| `protocol-handoff` | [Run attachment review](../app/src/ingestion/ProtocolHandoffPage.tsx) | Pi lists it with only a run ID. The page also requires a matching active task or displays “Restoring protocol handoff…”. Offer it only with a valid task. Preserve exact revision review, defer and explicit acceptance. |

## Retain 19 capabilities

| ID | Reason to retain | Source under app/src |
| --- | --- | --- |
| `document-viewer` | Read the archived page, text, figures, captions and tables at a pinned version. | library/Reader.tsx |
| `find` | Inspect structured graph results, select references, and compare table or plate views. | graph-search/GraphQueryWorkspace.tsx |
| `project` | Organize project questions, runs and associated work. | event-editor/projects/ProjectWorkspacePage.tsx |
| `protocol-review` | Review an extracted protocol against its source PDF and resume a specific tab. | ingestion/ProtocolReviewHostPage.tsx |
| `protocol-workbench` | Draft and review a method. The registry comment says restoration only, but RunNavPane and RunProcedureDraft still link to the draft stage. | ingestion/ProtocolWorkbenchPage.tsx |
| `material-acquisition` | Compare candidate identities and review vendor details. Selection and physical inventory have separate confirmations. | editor/material/MaterialAcquisition.tsx |
| `formulation-create` | Review a planned formulation and distinguish actual prepared stock attestation. | editor/material/FormulationJourneyPage.tsx |
| `labware-create` | Inspect cited specifications and manual geometry. | collections/LabLabwareNewPage.tsx |
| `record-create` | Shared schema-driven editor for multiple kinds, including manual corrections. | shared/shell/RecordHostPage.tsx |
| `sequences` | Edit a sequence and work with assays. | sequences/SequencesPage.tsx |
| `sequence-library` | Curate reviewed collections. Keep this capability even if later displayed inside Library. | sequences/SequenceLibraryPage.tsx |
| `sequence-alignment` | Inspect imported inputs, alignment settings and saved alignment collections. | sequences/DNAAlignmentPage.tsx |
| `sequence-regions` | Inspect and save intervals from an alignment. | sequences/ConservationPage.tsx |
| `oligo-comparison` | Compare candidates within an alignment. | sequences/OligoComparisonPage.tsx |
| `primer-design` | Review proposals tied to a region set and save the chosen assay. | sequences/PrimerDesignPage.tsx |
| `sequence-specificity` | Inspect bounded checks and save findings with their scope. | sequences/SpecificityPage.tsx |
| `analysis` | Manages method revisions, execution and saved outputs. Pi Analysis separately displays generated analyses and figures. | analysis/AnalysisPage.tsx and agent/AnalysisPage.tsx |
| `gc-analysis` | Run-specific sample analysis, review and saved views. The analysis host dispatches by run ID. | run/gc/GcAnalysisPage.tsx |
| `gc-review` | Standard identification and review have their own saved state and decisions. | run/gc/GcReviewPage.tsx |

## Dependencies and verification

All 17 declared task adapters matched IDs in the live component inventory. [InteractionAdapters](../server/src/agent-runtime/InteractionAdapters.ts) checks the surface, adapter and capability together during admission. [TaskProjection](../server/src/agent-runtime/TaskProjection.ts) also consults that mapping when reopening work. Removing a registration can disable a component or break a saved task. First migrate the references, then compare admission, review and restoration against the current behavior.

[The navigation audit](pi-navigation-audit.md) counts 18 listed IDs, eight with a review declaration and three with unsupported parameters. Of the eight, Protocol Workbench also lacks chat navigation. The three parameter gaps are protocol review, oligo intake and record creation. Missing Pi access is not evidence of deprecation.

Reproduce discovery with `node app/scripts/audit-pi-navigation.mjs http://127.0.0.1:5223/api`. Compare `/api/surfaces` taskAdapter values with IDs returned by `/api/agent/components?view=inventory`. Chromium checks covered the three bare redirects, focused material selection, Find, Sequence Library, standalone Analysis and the ambiguous ingestion command. The remaining findings come from routes, callers and component contracts. No usage counts, authenticated save flows or full restoration tests were used to infer obsolescence.

## Order of work

1. Register Library and Gather directly. Fix exact-ID routing and retain old aliases for inbound links. Verify shelf, batch, search, project and document links in Chromium.
2. Restrict handoff discovery to usable contexts. Consolidate the run menu and creation actions without changing the stored IDs. Test cancel, resume and stale access.
3. Bring claim and evidence review into the reader. Verify existing drafts, citations, version pins and review receipts before removing any separate host.
4. Recheck component admission, saved tasks, bookmarks and usage before deleting a compatibility route. Keep the old route if an active dependency remains.
