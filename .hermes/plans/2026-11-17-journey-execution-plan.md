# Journey integration execution plan

2026-11-20: the proposed rollout of the Conversation Controller across the
complete corpus is tracked in
[the controller rollout plan](2026-11-20-conversation-controller-corpus-rollout.md)
and `test-prompts/conversation-controller-rollout.yaml`. The delivery notes and
original integration sequence below retain their historical scope.

2026-11-19 DNA slice 2: primer/probe selection and inline DNA ingestion now feed a
native FormDraftService review of pinned sources and contextual roles. Existing
MAFFT fragment mode compares both orientations while preserving the saved backbone;
scores, ambiguity, gaps and unmapped bases remain explicit. The existing analysis
run/artifact chain stores results, including storage-backed data, and comparison
URLs restore the selection and overlay without execution. See
`specifications/oligo-placement.md` for the contract and acceptance evidence.

2026-11-19 DNA slice: the focused `/ingestion/dna/:studyId` journey now starts with
reviewed multi-sequence ingestion, files accepted sequences to the project, stages
an immutable collection through FormDraftService, runs the existing MAFFT adapter
only on explicit Run, and reopens saved selection/results from the server. Marker
matching is configurable and advisory; selection remains editable. Real MAFFT,
reload without scientific writes, and phone conversation continuity are covered.
The longer NCBI search/checkpoint declaration and primer/probe overlay remain
separate work; this slice does not claim those capabilities are implemented.

Work from the local integration checkout at `3b4f44169` on a dedicated branch and worktree. Drive the existing app and server against disposable local records. No Hermes scheduler is required. Keep searches, test output and build caches local. The current app and server dependency directories resolve to VAST, so provision local dependencies in the worktree before running the browser suite.

## Starting evidence

The November 16 architecture map is in the VAST main checkout under `.hermes/plans/2026-11-16-journey-architecture-map-and-integration-next-steps.md`. Its inspected lane tip `c08b93cfe2` and both named noun-creation commits `2fe105a79` and `98c56803f` are ancestors of local HEAD. The two conservation commits cited there are absent from this local object database. Check the original refs and reports before scheduling that work.

Material draft acceptance already calls `resumeNounCreateJourney()` in `server/src/drafts/FormDraftService.ts`. The result can carry a delta, but `PendingIntentStore.attachDelta()` validates and returns a delta without persisting it. The accept path can also substitute `unobserved` for a missing revision. These are concrete places to exercise on restart. The production compile route still calls the compiler without a surface registry, and dispatch currently returns an authorization decision.

## Acceptance sources

| Source | How to use it |
|---|---|
| `test-prompts/creation-journey.md` | Start from the Event Editor with A2–H5 selected. Exercise the vendor and ontology alternatives, local formulation and inventory, and local product/sample creation. Each path must return the appropriate accepted identities to the original request. |
| `test-prompts/AI-Chat-Corpus2.md` and `corpus-manifest.yaml` | Use the original utterances and the manifest's entry state, human choices, visible outcomes, record read-backs and interruption cases. Keep the run state across dependent prompts. Prompt 8 is explicitly deferred. |
| November 16 map, sections 6–7 | Drive the minimal sequence collection/alignment example and the example of one well group with different roles under two readouts. The exact filename `journey-architect.md` has not been located. Confirm its identity before marking that separate case covered. |

## Implementation order

1. **Establish a reproducible baseline.** Record the served app/server revision, tool availability and seed record IDs. Run Prompt 1 through chat, preview, Apply and cold reload. Read the graph and backing instance and confirm its generic definition. A prior browser receipt exists in `test-prompts/generic-labware-binding-handoff-20261116.md`. Then run Prompt 1b and the missing-DMEM case from clean entry states, recording the first point where the visible or persisted result diverges. Run the existing focused compiler, draft acceptance and checkpoint tests alongside the browser drive.

2. **Finish one noun detour through the real UI.** Use Prompt 1b as the first implementation slice, following the November 15 vendor-backed labware ruling. Trace the existing declaration, draft creation, origin checkpoint, accepted definition and vendor-product references, and fresh placement proposal. Validate output roles, identity and observed revision against the accepted draft's actual writes. Persist the completion receipt and context delta so a new process can reconstruct the return. Keep resume and Apply as separate user actions. Pass when a reload before commit and a restart after commit/before acknowledgement both recover correctly, a double accept or competing resume produces one effect, and the resulting deck instance references the accepted definition. Cancellation, a wrong-role return and a deleted or stale dependency must leave the original action unapplied.

3. **Complete the shared compiler and execution path as the slice needs it.** Add explicit producer-step/output bindings and descriptor port checks to the existing journey document, lint and compiler. Account for existing declarations and saved plans. Pass the semantic surface registry at the production boundary. Resolve input revisions and permissions on the server immediately before invoking the existing operation owner. Configure policy and evidence storage at startup, and retain receipts and versioned outputs through retries. Test via HTTP that an authorized operation executes once, including across restart, and that wrong, staged, stale, unresolved or unavailable inputs and invalid surfaces cannot cause a write. Preserve decision-only behavior for any existing callers that request a policy check.

4. **Finish the creation alternatives and corpus workflow.** Apply the same return path to the DMEM request. Verify the original wording, plate, all 32 selected wells, quantity and fresh preview survive a detour. Check each acquisition strategy's required records and provenance independently. Then drive the active corpus scenarios through Prompt 7 with the manifest's continuity rules. Verify composition and well tooltips, timeline persistence, protocol ingestion and attachment, and reservoir transfer by reading back the affected records. Exercise each scenario's documented retry or interruption. Keep independent fixture runs for branches with incompatible initial states.

5. **Prove reuse on a second work surface.** For the map's minimal sequence journey, use a benign public teaching dataset, retain a search observation, complete a human selection against a collection created by the real service, and resolve its pinned members through the record-revision service. Use the existing alignment operation and results surface. Verify the alignment's input collection revision, rendered artifact and restored selection after reload. Change the collection and verify dependent work becomes stale. Track the map's later conservation and assay work separately, including recovery of the missing branch history.

6. **Finish the task UI and plate example.** Mount the current decision, artifact and next action on the existing surface. Use the existing journey card and navigation registries. Restore the task after reload and make accepted outputs inspectable outside chat. Suggest a follow-on only when it fits the objective and declared capability state. For the plate example, assign the same well group two readout-scoped roles. Switch readouts, reload, and verify membership stays stable while role and justification change. Show expected behavior and observed evidence separately.

## Delivery criteria

Each slice gets a focused regression test and a browser drive against the served revision. Retain the original prompt, the user's decision, a screenshot of the result, the record or artifact IDs with revisions, and the state after cold reload. Use controlled fixtures for repeatable failure tests and record any unavailable external dependency in the live drive. Run the repository typecheck and relevant app/server suites, identifying pre-existing failures against the baseline. Report implementation, deployment and browser verification separately.

The first reviewable delivery is one successful Prompt 1b placement recovered across interruption, accompanied by its read-back and a still-passing generic Prompt 1. It is small enough to review before applying the mechanism to the rest of the corpus.
