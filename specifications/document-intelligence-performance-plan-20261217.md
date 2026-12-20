# Document intelligence and extraction performance

**Draft · 2026-12-17 · Awaiting the benchmark corpus.** Brad is collecting representative documents. Hold implementation and fleet dispatch until he confirms the corpus is ready and requests the benchmark. The first decision is which approach to test further. The architecture below is a proposal.

## Product outcome

A biologist opens a document, sees the original immediately, and can check the emerging interpretation against the source while processing continues. The same evidence should support protocol authoring, paper review, material and equipment lookup, search and conversation. Start qualification in the protocol workbench. Extend to other workflows only after testing their distinct outputs.

Follow [Principle 14 and the surface design policy](biologist-intent-and-surface-design.md), the [source acquisition contract](protocol-workbench-source-acquisition.md), [workbench drafting](protocol-workbench-drafting.md) and the [document retrieval plan](prompt-action-provenance-and-document-retrieval-plan-20261202.md). Retain native validation, scientific review, permissions and version history.

## Phase 0 — Collect the corpus

**For collection, save each original file and one sentence about what a reader should get from it.** Keep the original format and layout. A note such as “The two columns describe alternatives and the footnote changes only the second one” is enough to start. Include frustrating failures alongside routine examples. Preserve related PDF and DOCX versions together where available.

Aim for 25–40 distinct documents. The mix matters more than a fixed quota. Include short digital vendor protocols, long branching manuals, table-heavy documents, scans, editable DOCX files, papers with figures, equipment manuals and reagent specifications. Include at least one case where the right answer is that the document leaves something unspecified. Keep CellROX as a familiar reference case. Store originals in a permission-controlled collection outside Git. Record a stable reference for each item.

Before running experiments, create a manifest with one row per file.

| Field | Purpose |
|---|---|
| ID, source reference, content hash, format and revision | Identify the exact input and group related editions |
| Document family, length, layout and language | Explain differences between easy and difficult cases |
| Reader's task and known difficulty | Define what useful output means for this document |
| Expected facts and source locations | Score required evidence, alternatives, units, ordering, table relationships and explicit unknowns |
| Critical errors and reviewer | Identify mistakes that invalidate the result and who reviewed the reference |
| Development or held-out set | Reserve unseen examples for the final comparison |

Keep versions of the same document and closely related vendor templates in the same split. Freeze the reference answers before tuning. Include human review for ambiguous cases. Use the same source and scoring criteria for every variant. Where a format lacks a working baseline, record the coverage gap separately.

## What prompted this work

Four saved CellROX traces from fleet task `267c9726-dc93-4515-b92b-b1690033136a` showed the following wall times for a two-page PDF. The final walkthrough's source acquisition request took about 0.96 seconds.

| Trace | Source interpretation | Semantic draft | Combined |
|---|---:|---:|---:|
| A | 265 s | 105 s | 370 s |
| B | 251 s | 178 s | 429 s |
| C | 319 s | 128 s | 447 s |
| D | 300 s | 223 s | 523 s |

These are browser request timings. Queueing, prompt processing, reasoning, answer generation, validation, retries and storage still need individual measurements. In the final trace, the serialized source was roughly 3,500 characters, the candidate 14,300 and the family draft 8,800. These sizes describe saved representations. Measure actual model tokens separately.

Current entry points include [source extraction](../server/src/ingestion/SourceFamilyExtractor.ts), [the candidate prompt](../server/src/extract/prompts/protocol-source-family.md), [draft coordination](../server/src/ingestion/ProtocolWorkbenchDrafting.ts) and [semantic interpretation](../server/src/ingestion/vendor-protocol/SemanticFamilyPass.ts). The first pass uses the active AI profile and can request a complete replacement candidate up to twice after the initial attempt. The second has a separate inference override. Check actual resolved settings for each call. Existing source and candidate reuse can make repeat measurements misleading.

## Phase 1 — Measure the present system

