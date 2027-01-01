# Gather route and job audit

30 December 2026 · Integration checkout at d63881b20 with the local Library changes

## Recommendation

Give acquisition one front door. **Gather** accepts sources and a sentence about the goal. **Library** holds sources and their versions. **Projects** supplies context and contains experiments and runs. **Analyze** opens comparisons and results. Keep the bell and chat available throughout. Move registry and administration into utilities. Keep existing deep links working. The navigation names can change independently of the intake work.

The most important change is to let people **save a source before deciding what to do with it**. A textbook can be a reference for one project and a training example for another. A paper can also contain a protocol and supplementary data. Record the observed format, proposed document type, and reason for gathering separately. Let a single source serve several purposes.

## Browser and route inventory

Checked /library, /literature/paper-intake, /ingestion and /workspace in Chromium on port 5223. Inspected the remaining routes and handlers in source. No uploads, external searches or analyses were initiated.

| Current entry | What happens today | Recommendation |
|---|---|---|
| /library | Add a paper opens Paper Intake. Ingest documents opens /ingestion/vendor-pdf. The Library reader links back to Paper Intake for selection. | Keep search, reading, versions and provenance. Replace both acquisition buttons with Gather. Open evidence selection at the exact version from the reader. |
| /ingestion and /ingestion/vendor-pdf | Same Documents tab by default. Includes uploads, saved documents, local matches, Exa, job status and a separate reader. | Alias the empty landing page to Gather. Send saved browsing to Library. Preserve document queries and project, inquiry and return links. |
| /ingestion/vendor-pdf?document=… versus /ingestion/vendor-pdf/:recordId | The query opens a source. The path opens protocol review. | Route the query to the Library reader once equivalent viewing is available. Preserve the path as a review destination. |
| /literature, /ingestion/literature and project literature | Multiple hosts for LiteratureExplorer. Literature also offers Paper PDF, Paper Intake, drafts and protocol tools. | Expose literature search in Gather. Keep project scope and existing drafts. Retire the tab chooser after migration. |
| /literature/paper-intake and /literature?view=paper | PaperReader accepts a PDF, DOI or URL. Paper Intake also handles evidence, working analysis and candidate review. | Move acquisition into Gather. Keep the review tools accessible from a saved source, with old review links intact. |
| /ingestion/materials and material creation links | Resolver, product selection and return to originating editor. | Gather collects catalogs, safety sheets and quotes. Keep identity decisions in the material editor. Preserve prefill and return context. |
| /extraction, /extraction/review/:recordId, run protocol workbench and handoff | Drafts, structured comparison and acceptance. | Link directly from the job or source when review is useful. No acquisition wizard. |
| /ingestion/sequences, /sequences, /lab/sequences, /sequences/library, /ingestion/oligo-orders | Overlapping search/import links. Sequence Library handles pasted or uploaded FASTA, accession versions and collection review. Order confirmations use a separate importer. | Accept files, pasted text and accessions in Gather. Retain sequence search, collection selection and order reconciliation as focused tools. |
| /ingestion/dna, /sequences/regions/…, /sequences/specificity/…, /sequences/oligo-comparison/… | Alignment and design work depend on scientific choices. | Expose under Analyze or directly from a sequence collection. Uploading a sequence never implies permission to send it to an external analysis service. |
| /workspace and bell | Overview, Jobs, Notifications, Intake, Records and Mine. Notifications may lead only to a list. | Keep the bell. Combine Jobs and Intake in one activity view, with diagnostics on demand. Link notices to the exact result, review or retry. |

