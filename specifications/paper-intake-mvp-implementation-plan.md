# Paper Intake and knowledge claims MVP implementation plan

**Implementation handoff · December 3, 2026.** A scientist should be able to take a finding from a paper, connect it to a possible mechanism, test a specific claim in a CL run, and revisit that claim with both sources of evidence. Paper Intake is the first authoring surface. The knowledge layer also accepts lab measurements and predictions, preserving what each represents. [Architecture review brief](paper-intake-knowledge-review-brief.md)

The unit of composition is a locally identified semantic object. The unit of scientific interpretation is a scoped assertion. Broader claims are first-class records created when a scientist wants to test, cite, or accumulate evidence for them. A model consumes versioned observations selected for a particular prediction task.

**Two releases.** Deliver the paper-to-library workflow through chat, review, Save, Find, and selective sharing in steps 1–5. Deliver one paper-to-run evidence loop and one reproducible dataset export in step 6. Use the existing mechanism and run surfaces for that demonstration. Training and evaluating a predictive model comes after these releases.

Implementation baseline is the December 3 integration checkout, `computable-lab-integration` at `581a53ef2` or a descendant. Code paths below are relative to that checkout.

## Implementation checkpoint

The first service-level acceptance case is implemented on `feature/paper-intake-foundation` at `3aebf08da` in [the integration feature checkout](/home/brad/Projects/computable-lab-paper-intake). It saves a manually reviewed finding through CL's record transaction, reopens pinned Table 1 cells and the Figure 2 caption, and replays the ratio through the authenticated source API. The fixture exercises source replacement, restricted inputs, retry, and a quantitatively incompatible denominator. It uses a disposable scientific repository.

Step 2 is implemented on `feature/paper-source-review` at `42a0f150e`, on top of step 1. In **Literature → Paper PDF**, a scientist can retrieve a paper by DOI or direct PDF URL, upload a PDF when full text is unavailable, and reopen saved passages or figure panels. Every selection names its PDF revision. The paper and its saved evidence are private to the reader.

The Wheelock acceptance checks saved both Table 1 PS/PI cells and the Figure 2 Liver/MUFA caption and panel. Chromium reopened the panel after a reload, kept it aligned at 150% zoom, and returned to the selected table cell. Additional cases covered a repeated sentence, an image-only page, source replacement and a second user's access. Live acquisition succeeded for DOI `10.1371/journal.pone.0000308` and its direct PDF URL.

The durable branch is in [the workspace feature repository](../.fixit-worktrees/paper-intake). Use the full development checkout at `/tmp/cl-paper-intake-dev-581a53ef2` for routine work. When fetching a finished branch into the workspace repository, pass Git `-c fetch.unpackLimit=1` to keep the transfer in one pack on the shared drive. From its `server` directory, run `npm run test:paper-intake` for the scientific replay and source API checks, or `npm run test:paper-reader-browser` for the browser check. Both accept `WHEELOCK_PDF=/mnt/vast/home/brad/git/computable-lab/tmp/wheelock2007.pdf`. The browser suite accepts an optional `PAPER_LIVE_DOI` for a live publisher check.

Step 3 is implemented on `feature/paper-intake-drafts` at `200c6df4a`. Open **Literature → Paper Intake** or ask chat to download a paper by DOI or PDF URL and summarize its claims. Both paths use one actor-owned, versioned draft. The editor retains the original wording, reviewed statement, role and pooled-member identities, verified passages and selected figure panels. **Prepare selected findings for Save** records the reviewed revision and the chosen finding IDs.

The Wheelock browser check corrected the numerator in Literature and the denominator in chat, retained both Table 1 cells and the Figure 2 panel after a rephrase and reload, and prepared the scoped finding alone and alongside the broader claim. It exercised the actual PDF, native operations and storage with controlled model and ontology responses. The live inference provider was not part of this acceptance run.

Step 4 is implemented on `feature/paper-intake-publication` at `de7ca1b07`. In **Literature → Paper Intake**, review the finding and its evidence, select the finding and any broader claim, prepare the selection, and choose **Save selected claims**. For a calculated share, review the experimental unit, groups, measured pool, denominator coverage and molar basis. The receipt identifies the exact source and saved record revisions. A project link is optional and the new knowledge starts private to its author.

The Wheelock acceptance check saved the liver PS/PI finding and the broader claim together, retained the remaining candidate in draft, and replayed the estimate of 2.38× from the two reported abundance fold changes. The derived observation records unknown uncertainty and significance. A second intake reused the broader claim and retained separate assertion and evidence identities. Tests exercised stale review, a changed quotation, denied project writes, revoked evidence access, rollback partway through publication, and recovery of the original receipt after a retry.

Step 5 is implemented on `feature/paper-knowledge-find` at `23648c936`. **Literature → My knowledge** opens the claims the current user can read across projects. Find and native chat can search the saved roles and follow reviewed contributions. **Why this result?** opens the cited text, line numbers, excerpt hash and selected figure panel. The sharing preview offers the claim statement, its selected evidence with extracted paper text, or those records plus the original PDF.

