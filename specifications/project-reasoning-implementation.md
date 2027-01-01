# Project reasoning and scientific memory

*Implementation specification and inventory · 20 December 2026*

**First outcome.** An authorized reader can open a project, see the competing explanations, follow a decision back to the observations and judgments that motivated it, and reconstruct what was known before the explanation changed. The record remains understandable without the original conversation.

This is the first slice of [Scientific Method and Knowledge](scientific-method-and-knowledge.md) and [Computable Lab as an AI Harness](computable-lab-as-an-ai-harness.md). It implements attributed project reasoning and deterministic history in the study editor's project workspace. The workspace also offers current record discovery and read-only AI retrieval over an attributed history.

## What the existing system can reconstruct

| Existing contract | Recoverable meaning | Missing information |
|---|---|---|
| [Study](../schema/studies/study.schema.yaml), [experiment](../schema/studies/experiment.schema.yaml), [run](../schema/studies/run.schema.yaml) | Project membership, optional experiment grouping and run identity. A study is the existing project. | Membership alone cannot establish why a particular comparison mattered. |
| [Relationship](../schema/knowledge/relationship.schema.yaml) | Project investigates, assumes or depends on a claim. A run can test, support, contradict or qualify one. | A link does not establish a dated change in the team's interpretation. Preserve the provenance of suggested links. |
| [Claim](../schema/knowledge/claim.schema.yaml), [assertion](../schema/knowledge/assertion.schema.yaml), [context](../schema/core/context.schema.yaml) | Reusable proposition, contextual prediction or assertion, and the circumstances that give it meaning. | A working explanation may span several claims and change while the original prediction remains fixed. |
| [Evidence](../schema/knowledge/evidence.schema.yaml), [analysis revision](../schema/knowledge/analysis-revision.schema.yaml) | Cited results, context, quality, support, refutation or inconclusive assessment and versioned analysis. | Source counts do not establish independence. The judgment connecting findings to a project decision needs attribution. |
| [Mechanism model](../schema/knowledge/mechanism-model.schema.yaml), [experiment narrative](../schema/studies/experiment-narrative.schema.yaml) | Claim-backed explanations and an ordered, curated account of one experiment. | The reason the team moved from one experiment to another crosses narrative boundaries. |
| [Scientist intent](../schema/workflow/scientist-intent.schema.yaml) and the Event Graph | Formal action vocabulary, plans and operations. | An investigative question is meaningful before a formal action is chosen. Keep the purpose separate from the action vocabulary. |
| [Assertion outcome computation](../server/src/knowledge/AssertionOutcomeComputer.ts) and [retraction diagnostics](../server/src/knowledge/RetractionCrossReferenceFlagger.ts) | Derived comparisons and warnings about withdrawn dependencies. | Neither establishes that an investigator adopted a conclusion. |

A reader can already trace a run to a claim and from a contextual assertion to its evidence where those links exist. Study claim IDs, inline relationships and independent relationship records can overlap. Resolve by stable identity, verb and scope. Preserve distinct sources and conflicting assessments. A legacy claim ID alone supplies no verb. Never infer a group's historical belief from a current link.

## The minimal addition

The optional ordered `study.inquiry` contains project-authored statements. This keeps the study's permissions, record revision and ordinary save path. It does not list child experiments or duplicate their contents. Existing studies require no migration. No historical statements are manufactured on read.

Each entry has a stable ID within its project, a type, the author's wording, server-recorded actor and timestamp, and an optional occurrence date. A question starts a line of inquiry. Other entries reference its ID. The entry types are question, hypothesis, prediction, observation, interpretation, gap, decision and intent. These are authored statements. A note about a result does not create a measurement, a canonical claim or an approved method.

| Connection | Constraint | Reader experience |
|---|---|---|
| Question membership | A statement joins an earlier question in this study. | Switch questions without combining their judgments. |
| Basis | Link zero or more earlier entries within the same question. | Follow **Based on** toward the reasons and **Informed** toward consequences. |
| Revision | A new hypothesis can replace one current hypothesis with a recorded rationale. | Prior wording remains available. An independent hypothesis coexists until separately revised. |
| Assessment | An interpretation can name a hypothesis and judge support, challenge, qualification or inconclusiveness. Require a basis or source. | Show who made the judgment. Keep contrary evidence visible for current hypotheses. |
| Source | One existing readable record ID and its reviewed content revision per entry. | Check the source on demand. A mismatch or unavailable source cannot silently become a different citation. |

Questions may be exploratory. An observation can be saved without an accompanying hypothesis. The first slice groups entries under a question, so a free-standing observation can still be recorded through the existing experimental record before anybody links it to an inquiry.

