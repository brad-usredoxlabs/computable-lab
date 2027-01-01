# Prompt 3: HepG2 seeding

Implemented on `journey/creation-recovery`, extending `d74e8bf4d`.

The original instruction **“Add 10,000 HepG2 cells to wells A2-H5”** now returns from a reviewed cell preparation, previews 32 additions, and applies to the existing run. A cold reload preserves **83 events**, including all **51 earlier events unchanged**. This is acceptance of a run-design plan, not evidence of wet-lab execution.

## Preparation and provenance

The supplied seven-step **Cell Seeding Protocol** was created through the validated Records API and attached using the native **Attach to run** button. Attachment preserves the existing method graph. Its declared `source_cell_density` parameter has units `cells/uL` and no fabricated measurement or numeric default.

From the original parked request, the native Local Formulation form was used to author a **Cell suspension**:

- **Hep G2 cell, CLO:0003704**, selected from actual ontology search. The cell-line concept, biological formulation, recipe, preparation derivation and physical-stock attestation remain separate records.
- Source density **483 cells/µL**, explicitly **assumed**, linked to the attached protocol parameter and protocol revision.
- **Adherent** growth phenotype, explicitly entered. This does not assert that attachment occurred in any well. Passage, culture parent, instrument observations and physical input lots remain unspecified.
- Carrier: **2 mL Thermo Trypsin-EDTA + 1.8 mL Sigma DMEM + 0.2 mL Sigma FBS**, for a 4 mL test preparation. This represents the supplied equal-volume trypsin/quench mixture and gives **50% / 45% / 5% v/v**. The recipe also records the cell contribution calculated from the declared source density.

The existing Sigma DMEM **D6429-500ML** was reused. Thermo **25200056** and Sigma FBS **F4135-100ML** were created through the validated Records API using the supplied catalogue identities. FBS reuses the existing **NCIT:C113696** concept. The actual ontology search did not return an exact trypsin–EDTA solution term; that solution concept is explicitly unanchored, rather than falsely anchored to trypsin alone. Product/protocol setup through the API is operator fixture setup; this receipt does not claim browser automation of their ingestion paths.

Preparation time, batch size and attestation are isolated browser-test inputs, not assertions about actual laboratory inventory. No stock existed before Accept. The reviewed form survived reload. Accept's successful response was deliberately lost, then the API was restarted: retry recovered identical record IDs/results without creating another stock.

## Original instruction and native state

The return validates the saved source hierarchy and revisions before deriving the volume from the original count: **10,000 / 483 = 20.703933747412 µL per well**. Displaying 20.7 µL does not round the stored dose or reduce the count to 9,998.1 cells. The biological expander carries explicit values; arithmetic stays in source-transfer planning.

A live regression exposed a dropped action-level count in shorthand normalization. The wire contract, lift and parser now retain it. Checkpoint restoration revalidates the saved verbatim YAML, recovering counts from checkpoints written by the older normalizer. Returning to the instruction requires no additional model call and does not approve the unrelated assumed-100-µL clarification.

The native projector was checked for every addressed well after Apply and reload:

| Wells | Total volume | Cells/well | DMEM | Trypsin-EDTA | FBS | DMSO |
| --- | ---: | ---: | ---: | ---: | ---: | ---: |
| A2–D5 | 120.703934 µL | 10,000 | 90.566038% | 8.576329% | 0.857633% | — |
| E2–H5 | 121.703934 µL | 10,000 | 89.821887% | 8.505861% | 0.850586% | 0.821666% |

Percentages are v/v. The corpus's rough “~0.7% DMSO” is not the result of the supplied volumes: **1 µL / 121.703934 µL = 0.821666%**. Treated wells also retain clofibrate, now approximately **8.217 µM**.

DMEM contributions are combined for display using canonical component identity and known fluid amounts, while separate source-ledger entries and source provenance remain available. Counts are derived from the contributing suspension volume, never the total prefilled well volume. The tooltip shows the assumed source density, 10,000 cells and final component concentrations. Its fixed-position overlay now escapes the focus backdrop's containing block, keeping the full tooltip visible. Native A2 and H5 tooltips were inspected and captured. A1/B1 retain their earlier 100 µL 90% DMEM / 10% FBS mixture; all other untargeted well contents remain unchanged.

## Validation and evidence

- **80 distinct server tests across 16 files** passed, covering preparation, real schemas, exclusive preparation branches, missing provenance/parameters, protocol revision changes, nested carrier dilution, count/volume conflicts, checkpoint/restart recovery, protocol attachment and existing compiler/material/labware behavior.
- **91 app tests across 17 files** passed, covering the form, explicit provenance, protocol context, native projection, tooltip placement, floating-point roundoff, earlier mixtures and proposal persistence.
- Typechecks retain the existing **6 server / 10 app diagnostics**, with no added diagnostics. They are not globally clean checks. `git diff --check` passed.

Run `RUN-2026-11-18-run-k1ci`; graph `EVG-mwm5ffi7-3tnq`; thread `11ba8bc2-d3c9-4613-8a4d-fc1cb6d4b9ba`. Preparation IDs use suffix `E5FD1F5B6464D2F9B7E924F88CD12D06` with prefixes `MSP-`, `RCP-`, `MDER-`, `MINST-`. Cell concept: `MAT-c4d9aff6277909f097f666e57a01a162`.

Private local evidence: `/home/brad/.local/state/computable-prompt1b-eqrimdk1/evidence/prompt3/`. It contains source setup/search results, compiled review, interrupted/retried Accept results, model and deterministic preview streams, reloaded screenshots, applied graph, source records, all-well native states, verification scripts and test/typecheck logs. Service configuration and credentials are excluded.

**Next: Prompt 3a**, the 24-hour incubation. Growth, observed attachment, media aspiration and PBS washing are not executed by this slice; their state transitions and retention/growth acceptance belong to Prompt 3a/4.