The Wheelock check distinguishes a MUFA-class result in pooled liver PS/PI from an individual fatty acid or isolated PS, and requires a separately recorded agonist proposition for receptor-based searches. The two-user checks exercise claim-only access, evidence and PDF access, independent contributions to the same broader claim, and revocation of previously opened citations. Chromium opens Figure 2 through the saved Find result. These checks use the native tools and controlled inference responses.

Step 6 is implemented on `feature/paper-experiment-loop` at `06183f1e3`, on top of step 5. **Run → Results → Predictions and run evidence** freezes a whole-mechanism or named-edge prediction against a paper assertion. Review a published run measurement there to attach a new observation and assessment. The mechanism record lists its predictions and assessments across accessible runs.

**Literature → My knowledge → Observation datasets** freezes a comparison or per-biological-unit table and exports its JSON with an audit receipt. The Wheelock acceptance case reproduces approximately 2.4-fold from the two rounded group summaries. An independent synthetic comparison of 0.72-fold opposes the frozen increase. Failed QC is inconclusive. Find retrieves the 16-fatty-acid denominator result, and its coverage and denominator exclude it from the strict comparison. The per-animal task keeps group summaries out and accepts a documented individual fraction. The checks replay row lineage, retain the reported missingness symbols, isolate later inputs to a new snapshot, and deny reopening and exporting after a source grant is revoked.

The paper-intake component qualification passed 172 server and 45 app checks. The targeted regression suite passed 123 checks. Chromium exercised prediction capture, result review and authorized JSON download with the supplied Wheelock PDF in a disposable scientific repository.

A separate local checkout for hands-on testing is at `/home/brad/Projects/computable-lab-paper-experiment-loop`. The lab measurements in this acceptance case are synthetic. Deployment, a physical GC-FID run and model training are separate milestones.

## Wheelock 2007 acceptance case

Brad's claim is **“clofibrate increases the proportion of fatty acids that are MUFA”**. Preserve those words as the input claim. Use Wheelock et al. (2007), *Clofibrate-induced changes in the liver, heart, brain and white adipose lipid metabolome of Swiss-Webster mice*, DOI `10.1007/s11306-007-0052-8`. The supplied nine-page PDF is [wheelock2007.pdf](../tmp/wheelock2007.pdf) in the planning workspace. Its SHA-256 is `f9c1fde70100bfaa1ce2728aace373c5a5cf8e96abf55139fcb9f432a9d36840`. The local file is Git-ignored. Let the test runner accept a fixture path and verify the hash before using these reference locations.

The expected paper-specific assertion is that **MUFA made up a larger share of the fatty acids in the liver PS/PI fraction of clofibrate-treated male Swiss-Webster mice than in vehicle controls**. PS/PI is the paper's combined phosphatidylserine/inositol fraction. Five mice per group received clofibrate or vehicle daily for five days.

| Evidence to reopen | What it establishes |
| --- | --- |
| Table 1, PDF page 5 (printed p. 141), Liver → PS/PI row. Extracted line 6 gives the headers, line 22 the tissue, and line 31 the values. | MUFA abundance rose 3.1-fold and total fatty acids rose 1.3-fold in the same fraction. Dividing the reported rounded fold changes gives about 2.4 times the control MUFA share. Save the operands and label the ratio as derived from group summaries. Absolute percentages, animal-level ratios, and a significance test for the share are unavailable from this row. |
| Figure 2, PDF page 3 (printed p. 139), left column labeled **Liver**, middle row labeled **MUFA**, including the PS bars. Caption, extracted lines 18–19. | The caption says “The MUFA concentrations were substantially increased in all liver phospholipid classes, including cardiolipin (CL).” Save the panel and caption as evidence for the concentration change. The proportion calculation uses Table 1 for its denominator. |
| Discussion, PDF page 7 (printed p. 143), left column, extracted lines 44–46. | The authors report unchanged relative distribution of saturated fatty acids and MUFAs in the heart. Preserve the tissue and lipid fraction when presenting the liver result. |

These reference line numbers count blank lines in the page-local output of Poppler 26.10.0 `pdftotext -layout`. The app should generate its own line map and match the quoted text, table cells, and figure against the pinned PDF.

## Delivery sequence

Start in the integration checkout identified above. The supplied Wheelock PDF lives in the planning workspace. Pass its path to the test harness explicitly. Use a small redistributable PDF for unattended CI and the hash-pinned Wheelock source for scientific acceptance. Run write-path tests on a disposable scientific repository with two independent users.

| Step | Depends on | Deliverable to review |
| --- | --- | --- |
| 1. Scientific record contracts and replay | Existing record store and transaction owner | One manually curated Wheelock finding saved, recalculated, and reopened through native services. |
| 2. Paper source acquisition | Paper identity and locator contracts from step 1 | An authorized paper reader that reopens exactly the reviewed PDF, cells, passage, and figure region. |
| 3. Component and editable draft | Steps 1–2 | The same actor-scoped draft is discoverable from chat and Literature and survives reload. |
| 4. Production Save | Step 1 transaction and step 3 reviewed draft | One retryable Save receipt for the entire selection, including any requested broader claim. |
| 5. Retrieval and sharing | Step 4 committed records | Cross-project Find, inspectable evidence, and two-user sharing and revocation. **First release.** |
| 6. Run feedback and dataset | Steps 1, 4, and 5 | A prospective prediction, independent run result, reviewed assessment, and reproducible comparison-level export. **Second release.** |

