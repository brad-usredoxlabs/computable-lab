# Prompt 2a: local formulation → prepared stock → original wells

Implemented on `journey/creation-recovery`, following the lane 1 integration merge `c45663ed3`.

The single-active chemical formulation branch now creates an ontology-linked concept, formulation, recipe, preparation provenance and physical stock through the existing staged draft compiler and Accept owner. Quantity, preparation date and attestation are explicit input; entering or reviewing the form writes no inventory. The original scientific request returns to its saved run, graph, conversation and targets for native preview and a separate Apply.

## Real browser acceptance

Executed the corpus prompt against the live model and real ontology search on the isolated local test instance at `http://127.0.0.1:5396`:

> Add 1uL of 1mM clofibrate in DMSO to wells E2-H5.

The run already held 100 µL DMEM in each A2–H5 well. The operator selected clofibrate **CHEBI:3750** and dimethyl sulfoxide **CHEBI:28262** from actual search results, entered 1 mM, named the stock and explicitly attested 1 mL prepared on 2026-11-18 at 09:30 local time. These are browser-test fixture inputs, not claims about physical laboratory inventory. No preparation quantity or date was inferred from the prompt.

- Run: `RUN-2026-11-18-run-k1ci`; graph: `EVG-mwm5ffi7-3tnq`.
- Thread: `11ba8bc2-d3c9-4613-8a4d-fc1cb6d4b9ba`.
- Ontology-anchored concept: `MAT-5951238a1caae5e1231ff3bddc02a9fe`.
- Formulation / recipe / derivation / instance share suffix `C7A6E4017DDD307F9B4F17CF7572881B`, with prefixes `MSP-`, `RCP-`, `MDER-`, `MINST-` respectively. All five records remain distinct; exactly one canonical file exists for each.
- Stock GET returned 404 before Accept and 200 after Accept. A reload restored the reviewed proposal. Simulating a lost successful Accept response, restarting the API, reloading and retrying returned an identical result with no duplicate stock or recipe.
- The live model emitted a two-ingredient composition. Returning the reviewed stock replaces the whole source of the selected action, including nested ingredient declarations. It preserves dose, destinations and other actions, and never binds bare “clofibrate” to the complete solution.
- The restored intent compiled **without another model call**, producing exactly **16** 1 µL additions to E2–H5. Events use `material_instance_ref` and retain the saved two-component formulation snapshot.
- Preview left the saved graph at 33 events. Explicit Apply saved 49 events; cold reload retained 49. The first 33 events compare exactly with the prior DMEM acceptance graph.

| Wells | Persisted total | Clofibrate | DMSO carrier share |
| --- | ---: | ---: | ---: |
| A2–D5 | 100 µL | absent | absent |
| E2–H5 | 101 µL | 9.90099 µM | 0.990099% |

The reloaded native tooltip displays **101.0 µL**, **9.901 uM**, and **1.0 µL / 101.0 µL (0.99%)** for E2. A2 displays only **100.0 µL DMEM**. All 32 addressed wells were also checked using the app's real state projector over the committed graph. Apply records run-design events; it does not attest execution or consume physical inventory.

## Implementation and recovery boundaries

The journey registry routes Local formulation to `/lab/formulations/new`. The input schema and YAML preparation policy define this branch. Existing formulation generation and FormDraftService retain validation, lint, review hashes, actor-bound acceptance, source revision checks and interrupted-write recovery.

Return verifies every saved preparation layer, its links and revisions as well as the original run/graph revisions. Checkpoint-scoped answers exclude stale answers from earlier completed chat operations. Saved formulation evidence follows the instance's specification reference; neither the stock name nor a bare concentration grants that evidence. Native carrier-share projection recognizes the source provenance fields declared in YAML.

Physical input lots and weighed quantities were not supplied and are explicitly unclaimed in preparation provenance. The recipe represents the reviewed target formulation; this slice does not invent a weighed-input preparation protocol.

## Validation

- **152 server tests passed across 16 files**, covering real schema/lint staging and acceptance, partial-write retry, wrong actors, stale sources, typed stock emission, return restoration, resolution and existing labware/material flows.
- **55 app tests passed across 10 files**, plus **7 persistence tests** in a separate file: **62 app tests** total. Coverage includes explicit preparation facts, proposal reload/accept, journey doors, native dilution/carrier share, accepted graph projection and lane 1 well-context behavior.
- Final targeted checks after the nested-source and declarative-policy adjustments: **7 server tests passed** (already included in the above server count).
- Typechecks retain the existing **10 app / 6 server diagnostics**. No new diagnostics were introduced; global typechecks are not clean.
- `git diff --check` passed.

Failing regressions preceded the composition return, stale answer scoping, named-stock formulation evidence and native carrier-share fixes. Their logs and successful reruns are retained with the evidence.

Local artifacts, excluding service configuration and credentials:

`/home/brad/.local/state/computable-prompt1b-eqrimdk1/evidence/prompt2a/`

Key artifacts: `compile.json`, `accept-lost.json`, `accept-retry.json`, `preview-request.json`, `preview.sse.txt`, `native-preview.png`, `applied-reloaded-E2.png`, `applied-graph.json`, `native-all-well-state.json`, `result.json`, and `cl-p2a-readback.log`. Browser scripts and focused verification logs are alongside them.

## Remaining creation-journey work

This completes the single-active formulation and explicitly attested prepared-stock path exercised by Prompt 2a. The broader creation journey remains incomplete: arbitrary multi-ingredient formulation authoring, the full ontology relation editor sequence, automated vendor/SDS acquisition and NAS archiving, and the local product/sample branch still need their own acceptance slices. Generic capability availability flags remain unchanged. See also [the earlier material journey receipt](creation-journey-end-to-end-20261118.md).

Follow-up: [the multi-ingredient liquid formulation receipt](multi-ingredient-formulation-end-to-end-20261118.md) now covers the DMEM + 10% FBS mixture path, with explicit component amounts and batch reconciliation.