### Write boundary

1. Load the project through its ordinary authorized record read. Edit a draft locally. No AI call or automatic write is necessary.
2. Show the proposed wording, links and any source identifier to the author. The project audience will see that identifier and the author's text. The referenced record retains its own access checks.
3. **Save entry** sends the prior study payload plus one new statement and the reviewed study revision. The [record handler](../server/src/api/handlers/RecordHandlers.ts) checks permissions and [validates the append](../server/src/knowledge/ProjectInquiry.ts). The caller cannot backdate authorship, rewrite earlier statements, introduce dangling relationships or link an unreadable or changed source.
4. The existing schema, lifecycle, lint and revision checks govern the write. On conflict, retain the draft and let the author reload before resubmitting. A save records a judgment within this study. It neither operates equipment nor authorizes a release.

History protection here covers the ordinary study record API. It is not an immutable audit store. Direct storage writes, deletion, retention and regulated signoff remain separate governance concerns. Full-study updates grow with the history. Measure read size, write cost and editing conflicts before expanding to large or highly concurrent investigations.

### Read boundary

The [history projection](../app/src/knowledge/inquiry/history.ts) takes a question and an optional last included entry. First select the ordered prefix. Only then resolve revisions, current hypotheses, the last gap recorded, latest decision, next investigation and reverse links. Server append order breaks timestamp ties. Occurrence dates provide context and never reposition a late entry in an earlier account. The cutoff selector is a navigation aid across the full history, not an access boundary.

A hypothesis stays in the working set until explicitly revised. Mentioning a gap in a decision does not resolve it automatically. The current view does not grade the hypotheses, count votes, invent missing explanations or promote an AI suggestion. A source check looks at current accessibility and revision. It cannot reopen an older source snapshot in this slice.

## Rehearsal with the two-site project

Use **Explore example** in a project without inquiry entries. The read-only [example](../app/src/knowledge/inquiry/example.ts) contains fourteen statements. It never adds them to the project.

1. At the first interpretation after Experiment A, verify that two explanations coexist and the later decision is absent.
2. After Experiment B, inspect the objection about the short shared period. Experiment C occurred earlier but had not been entered. It must be absent from the earlier reasoning and its reverse links.
3. Return to the current view. Follow the decision to the revised hypothesis and inspect the original wording and rationale. Follow the two interpretations to B and C. The two exports have a common origin.
4. Follow the gap forward to the next investigation. Distinguish the recorded intention from a scheduled or completed experiment.
5. In a disposable study, add a decision and reload. Confirm attribution and unchanged earlier entries. Test stale saves, source access loss and narrow layouts.

The [browser check](../scripts/check-project-inquiry.mts) uses Chromium, the actual React component and record handlers, and an isolated in-memory store. Run it with `tsx scripts/check-project-inquiry.mts` from the repository root. No running laboratory service is needed. [Server tests](../server/src/knowledge/ProjectInquiry.test.ts) cover schema and handler boundaries. [UI tests](../app/src/knowledge/inquiry/ProjectInquiry.test.tsx) exercise time, navigation, example isolation and draft recovery.

## Read-only project evidence and AI

The [workspace](../app/src/knowledge/inquiry/InquiryEvidence.tsx) calls a single [read handler](../server/src/knowledge/InquiryRead.ts) through `POST /records/:id/inquiry`. All actions require a resolved user, a readable study and its current `expectedSha`. Authorization checks share one request-scoped ACL snapshot. Responses are private and uncached.

**Browse linked records** uses `action=links` on demand, including before the first question. It follows present-day experiment membership, narrative entries, runs, project and run relationships, claims, assertions and evidence. Readable links retain their verb, origin and revision where available. The view flags retractions and repeated evidence source IDs. Distinct IDs cannot establish independence. A pinned reference must match its source. A missing or inaccessible target can leave a general coverage warning. Discovery scans up to 2,000 candidates per kind and returns at most 200 records and 500 links, with a warning on truncation. Only plain IDs and simple `usrl:kind/id` narrative references resolve here.

To cite a record, open **Add a source or occurrence date**, browse, choose the record and check its current revision. Save rechecks access and revision. Historical views hide today's project links.

Outside the shared project pane, the standalone **Ask AI about this history** reader uses `action=ask`. The server rebuilds one question through the specified inclusive cutoff from the checked study. It sends the recorded entries and only matching, readable source descriptors to the configured inference profile. The default change question requires a recorded revision with a rationale or a decision with a basis. Each request starts fresh. Changing the period clears the result.