### 1. Prove one citation survives Save and reopen

**First change.** Write a service-level acceptance fixture with a hand-selected Figure 2 caption and Table 1 cells. Use literal expected values from the source as the test oracle. Implement the schema extensions in `schema/knowledge/` and `schema/core/datatypes/source-citation.schema.yaml`, with object types, roles, permitted value shapes, and generalization semantics in a validated YAML registry. Add a versioned paper identity, source-experiment identity, measurement definition, and addressable observations. Extend existing record forms compatibly wherever they supply these contracts. A reference to a published experiment should survive several publications referring to the same cohort.

Pin the original request, the reviewed claim, the quantity's stable binding IDs, and both members of the pooled fraction. Link the two source observations and the derived result to the same experiment. Check that the operands use the same pool and comparison. Preserve the source symbols for coverage, detection and significance. Keep evidence citations optional on legacy publication-level records.

**Exit test.** Exercise a minimal operation through `server/src/transactions/recordOperation.ts`. Read back the claim, scoped assertion, two reported observations, and derived observation from storage. Run the existing divide operator in `server/src/compiler/derive/operators.ts` with the pinned transformation and operands; verify the displayed result is approximately 2.4-fold and its uncertainty stays unknown. Replace the source with a revised PDF and reopen the old citation again. Existing abstract evidence still renders at its recorded precision.

### 2. Acquire a paper and anchor text and figures

**Implementation.** Follow `server/src/ingestion/ProtocolSourceWorkbench.ts` for durable source selection and retry. Reuse `server/src/vendor-documents/pdfAcquisition.ts`, `server/src/ingestion/documentIntake.ts`, and the existing PDF viewer. Add paper DOI/accessible full-text resolution before download. Store immutable bytes with the existing blob owner and separate bibliographic identity from the content hash. Deduplicate retries for an actor's authorized source and distinguish new PDF versions at the same DOI.

Reuse the vendor workbench's content-addressed bytes, upload/download handling, extraction diagnostics, and PDF rendering. Give the paper its own bibliographic identity and access policy. A DOI resolves to a specific paper and an accessible full-text PDF. When only the abstract is available, show that status and offer PDF upload in the same draft. Continue after refresh or a failed download using the retained source selection.

Build a stable, page-local line map from the pinned extraction. Save the verbatim quote and text span. Label generated line numbers as **extracted lines**. For a figure, store the PDF version, page, normalized rectangle with a defined orientation, panel label, and caption citation. Offer panel selection in the viewer when automatic localization is uncertain. A saved crop must trace back to the original page. Surface OCR gaps and ambiguous matches for review.

**Exit test.** Open the Wheelock PDF by upload, select the caption and Figure 2 Liver/MUFA panel, reload, zoom, and recover both selections. Exercise DOI and direct-URL acquisition with an accessible PDF and the upload fallback with an unavailable full text. A repeated sentence, a two-column page, and a scanned page each produce an inspectable result or an explicit gap.

### 3. Register Paper Intake and give chat and the UI one draft

**Implementation.** Use `paper-intake` as the proposed component ID. Add a Paper Intake entry in `app/src/knowledge/LiteratureExplorer.tsx`. Register discovery and operations in `config/agent/interaction-adapters.yaml` and the component catalogue. Refactor the reusable extraction logic behind `server/src/api/handlers/KnowledgeAIHandlers.ts`; the paper path produces per-assertion evidence candidates. Keep the legacy abstract path as a regression fixture. Resolve terms through `server/src/resolve/ResolveSpine.ts` and reuse the picker pattern in `app/src/editor/material/ProductOntologyLinks.tsx`.

Implement native operations for opening or resuming a draft, selecting a source, extracting candidates, inspecting a claim with its evidence, patching a binding or figure selection, and submitting a reviewed revision for Save. Make the source version, stable candidate IDs, draft revision, proposed unresolved terms, and evidence gaps available to both the UI and chat. The acceptance path starts from the scientist's actual request to download a paper and summarize its claims; it also has a direct UI entry.

Use `scripts/scaffold-journey-component.mjs` and the contract in `specifications/journey-component-authoring.md`. Register ordinary-language discovery, inputs, operations, state inspection, and the saved output with the existing component catalogue and conversation runtime. Expose the component from Literature and from chat with an optional originating run or project. Retain the conversation, current paper version, selected claim, and edits across navigation and reload.

Adapt the abstract extractor to propose claim-level statements, qualifiers, evidence relationships, source passages, and ontology candidates from the full text. The server verifies each quote against the pinned page and each proposed identifier against the ontology resolver. Keep ambiguous terms editable as unresolved draft items. Show what came from the paper alongside the scientist's edits. Chat and the PDF review screen call the same native draft operations by stable claim and evidence IDs.

Display the natural sentence first. Let the scientist select the whole phrase, a binding, or a pooled member in the text. Reuse the material editor's ontology picker. Take role labels, value shapes, and picker filters from the selected object type and role definitions. Expose the same IDs and definitions to chat. A correction such as “change the denominator to all measured fatty acids” targets the denominator by binding ID and preserves the source wording, tissue, fraction, and figure selection.