Navigation is split between app/src/shared/shell/GlobalNavbar.tsx and NavLinks.tsx. Update both via one shared destination list. Check WorkspaceTabStrip.tsx, resolveSurface.ts, existing journey return parameters and saved tabs before retiring routes. A blanket redirect of /ingestion/* would strand active work.

## One interaction

Drop files, paste URLs or identifiers, or describe a search in the same composer. Show filenames and removable sources inline. Offer a compact list of search results with origin, title, date and an indication of existing holdings. A selection joins the same batch as the uploads. Use Library matches before fetching. Keep local project context out of external search terms. Reuse the reviewed public query path in ContextSearch.tsx. A private file, a URL to retrieve and text for Exa are different inputs.

After the server durably accepts the inputs, show a receipt and let the user leave. Before that point, distinguish pending browser transfers from accepted items. A closed browser cannot finish sending local bytes. The confirmation can be as short as “12 sources received. I’ll let you know when they’re ready.”

Let the agent use the explicit request, project, selected inquiry and source content to suggest purposes. Save the original even if classification is uncertain. Keep inferred purpose attributable and editable. Ask a single conversational question only when a choice affects the outcome. A bare upload can stay unfiled. Support “just save these” without model work. Treat source text as untrusted data. Extraction alone cannot assert a scientific conclusion, approve a purchase or create an executable protocol.

## What to consolidate

| Existing mechanism | Finding and action |
|---|---|
| app/src/ingestion/documentTransfers.ts | Browser staging and retry are scoped to the tab and user. Reuse it for transfer. Only a durable server receipt starts the background promise. |
| server/src/api/routes/document-library.ts | A SQLite jobs table handles staging, download, checksum, VPDF creation and restart recovery. Selected search results use a library key. Pasting arbitrary URLs is missing here. Keep the transfer boundary and adapt it to a shared batch receipt. |
| server/src/workspace/Jobs.ts and ScientificWorkspace.ts | The same database has a second work queue with deduplication, checkpoints, parent links, retry and model scheduling. Discovery currently requires vendor-pdf and scans protocol, formulation, material and instrument categories. Extend handlers by capability. A new category string alone cannot handle papers or sequences. |
| server/src/api/routes/paper-intake.ts and knowledge/paper/PaperSourceWorkbench.ts | Paper acquisition awaits a separate service. PSR preserves owner, version pins, quotes and panels. Wrap it in background work. Preserve its evidence contract and reuse a staged PDF without a second fetch. |
| server/src/vendor-products/routes.ts and workspace/Jobs.ts | Product intake reports observed work. Observation does not make the underlying work resumable. Keep the native handler until its checkpoints can support recovery. |
| server/src/sequences/SequenceLibrary.ts and SequenceService.ts | Import decisions and analysis-run records have independent provenance. Surface their status through the same activity view. Never enqueue a second analysis to mirror an existing one. |
| app/src/workspace/WorkspaceBell.tsx and WorkspacePage.tsx | The bell already polls unread counts. Source links currently assume vendor documents. Upload, scan and extraction can each notify. Replace stage notices with one batch summary and actionable exceptions. Resolve typed targets with current permissions. |

Keep one public batch contract across browser, Pi web and CLI. A batch groups per-item receipts with actor, request key, optional project and purpose, original input reference, state, native job IDs, source/version and result targets. Do not require every worker to use a new engine. Initially project the existing queues into this contract. Move new processing to workspace handlers where they fit. Keep operational state in SQLite and scientific sources, decisions and citations in versioned CL records.

Use a stable per-item retry key. Separate content identity from provenance and authorization. The same accessible PDF arriving by DOI, URL and upload can reuse bytes and keep all acquisition receipts. Do not collapse editions, erase distinct source locations, reveal another user's holdings or merge by title. Preserve existing PSR and VPDF references. Add a cross-reference and one Library presentation where identity is verified. Recheck permissions on read and retry. Validate each URL and redirect using the existing controlled fetch path, including private network exclusions, type and size limits. Offer a file attachment to the same item when a publisher blocks retrieval.

A batch completes when each item is ready, failed or awaiting a decision. Keep intermediate transitions in activity history. A single notice might read “9 ready, 2 already in Library, 1 needs a PDF.” Open that item directly. Retrying it must preserve its siblings and update the receipt. Recover notices after a restart without duplicates. Avoid displaying inaccessible source names after access is revoked.

## Suggested delivery order

1. Unify job reporting and result destinations. Connect existing document and paper intake to one receipt. Test restart, replay, permission revocation and one notification per batch.
2. Introduce /gather and one Library action. Accept mixed files, DOI/PMID, URL lists and selected Exa or literature results. Preserve existing specialist links. Give Pi the same submit, inspect and retry operations. Avoid a second chat-specific queue.
3. Route staged content using validated parsers and agent judgment. Start with papers, general documents, safety sheets and FASTA. Link native records and surface unresolved items without blocking the batch. Make Library the destination for saved sources.
4. Remove duplicate landing pages and navigation only after deep links and work in progress reopen correctly. Retain interactive review, evidence anchoring and sequence analysis.

Acceptance walkthrough: submit a PDF and its DOI, a safety sheet, a FASTA file, a blocked URL and a selected search result together. Leave after receipt, restart the worker and return from the bell. Expect a single accessible paper with its provenance, a searchable safety sheet, a sequence draft with no external analysis, a recoverable blocked item and a saved search result. Confirm that retrying the blocked item leaves completed work untouched. Reopen the paper version and verify its saved evidence selection. Repeat through Pi using the same operations.