The model selects up to six entry IDs. The server rejects out-of-scope citations and adds direct reasons, previous hypotheses and cautions. The interface renders the authors' wording and opens each entry for inspection. Passage relevance still depends on the model. This focused reader has no tools, write operations, general chat history or generated narrative. A missing or changed source leaves the study author's own statement available to study readers. The offline example makes no AI calls.

The [read tests](../server/src/knowledge/InquiryRead.test.ts) compare two readers, stale pins, shared origins, withdrawn evidence, invalid scopes and future citations. The browser check uses a simulated model and verifies selection, cutoff changes, source review and persistence.

## Project conversation

Choose **Discuss in project chat** beside the inquiry or **Use project history** in the project chat pane. The [shared composer](../app/src/agent/HarnessChatPane.tsx) shows the question and inclusive cutoff. Ask why the team changed its mind, then ask which objection mattered. Click a citation to inspect the entry, author, basis and pinned source. Expand the references to see the original wording and cautions.

The [discussion](../app/src/knowledge/inquiry/InquiryConversation.tsx) sends `action=ask` with `discussion=true`. Each turn repeats project authorization, revision validation, historical projection and source checks. The last six answered questions and their cited entry IDs can clarify references. The server excludes prior model prose, source labels from previous turns and ordinary chat history. Each AI point needs visible citations. Citation checks establish that an entry exists within the period. The reader judges whether the wording supports the interpretation.

The discussion has no write tools or durable messages. Changing the question, cutoff, revision or thread clears it and aborts pending requests in the client. **Return to project thread** restores the ordinary conversation and its unsent draft. The [workspace test](../app/src/event-editor/projects/ProjectWorkspacePage.surfaceChat.test.tsx) exercises these controls and checks that late replies stay out of earlier periods.

## Reviewed proposals

Open a current inquiry and choose **Discuss in project chat**. Enter instructions in the message field, optionally select a particular working hypothesis in **Draft target**, then choose **Draft reasoning entry**. With an empty message after a discussion, this suggests an interpretation of the recent exchange. Historical views and the offline example cannot request proposals.

The [proposal service](../server/src/knowledge/InquiryProposal.ts) accepts a short instruction, up to six previous questions with citation IDs, and the project, question and revision. The model sees project-authored entries without source descriptors. It can suggest a hypothesis, interpretation, decision, gap or intent. A revision needs a current hypothesis and rationale. At least one earlier entry must supply the basis. The server validates the suggestion using the normal append rules on an isolated copy. No record changes during generation.

Review the current hypothesis, recorded assessments, latest gap, proposed wording and selected basis in the ordinary editor. **Reject suggestion** closes the review without a project write. **Accept and save entry** sends the inspected draft through the study update handler. The handler checks the actor, project revision, question, entry identity, supporting source revisions and access. It preserves the previous hypothesis and stamps the reviewer, time, model, reviewed revision and whether the draft changed. The model has no authority to approve the scientific interpretation.

The server keeps a bounded in-memory receipt containing metadata and a digest of the original suggestion. Receipts expire after one hour and are lost on server restart or eviction beyond 512 pending receipts. Rejected wording and chat transcripts stay out of the project record. A stale suggestion requires fresh review. The [Chromium check](../scripts/check-project-inquiry.mts) exercises rejection, editing, acceptance, provenance and reload on a disposable study.

## Experimental intent

A scientist can follow a recorded gap to a proposed experiment and later recover why that experiment was started. Scientific purpose belongs to the project history. Protocol actions and instrument events have separate contracts.

1. Open a gap under **Project reasoning** and choose **Define next investigation**. Describe the distinction to clarify. Saving adds an attributed intent with the gap in its basis. Alternatively, select **Investigate** for the gap in project chat and request a draft. The selected gap must remain part of the reviewed entry.
2. From a saved intent, choose **Propose experiment**. If several gaps informed that intent, choose the one motivating this experiment. Enter a title and the decision the result could inform. Cancelling here preserves the recorded intent.
3. **Create draft experiment** creates one ordinary [experiment](../schema/studies/experiment.schema.yaml). The [purpose link](../server/src/knowledge/ProjectInquiry.ts) identifies the project revision, question, gap and intent and records the prospective decision. The server checks project read and write access, the reviewed revision, ordered membership and the explicit basis link. Later edits preserve the original purpose and parent. Existing experiments without this link still work.
4. Review **Why this experiment?** in the [experiment editor](../app/src/event-editor/create/RecordEditPanel.tsx). The original question, gap and purpose resolve through the viewer's project permissions and stable entry IDs. A later project entry cannot substitute a newer purpose. The current gap and intent views list only readable linked experiments. Historical views exclude current links and creation actions.