**Exit test.** Supply Brad's exact claim in chat. Then say “Keep my original wording. Show me the claim supported for liver PS/PI, how you got the fraction change, and the liver MUFA graph.” Correct the numerator mapping in the UI and the denominator in chat. Rephrase the sentence so the quantity is its grammatical subject. After reload, selecting “MUFA” opens the same numerator binding, selecting “PS/PI” opens the pooled fraction, and selecting the assertion reopens both Table 1 inputs and the Figure 2 panel.

From the reviewed assertion, ask chat to draft the “can increase” claim. Show the proposed range and relationship beside the source finding. The scientist can save the finding on its own or include the broader claim and reviewed link in the same selection.

### 4. Publish the reviewed selection in one transaction

**Implementation.** Extend the step 1 native operation to take the reviewed draft revision, exact source versions, stable operation ID, and selected candidate IDs. Use the shared transaction and action journal in `server/src/transactions/recordOperation.ts` and `server/src/provenance/ActionContext.ts`. Resolve actor, ownership, grants, shared observation dependencies and optional project membership on the server. Add the reviewed assertion-to-broader-claim relation to `schema/knowledge/relationship.schema.yaml`. A failed commit publishes none of the selection; a lost response recovers the original receipt.

Recheck evidence anchors and current access at **Save selected claims**. Publish the accepted graph, its access policies, and any requested project link atomically. Return a receipt with the saved identities and versions. Preview, extraction, and edits remain recoverable draft operations. The old Literature Explorer's sequential record writes are unsuitable for this transaction.

**Exit test.** Save the scoped finding and the broader “can increase” claim with its reviewed relationship. Leave a third candidate in draft. Read back both targets, the original bindings, and the assertion-to-claim link from one committed graph. A lost response and retry return the original receipt. A concurrent edit requires reconciling the changed draft. An injected write failure leaves no partial graph. Reuse the broader claim for a second contribution and preserve each source's distinct assertion and evidence.

### 5. Make the saved knowledge findable and selectively shareable

**Implementation.** Add paper and knowledge sources to `config/agent/provenance-retrieval.yaml`, `config/agent/composable-graph-sources.yaml` and `config/agent/composable-graph-query.yaml`. Implement exact passage reopening in `server/src/retrieval/PassageAdapters.ts` and role-aware joins in `server/src/graph-query/GraphProjectionService.ts`. Update `config/agent/question-planner.yaml` for supported questions. Reuse `app/src/graph-search/QueryEvidence.tsx` and `app/src/shared/provenance/HistoryAndSources.tsx` for proof inspection. Chat and Find must call the same authorized readers.

Add a **My knowledge** entry using the existing claim browsing and Find surfaces. Extend the admitted source and query catalogs for paper passages, figure references, and the claim–assertion–evidence–source path. The existing extracted-document reader admits vendor PDF pages. Register paper sources explicitly and reopen citations through the same authorized reader. Make **Why this result?** open the exact passage or panel.

Index the quantity's named roles and its pooled fraction. An alias query for “monounsaturated fatty acid” should find the MUFA claim directly. A topic query for “unsaturated fatty acids” can show the same result through the broader class and explain the match. When asked “Did nervonic acid increase?” or “Did the share rise in PS alone?”, explain that Wheelock's cited PS/PI row measures the pooled MUFA class in the combined fraction. An answer about a particular molecule or an isolated fraction requires its own evidence.

Extend the existing Find projection, query catalog, and planner examples to traverse object bindings, reviewed assertion-to-claim relationships, and source citations. In **Why this result?**, label a structural match with the roles or ontology relationships it matched. For a question about support, follow a recorded evidence path and name the contribution. Qualify both behaviors using “MUFA in any phospholipid fraction” and “What supports the claim that clofibrate can increase MUFA share?” A PPARα agonist query also requires an accessible recorded relationship establishing agonism.

Use the existing sharing service. Show which claim, assertion, evidence items, and source access a proposed grant includes. Selecting a claim for sharing must leave sibling claim annotations private. Give the scientist a choice to include the underlying PDF when permitted, and honor separate grants for the original file. Recheck access in Find, chat, passage previews, figure crops, direct links, and source reopening after revocation.

Use `server/src/security/SourceReadService.ts` and the existing ownership and access services on each read. Exercise both share choices. A claim-only grant can show the shared statement and indicate that source inspection needs additional access. A grant that includes the required evidence and paper lets the recipient reopen the selected passage or panel. Enforce the source requirements on thumbnails, counts, cached hits, and direct downloads as well as on the main page.

**Exit test.** Brad finds a private claim from a second project without copying it. Collin initially gets no result or snippet. Brad shares one claim and its selected evidence with Collin's group. Collin can inspect the granted evidence, while the sibling claim, Brad's private mappings, and the conversation remain private. Revoke the grant and repeat the reads.

### 6. Close one experiment loop and export its observations