Run the real intake and authoring paths on the frozen corpus. Record the checkout and local changes, hardware, model build, quantization, inference settings, prompt and schema versions, and concurrent fleet activity. Compare idle and shared inference. Separate cold extraction, warm model with new content, and authorized reuse of an identical document. Repeat runs and rotate variant order. Report per-document results, medians, tail latencies, sample counts, failures and timeouts. Exclude human decision time from machine timings and report it separately.

Trace acquisition, decoding, OCR, model queue wait, prompt processing, first token, first usable result, generation, validation, repair, persistence and rendering. Record input, reasoning and answer tokens where exposed, throughput, cache hits, attempts, refusal reasons and work discarded on retry. Label unavailable metrics. Measure elapsed time from submission until the scientist can see the original, inspect a correct source-linked finding, review the full draft and save a valid result. Count corrections and required interactions.

## Phase 2 — Compare four approaches

| Variant | Experiment |
|---|---|
| A | Reproduce the current two-pass workflow with its existing settings. |
| B | Keep the workflow and tune local inference. Isolate the effects of profile selection, reasoning budget, constrained output, prompt size and contention. |
| C | Keep two passes. Ask the model for compact source references and interpretations. Assemble native records in application code. |
| D | Produce a compact interpretation in one pass where feasible. Escalate uncertain regions or failed validations to focused follow-up calls. |

Use existing local hardware first. Compare fast models for classification and routine interpretation, stronger models for ambiguity, and vision for regions with insufficient text or layout evidence. Record which model handled each region and the total cost of fallbacks. Validate speedups against representative long documents as well as CellROX.

### Proposed shared representation for C and D

1. Reuse existing readers and content-addressed storage. Normalize native PDF text, DOCX structure, HTML, plain text and OCR into versioned blocks with stable IDs, reading order, headings, tables, cells, figures and original source locations. Preserve page regions where available and paragraph or table coordinates for reflowable documents. Mark incomplete coverage explicitly.
2. Ask AI to interpret relationships, alternatives and uncertain meaning using block or span references. Keep document content separate from instructions. Let software derive IDs, quotations, metadata and provenance from verified references and assemble the registered record shapes. Avoid document-specific parsing rules.
3. Validate coverage, source links and native schemas. Retry only affected fragments with their context. Preserve validated portions and user edits. Revalidate cross-references and the complete result after repair. Surface unresolved ambiguity for review. For long documents, test section boundaries, cross-page tables and references between sections.
4. Reuse verified evidence across authorized workflows. Key derived results by source revision, reader, prompt, schema, model and relevant configuration. Recheck access on every read. Keep personal choices and run-specific edits separate. Invalidate dependent results when inputs change and preserve the basis for previously accepted records.

## Phase 3 — Qualify the experience and decide

Show the original first, then source-linked provisional findings as they become available. Make progress, incomplete sections and retry actions visible. Let the reader inspect evidence, answer questions, make corrections, cancel, navigate away and resume after reload. Prevent late results from overwriting edits or an updated source. Avoid duplicate jobs on repeated clicks. Preserve the scientific acceptance boundary.

For a short digital document comparable to CellROX, test these provisional targets from submission.

| Milestone | Target |
|---|---:|
| Readable preview | Under 2 s |
| First correct, inspectable interpretation with supporting evidence | Under 10 s |
| Complete validated draft ready for review | Under 60 s, with 30 s as a stretch goal |
| Reopen an authorized, unchanged interpretation | Under 2 s |

Report the fraction meeting each target. Score fidelity by document family and on the held-out set. Measure missed and invented facts, incorrect quantities or units, merged alternatives, source attribution, table alignment and unsupported certainty. Require zero unresolved critical errors on the qualification set and no loss of fidelity relative to A. Review individual regressions even when aggregate scores improve. A failed or incomplete result never counts as a speed win.

Deliver a comparison report with paired examples, timings, quality scores, human corrections and remaining failures. Choose the simplest approach meeting the quality requirements and explain any missed latency targets. If none qualifies, keep the current path and identify the next experiment. Before wider rollout, demonstrate a fresh import, repeat use, interruption recovery, permission changes and the full CellROX browser journey. Keep the previous implementation available for rollback until the replacement qualifies.
