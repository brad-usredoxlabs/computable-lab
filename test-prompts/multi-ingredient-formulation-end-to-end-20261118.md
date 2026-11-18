# Multi-ingredient liquid formulation: DMEM + 10% FBS

Implemented on `journey/creation-recovery`, extending `6f10db658` (the single-active preparation slice).

Local Formulation now supports a liquid mixture with multiple named components, per-component volumes or percentages of final volume, contextual roles, and an explicit final prepared volume. The mixture has its own concept and formulation; neither DMEM nor FBS becomes the identity of the entire mixture. Users can choose an existing/ontology-linked mixture concept or explicitly author an unanchored local concept with a reason. New local concepts also accept synonyms.

## Live browser acceptance

Continued the existing DMEM/clofibrate run using the real model and ontology service:

> Add 100uL of DMEM with 10% FBS to wells A1:B1.

The model emitted the original two-component composition and target wells. Local Formulation opened from that parked request. The operator chose:

- The existing Sigma-Aldrich **D6429-500ML** DMEM product, retaining its product identity and link to the DMEM concept.
- **Fetal Bovine Serum, NCIT:C113696**, from actual ontology search. A separate anchored component concept was created; no FBS manufacturer, catalogue or physical input lot was invented.
- A new local mixture named **DMEM with 10% FBS**, explicitly unanchored because no exact ontology term was selected for this local recipe. Component ontology anchors remain separate from the mixture's identity.
- **9 mL DMEM + 10% v/v FBS**, final prepared volume **10 mL**, with explicit preparation time and attestation. These are isolated browser-test inputs, not claims about actual laboratory inventory.

An invalid **8 mL DMEM + 10% FBS for 10 mL** failed the declared volume reconciliation. Correcting it produced a review of **9 mL DMEM + 1 mL FBS**. Form fields survived a reload before compilation; the reviewed draft survived another reload. Neither entering the form nor reviewing it created inventory.

Accept was tested with its successful response deliberately lost. The stock was saved once. After an API restart and reload, retry returned an identical result and the same concept/specification/recipe/derivation/stock IDs. Each accepted layer has exactly one canonical record.

The original instruction then compiled **without another model call** to exactly two additions, each referencing the prepared stock and snapshotting **90% DMEM / 10% FBS**. Native preview left the graph at **49 events**. Explicit Apply saved **51 events**; a cold reload retained 51.

| Wells | Reloaded result |
| --- | --- |
| A1, B1 | 100 µL total; 90% v/v DMEM and 10% v/v FBS |
| A2–D5 | Previous 100 µL DMEM state unchanged |
| E2–H5 | Previous 101 µL DMEM/clofibrate/DMSO state unchanged |

All 49 earlier events compare exactly with the prior acceptance graph. The app's real state projector confirms all 32 previous wells are unchanged. The native A1 tooltip shows **100.0 µL**, **90% v/v DMEM**, **10% v/v Fetal Bovine Serum**, and one applied event. Run-design Apply records the proposed dosing plan; it does not attest execution or decrement stock.

## Scientific and implementation boundaries

- The existing formulation owner, staged compiler, review hash, actor checks and ordinary Accept rail are retained. Component reads participate in stale-source checks before acceptance. Source types are read from saved records, so a vendor product is not mislabeled as a material concept.
- All liquid contributions must reconcile with the explicit batch volume. The unit scales, equality rule and tolerance live in `mixture-preparation-arithmetic.yaml`, interpreted by the existing arithmetic evaluator. Nothing supplies an implicit remainder.
- A mixture stores its measured component composition rather than an invented overall primary concentration or solvent. The formulation owner accepts explicit `concentration: null` to omit primary-concentration inference; existing callers that omit the field retain inference.
- Saved multi-component formulation evidence is declared in `formulation-evidence.yaml`, allowing named mixtures and their prepared stocks to resolve without inventing a focal solute. The return continues to check saved identities, links, revisions, origin graph and original targets.
- A regression exposed double dilution in formulation math: a final 90% / 10% target became 81% / 1%. Server and app math now apply final contributions once, dilute known source concentrations once, and preserve the requested display units. Tests also cover a 10 mM source diluted to a 1 mM target and an explicitly different supplied amount. Two historical expectations (10% becoming 1%, and 100 U/mL becoming 10 U/mL) were corrected with this evidence; source-composition dilution remains covered.
- Physical input lots and measured wet-work quantities remain unclaimed. Declared recipe amounts and a person's preparation attestation do not establish those missing facts.

## Validation

- **121 server tests passed across 14 files**, covering staged preparation, stale ingredients, failed totals, retry, formulation arithmetic, saved formulation evidence, checkpoint return, existing labware/material paths and the existing execution-chain acceptance rules.
- **60 app tests passed across 11 files**, including both formulation modes, actual record-type binding, native mixture/stock projection, mirrored math, proposal persistence and lane 1 well context.
- Final typechecks retain the existing **6 server / 10 app diagnostics**, with no added diagnostics. These are not globally clean checks.
- `git diff --check` passed.

Run `RUN-2026-11-18-run-k1ci`; graph `EVG-mwm5ffi7-3tnq`; thread `11ba8bc2-d3c9-4613-8a4d-fc1cb6d4b9ba`. Accepted mixture layers use suffix `24605E34B1B1322C3ADE07AE208669E2` with prefixes `MAT-`, `MSP-`, `RCP-`, `MDER-` and `MINST-`. FBS concept: `MAT-d30bab0c53f3acb128276aae5002ccc0`.

Local evidence, excluding service configuration and credentials:

`/home/brad/.local/state/computable-prompt1b-eqrimdk1/evidence/mixture/`

Key artifacts: `invalid-compile.json`, `compile.json`, `accept-lost.json`, `accept-retry.json`, `preview.sse.txt`, `native-preview.png`, `applied-reloaded-A1.png`, `applied-graph.json`, `stock-records.json`, `native-all-well-state.json`, `result.json` and `cl-mixture-verify.log`. Scripts and test/typecheck logs are alongside them.

## Remaining work

This slice covers liquid-component formulations and prepared-stock return. Solid/powder recipe authoring, the full ontology relation editor, automated SDS/NAS archiving and the separate Local Product/Sample door remain outside this acceptance. Prompt 3's HepG2 seeding still needs its cell-count, suspension-density and protocol-context acceptance; this slice supplies its liquid-mixture foundation. See [the earlier single-active receipt](prompt-2a-end-to-end-20261118.md).