**Run integration.** Start from `schema/knowledge/mechanism-model.schema.yaml`, `server/src/knowledge/AssertionOutcomeComputer.ts`, and the existing run evidence panel in `app/src/graph/run-workspace/EvidenceAssemblyPanel.tsx`. Save the prediction revision before ingesting fixture results. Extend the native handoff so an outcome explicitly evaluates either a whole-mechanism prediction or a named edge. Attach the new evidence to that target with its readout, comparator, QC, timestamps, and source-experiment reference.

**Dataset integration.** Introduce a YAML dataset definition and implement eligibility in the existing analysis path. Consume authorized observation and measurement-definition revisions. Freeze the definition, inputs, row lineage, split keys, and exclusions using `schema/knowledge/analysis-run.schema.yaml` and `schema/knowledge/analysis-output-artifact.schema.yaml`. Rebuild the small comparison dataset, test access to both the snapshot and its exports after revocation, and retain a newly authorized snapshot when its inputs change.

Using the existing mechanism, run, measurement, and evidence records, link one paper-backed endpoint claim to a prospective run comparison. Record the prediction, ingest a labeled fixture measurement through the normal CL result path, and review the outcome. A controlled hepatocyte GC-FID comparison is a candidate for later hands-on validation when the lab can document its fraction preparation, coverage, independent biological units, controls, and QC. Label the specimen difference from mouse liver. The software test uses fixtures and can exercise both an overall mechanism prediction and an edge-specific prediction.

Materialize one comparison-level table from the Wheelock source and a documented compatible fixture. Add a deliberately mismatched fixture (a 16-species denominator or a total-lipid extract). Find must retrieve all biologically relevant results. The dataset builder admits only entries satisfying the declared specimen, fraction, basis, denominator and aggregation rules, and reports the mismatched field for every exclusion. Produce a separate exclusion report for the per-animal task. Use existing `analysis-run` frozen inputs and an `analysis-output-artifact` of kind `table` for the result.

**Exit test.** Reopen the paper assertion, the pre-result prediction, the lab result, and the assessment independently. An opposing valid outcome remains visible alongside the original finding. A failed-QC result is inconclusive. Revisiting the assumed mechanism shows which edge has new evidence. Rebuilding the dataset from the same authorized source revisions reproduces its values and row lineage. Later data become eligible only in a new snapshot.

## MVP release test

**Rollout.** Implement the additive schemas, registry, server readers, and transaction before enabling the new UI and chat entry. Run targeted schema, derivation, access, legacy abstract, and vendor-PDF regressions on the integration baseline. Register the new component and journeys in `config/agent/component-admission.yaml` and `config/agent/journey-qualification.yaml`; add the Find and source-reopening cases to the existing query and source campaigns. After registration, run `npm run qualify:component -- --id paper-intake` and `npm run qualify:journey -- --id paper-intake` for the proposed IDs. Record component, browser, configured-model and two-user results separately. Enable the new entry on a preview deployment, run the first-release walkthrough there, then admit it on the main deployment. Withdrawing admission stops new intakes while preserving saved records and compatible authorized readers.

**First-release walkthrough.** In chat, ask CL to acquire Wheelock's paper, extract the claims, map its terms, and save the graph with evidence. Correct one proposal, Save, then use Find from a different project to reopen the original Table 1 row and Figure 2 panel. Check both users' views before sharing, after a selective grant, and after revocation. For the second release, repeat from the saved claim through prediction, run assessment, and strict export with the deliberately mismatched fixture.
Prove vocabulary extension on a separate fixture. Define a biological-specimen type and add an optional **organelle** role using YAML and existing value shapes. Reload the registry. Verify the editor offers the type and role, chat can bind them, Save and reopen preserve them, and Find can query and explain the binding. Run those checks without editing a TypeScript enum, prompt, schema property list, or query switch. Reopen the earlier Wheelock assertion against the vocabulary revision it used.

Run the complete one-paper, two-claim, one-figure, two-user journey from the deployed UI with the configured model and two independently authenticated sessions. Record the original request, deliberately correct one model proposal, save, reopen from a second project, and verify sharing and revocation. Read back the stored graph and source hashes independently of the chat response. Run component and journey qualification, the existing abstract-intake and vendor-PDF regressions, and a keyboard and narrow-screen pass on the claim and figure review.

Use the following release checks with the Wheelock source and a separate, explicitly labeled test fixture for the cross-source comparison.

| Check | Passing result |
| --- | --- |
| Evidence read-back | From a second project, recover the liver PS/PI row, its two operands, the derived approximately 2.4-fold change, and the corresponding liver MUFA graph. |
| Discovery before generalization | Search with the fraction omitted. Find returns the scoped result, explains the bindings that matched, and creates zero scientific records. |
| Deliberate generalization | Save the “can increase” claim. From that record, reopen the reviewed **provides an example of** link, the exact Wheelock assertion, and Table 1. A query about consistency across fractions displays the limits of the available measurements. |
| Independent findings | Add a fixture assertion from another paper or run with a different outcome. Preserve its context and provenance. Confirm that Find distinguishes an opposing result on a comparable quantity from a result on a different measure or under a different comparator. |
| Sharing and revocation | Share the scoped finding and selected evidence with Collin's group. Collin can inspect the granted material. The private broader claim and its incoming or outgoing links stay hidden from his graph results, counts, and chat. After revocation, previously opened evidence is reauthorized on read. |
| Mechanism and experiment | Freeze an overall mechanism prediction before adding the run result. Score that pinned prediction on its criterion. Intervening edges keep their prior evidence until a discriminating test is reviewed. Ten citations of the same experiment still yield one independent experiment. |
| Model input | Recompute the Wheelock ratio from the two pinned operand observations. The animal-level export explains the exclusion. The deliberately incompatible fixture is discoverable and has a documented quantitative exclusion. “–”, “ND”, “NA”, and an unknown derived significance survive reload and export as distinct values or states. |
| Derived access | Include a private input in a calculation and snapshot. A user with access only to the paper cannot retrieve the derived value, snapshot download, or restricted rows through Find or chat. Withdrawing a grant also blocks future reads of previously materialized CL-managed outputs. Apply the same test to model artifacts and prediction serving at the modeling milestone. |