A new draft leaves the gap open. It creates no protocol, run, event graph, result or scientific conclusion. The [browser check](../scripts/check-project-inquiry.mts) uses a disposable study to test creation and rediscovery after reload. The [server tests](../server/src/knowledge/ProjectInquiry.test.ts) cover access changes, stale revisions, mismatched questions, unlinked gaps and preservation on edit.

## Experimental design

1. Open a draft experiment with a reviewed purpose. Choose **Design a local protocol** to see existing designs and a searchable catalog. The [design service](../server/src/knowledge/ProtocolDesign.ts) ranks readable project and shared records by overlap with the question, gap, intent and decision. A review includes up to 16 eligible protocols and 20 supporting records. A controlled parent must be effective.
2. Choose **Compose manually** or **Suggest design**. Only the latter sends the purpose and catalog metadata to the configured model. The model has no tools. It can suggest a title, rationale and up to eight distinct source selections with reasons. The server validates membership and structure. The scientist judges applicability and checks for contrary evidence.
3. Review each excerpt and edit or discard the proposal. One parent supplies the inherited method. Other protocols, active local practices, claims and assertions provide context for individual design choices. Their text never becomes steps. Discarding creates no records.
4. **Save local draft** checks project and experiment write access, source visibility, eligibility and revision tokens again. The server pins the experiment and cited records, then creates a [local protocol](../schema/workflow/local-protocol.schema.yaml) linked to the experiment. The review stores source IDs, fields, revision references and reasons. A server-held suggestion receipt records model attribution and whether the scientist edited the proposal before acceptance. After a server restart or receipt eviction, request a fresh suggestion.
5. Reopen a saved draft to inspect **Original scientific purpose** and **Design sources**. The editor reads the pinned parent. A changed source keeps its original excerpt with a warning. Current permissions govern access to the snapshots. The saved reasons and source IDs are visible to readers of the local draft.

The [handler tests](../server/src/knowledge/ProtocolDesign.test.ts) and [browser rehearsal](../scripts/check-project-inquiry.mts) exercise the review boundary. Saving does not create a run, an event graph, a result or a change in scientific interpretation. Compilation and execution remain separate.

## Outcomes and interpretation

Open the saved **Next investigation** in the current project history and choose **Record outcome**. This action is available from an intent because the same question can motivate multiple experiments. The [outcome resolver](../server/src/knowledge/InquiryOutcome.ts) follows explicit links, checks each record against the current reader's permissions and offers two paths.

- A completed project run identifies an experiment with this intent, a local protocol with the same design basis and a distinct executed graph containing reported events. A planned graph alone cannot supply an outcome.
- **Use an analysis output** accepts an output artifact ID. Its successful analysis must list that output and have a readable input whose data reference names the completed run. All distinct input records are included, up to 32. This establishes a contribution from the run. Other inputs may have different origins.

Review the linked records and write what was observed. Saving rechecks the chain and preserves immutable snapshots of the run, experiment, design, result and any analysis and inputs. **Outcome provenance** shows the reviewed records and flags subsequent changes. The run identifies a local protocol by ID. Its review snapshot establishes what the scientist saw when recording the observation. It cannot prove the exact version used during execution. Observation text and record identifiers are shared with project readers. Reading a snapshot still requires access to its source.

Choose **Write interpretation** or select a current hypothesis and **Suggest interpretation**. The model receives project-authored reasoning with source and outcome references removed. It receives no event payloads, input files or analysis output bytes. The server verifies the observation trail before requesting a suggestion and again on acceptance. The draft must cite the selected observation and assess the selected hypothesis. Edit the wording and bearing, including an inconclusive judgment, or reject the suggestion. Rejection leaves the recorded observation intact. A changed or unreadable trail blocks AI acceptance.

An accepted interpretation leaves the working hypothesis unchanged. **Revise assessed hypothesis** opens a separate review that requires a new statement and a reason and preserves a link to the interpretation. The scientist can also leave the question open. The [browser rehearsal](../scripts/check-project-inquiry.mts) follows the revised hypothesis back to the recorded observation after reload. [Handler tests](../server/src/knowledge/InquiryRead.test.ts) cover inaccessible sources, mismatched run links, stale proposals and analysis lineage.

## Subsequent work and acceptance boundaries

**Expand the history model when needed.** Address branching revisions, withdrawals, corrected statements, explicit gap closure, multiple pinned sources and cross-project sharing. Preserve the original IDs, source permissions and historical views if entries move out of the study record. Verify export and reconstruction before any migration.