## Scientific records and ownership

| Record | What the MVP stores |
| --- | --- |
| Paper source | Bibliographic identity, acquisition method, exact PDF hash and version, versioned page text, and extraction coverage. A corrected PDF under the same DOI gets a distinct source version. |
| Semantic object | A locally identified scientific concept defined by its type and role/value bindings. A claim can reference one wherever it currently accepts a subject or object record reference. |
| Measurement definition | A versioned specification of how a source operationalized a semantic target. It links the specimen and fraction, analyte coverage, denominator rule, molar or mass basis, aggregation order, and available assay, readout, and derivation references. Published definitions may have explicit gaps. |
| Observation | An addressable reported, measured, or derived value with a measurement-definition revision, experimental unit, aggregation level, original values, units, uncertainty and provenance. Every derived observation links to its exact inputs and an executable transformation revision. |
| Source experiment | The identifiable experiment or cohort that produced an observation. A paper can describe several experiments and several papers can report the same experiment. Reuse existing run identities for CL experiments. |
| Claim | A reusable statement with subject, predicate, and object references. A deliberately generalized claim also records its intended range and force, such as “can occur in at least one fraction.” Reuse an accessible claim when the scientist agrees that meaning and scope match. |
| Assertion | A claim in a defined context, with its reviewed interpretation of observations. Record a prospective expectation separately from the assessment of what happened. |
| Evidence | A reviewed connection between an assertion and a source, such as a paper passage, figure, run result or QC record. Record whether the source supports, refutes, or assesses the assertion. |
| Relationship | A reviewed, directed link from a scoped assertion to a broader claim, describing what that finding contributes. It carries provenance and preserves the path back to the original evidence. |

Use the existing creator-private ownership policy. Opening intake from a project or run supplies working context. The scientist can explicitly link a saved claim to a project or share it with a group. Applicability and audience are separate decisions. A claim about clofibrate and PPARα can be reusable across projects while private to Brad. A failed standard curve stays scoped to its particular run even when several people can read it. Published ontology identifiers keep their shared meanings. Personal aliases, proposed mappings, and annotations follow their owner's access grants.

## Semantic objects for scientific noun phrases

A scientist can name a concept before an ontology has a class for the entire phrase. Give the phrase a local `semantic_object` ID. Its type and outgoing role/value bindings define its meaning. Values can reference existing CL terms with verified ontology mappings, other semantic objects, or a grouped value declared by the type. For Wheelock, create one quantity for **“MUFA share of fatty acids in liver PS/PI.”** Keep Brad's original, broader wording as the intake request. Introduce a reusable subobject when two records need to share or independently reference it.

This proposed YAML uses shorthand IDs and references to illustrate the shape. Implementers should resolve them through CL's existing term and record reference contracts.

```yaml
kind: semantic_object
id: quantity-001
type: defined_quantity
label: MUFA share of fatty acids in liver PS/PI
bindings:
  - {id: b1, role: measure, value: {term: molar_fraction}}
  - {id: b2, role: numerator, value: {term: monounsaturated_fatty_acid}}
  - {id: b3, role: denominator, value: {term: fatty_acids_in_pool}}
  - {id: b4, role: tissue, value: {term: liver}}
  - id: b5
    role: lipid_fraction
    value:
      grouping: pooled
      sourceLabel: PS/PI
      members:
        - {id: m1, term: phosphatidylserine}
        - {id: m2, term: phosphatidylinositol}
```

The claim triple is **clofibrate → increases → quantity-001**. A Wheelock assertion references that claim and records the organism, exposure, comparator, reported values, and derived change. Its evidence reopens the original Table 1 cells and figure. The increase has experimental support within that comparison. A second paper can reference the same reviewed definition and record a different outcome. Keep group-specific results off the quantity definition. When a definition changes scientifically, preserve the version used by each assertion.

The same object shape can describe a biological specimen (clofibrate-treated mouse liver), a process (mitochondrial oxidation of palmitate), a perturbation (inhibition of hepatic SCD1 activity), or a quantity qualified by a condition (intracellular NADPH under hypoxia). The MVP ships the Wheelock path and tests one additional type through the same registry and generic reader. RDF export can project an object as a node and its bindings as relations, retaining binding identities wherever text annotations address them.

Resolve “MUFA” and “monounsaturated fatty acid” to the same CL term. ChEBI identifies “unsaturated fatty acid” as a broader class. Oleic acid and nervonic acid are individual members of the MUFA class. Offer “monounsaturated fat” and “unsaturated fat” as candidate matches for review in context. Keep the original paper wording available when reviewing a mapping. [ChEBI monounsaturated fatty acid](https://www.ebi.ac.uk/chebi/CHEBI:25413)

### Extensible YAML vocabulary for object types and roles

Use the registry pattern in `schema/registry/constraint-vocabulary/`. Add schema-validated YAML definitions for **roles** and **object types**. A role has a stable, namespaced ID, label, definition, permitted value shapes, and optional ontology filters. Each type declares applicable roles, display order, cardinality, and validation rules. The defined-quantity type can select additional rules from the measure binding. Molar fraction requires one numerator and one denominator from the same analytical pool. A specimen type can declare organism, tissue, and treatment roles.

Store the type reference and bindings on each object. Each binding has a stable ID within the object, a role reference, and a typed value. Reordering bindings preserves their IDs. Resolve vocabulary references within the actor's access grants and pin the object, role, and type revisions at scientific Save. Keep the shipped vocabulary reusable across the lab and apply existing access grants to user or group extensions.

The server validates unique IDs and resolvable references in the YAML. The editor, chat tools, and Find consume the same resolved definitions. Labels, scientific roles, their applicability, and picker hints belong in data. Code implements the shared operations for resolving references, validating shapes, rendering bindings, and executing supported calculations. An additional role using an existing value shape is a YAML-only change.

### Text mentions and their targets

Store text annotations separately from the semantic graph. Each mention pins the text owner, revision, character range and offset unit, plus the target object revision and optional binding ID. A mention on a grouped member can also address its stable member ID. Allow overlapping spans. In the reviewed phrase, the whole phrase selects `quantity-001`, “MUFA” selects `quantity-001/b2`, “PS/PI” selects `quantity-001/b5`, and “PI” selects member `m2` within `b5`. Selecting “MUFA” shows **Numerator**, the parent quantity, the CL term, and its ChEBI link. This also works when the phrase is the grammatical subject of a rewritten sentence.

Keep mentions in Brad's original request, the editable assertion wording, and the pinned paper passage tied to their own text revisions. On a wording edit, carry a mention forward only when its new span and binding can be verified. Flag ambiguous spans for review. Editing prose preserves the existing graph until the scientist changes a binding.

## Generalizing claims across papers and runs

**In Find, an omitted role means any accessible match. In a saved claim, broader applicability requires an explicit scientific statement.** A role the source leaves unreported stays unknown. Searching broadly performs a read. Saving a generalization is a separate authoring action.

| Scientist's question or statement | Expected behavior |
| --- | --- |
| “What happened to fatty acid composition in liver?” | Find matches the liver and composition bindings and returns the Wheelock PS/PI result with its conditions and source. |
| “The MUFA share increased in liver PS/PI in these mice.” | Save the scoped assertion with the comparator, numerator, denominator, and evidence. One Wheelock quantity is sufficient. |
| “Clofibrate can increase the MUFA share in a liver phospholipid fraction.” | On request, save or reuse a broader claim. Its scope says **at least one** liver phospholipid fraction. Link the reviewed Wheelock assertion as **provides an example of**. |
| “Clofibrate generally increases MUFA share across liver phospholipid fractions.” | Keep this as a distinct claim a scientist can investigate. Show the fractions with comparable share measurements and those with missing denominators. The PS/PI row alone leaves consistency across fractions open. |

For a proposed generalization, show what is held fixed and what is broadened. In the example, retain treatment, liver, molar-fraction measure, numerator, and denominator. When the scientist saves the broader claim, reuse or create a target whose lipid-fraction binding denotes the class of liver phospholipid fractions. The original assertion keeps its pinned PS/PI target. Store the broadened role, its domain, and the meaning of “can” on the new claim through a schema-validated YAML vocabulary. Include these in claim matching so “can,” “generally,” and “every” remain distinguishable. Read legacy claims without stated scope as unspecified.

Use the existing `schema/knowledge/relationship.schema.yaml` record for the reviewed link. Extend its endpoint and verb validation to admit an assertion as source and **provides an example of** for a claim target. Keep relationship meanings in YAML and apply the same definitions during Save and query projection. Save exact assertion and claim revisions and the decision provenance. The resulting evidence trail runs from the broader claim through the contributing assertion to its paper passage, table cells, figure, or run result.

When another paper or run reports a different direction, retain both assertions and compare the measured quantity, units, pool, exposure, and comparator. Expose any material difference or missing information. A decrease under another condition can qualify where the effect occurs while remaining compatible with a claim that an increase *can* occur. Show the individual contributions, including inconclusive ones, and their sources.

## Knowledge that accumulates through experiments

**Operational definitions travel with results.** The semantic denominator names the fatty-acid pool of interest. The measurement definition says which species actually entered the sum, on what basis, and how values below detection were handled. Preserve an explicitly panel-specific biological claim when the panel itself is part of the scientific question. PS alone and pooled PS/PI denote different targets. Two laboratories can aim at the same pooled target with different panels. Decide quantitative eligibility for each dataset using both the semantic target and operational definition. A compatible readout or shared term alone cannot settle eligibility.

**Assemble mechanisms claim by claim.** Reuse `schema/knowledge/mechanism-model.schema.yaml`, whose edges reference atomic claims. An illustrative feedback hypothesis connects receptor activity to gene expression, the encoded enzyme to the abundance of a specific lipid, and that lipid back to receptor activity. Record the gene-to-product identity relationship, compartment, direction, and timing where known. Keep each edge's claim, supporting and contrary assertions, and evidence separately inspectable. The pooled Wheelock measurement bears on a downstream phenotype. Testing a particular lipid's effect on the receptor requires a readout and intervention that address that edge. Treat the loop as a hypothesis assembled from those claims.

**Record what was predicted before seeing the outcome.** A prediction can target a pinned mechanism revision as a whole or a particular edge claim. Freeze the expected readout, intervention, comparator, time point, evaluation criterion, and the knowledge versions consulted. An endpoint can agree with predictions from several competing mechanisms. Attach that evaluation to each prediction actually made. A claim that an intervening edge was tested needs its own discriminating measurement. Corrections and retractions retain the original trail.

**Identify the source experiment independently of its citations.** Track the original cohort, arms, sample reuse and independent biological unit when reported. A review article referring to Wheelock adds a citation to that experiment. A reanalysis adds a derivation from it. Both retain the same origin. If cohort overlap or source identity is uncertain, retain the uncertainty and flag it when counting independent evidence or splitting datasets.

## From evidence to model inputs

Give each reported or derived observation a stable reference and revision. An existing measurement or immutable artifact row with a stable key can provide that identity. A dataset row is a projection. Keep the following metadata when reported and represent gaps explicitly.

| At intake | Preserve for later use |
| --- | --- |
| Design and timing | Source-experiment ID, biological unit and grouping, replicate links, treatment, comparator, exposure and read time. Distinguish publication or public-availability date from the time this observation entered CL and the time of later revisions. A prospective replay uses only information available to CL at its cutoff. |
| Quantitative definition | Pinned measurement definition and method, original values and units, aggregation statistic and level, group sizes, uncertainty type and value, and exact source locator. Retain the source's symbols and legend. |
| Measurement and inference status | Track coverage (analyzed, unmeasured, unreported), detection (detected, below detection, unknown), and statistical assessment separately. Wheelock's Table 1 distinguishes “–” (no change in the table's reporting convention), “ND” (not detected), and “NA” (not analyzed). A dash supplies neither a zero nor an exact fold change of one. |
| Calculation | Save the result as a derived observation with ordered input-observation revisions, a versioned executable transformation, parameters, units and output provenance. Preserve originals so another transformation can use them. Reuse CL's derivation and analysis machinery. |

For Wheelock, the source operands are the rounded treated/control fold changes 3.1 for MUFA and 1.3 for total FA. Re-executing division gives 2.3846… internally; display **approximately 2.4-fold**. This estimates the fold change in the ratio of group means. The mean of individual animals' MUFA fractions and the uncertainty or significance of the derived ratio cannot be recovered from these operands. Keep those values unknown.

For one modeling question, create a versioned YAML dataset definition. Declare the unit of observation, eligible sources, outcome, features available at prediction time, compatibility and missing-data rules, and the independent group used to split data. Materialize an authorized snapshot through CL's analysis-artifact path with source revisions, transformation version, exclusions and reasons, and row-level provenance. Downstream reads and sharing must respect access to the contributing records. An earlier prediction must be reproducible from the information available when it was made.

Make eligibility decisions reproducible. Report direct inclusion, inclusion through a named validated conversion, exclusion, or unresolved compatibility with the specific reason. Unresolved coverage stays outside a strict quantitative dataset. Each sensitive derived value, snapshot, export, and future model artifact retains its transitive source dependencies. Enforce current access across those dependencies when reading, sharing, downloading, or serving model predictions. Revoke access to affected CL-managed outputs when a required grant is withdrawn. Record the version and recipients of an authorized file export because a delivered copy cannot be recalled.

For Wheelock, a dataset of **treated-to-control MUFA-share fold changes** can contain one group comparison derived from two reported fold changes. A dataset of **absolute per-animal MUFA shares** must exclude that Table 1 row with a reason. Retain the reported five animals per group as metadata. A lab dataset can include animal-level rows when those actual measurements exist. Keep technical replicates and repeated measures linked to their biological unit. Split by whole experiment or study, keeping related samples together across that boundary.

## First predictive modeling milestone

Choose a question with enough independent experiments to test it, for example how the treated-to-control change in liver PS/PI MUFA share varies with exposure. Train a simple baseline, reserve complete experiments for evaluation, and save the split, model artifact, environment, and metrics. Then freeze a model prediction for a new run before its result arrives. Compare it with the eventual measurement and the baseline. A weak prediction is an informative outcome of this test.

CL already has a standard-library fixture for training, saving a model artifact, and consuming it in another analysis (`server/python-executor-service/fixtures/ml-chain/README.md`). Qualify a PyTorch environment on the same frozen dataset and existing analysis runner when the prediction task warrants it. The framework choice, mechanism simulation, and predictive performance are separate from proving that the knowledge layer can supply valid observations.
