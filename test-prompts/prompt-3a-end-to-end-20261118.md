# Prompt 3a: whole-plate incubation

Implemented on `journey/creation-recovery`, extending `d0c498716`.

> Incubate the cells for 24 hours in the 37 degree, 5% CO2 incubator.

The real model/compiler/browser path now previews and saves **one incubation event** for the existing plate. The graph remains at **83 events during preview**, then contains **84 after Apply and reload**, with the first **83 events identical**. The saved conditions are **24 hours**, **37 C**, and **5% CO₂**. The requested duration is preserved as the model's reviewed wording, `24 hours`.

## Scientific and compiler behavior

CO₂ has a numeric field in the scientist-intent vocabulary, wire schema, parser/lift, normalizer, event details and persisted-event schema. The shared grounding seam reads declarative statement patterns for Celsius and carbon-dioxide percentages. It recognizes the prompt's “37 degree” and “5% CO2”; a matching cell count or unrelated serum percentage cannot satisfy those fields. Tests also cover °C, CO₂, carbon dioxide, and rejection of Fahrenheit as a Celsius setting. The registry prompt's mirrored argument list matches the updated vocabulary.

Incubation no longer supplies an unstated 37-degree temperature or one-hour duration. Newly compiled temperatures use the explicit quantity shape; legacy scalar temperatures remain readable. Duration does not become a fabricated `t_offset` from run start. No execution timestamp, device identity, measured environmental value, cell attachment observation, passage, or growth measurement is invented. This is a saved design operation, not a claim of completed physical incubation.

The existing Ajv registry validates the new incubation-conditions contract, including CO₂ bounds of 0–100%, when saving the real event graph. Explicit zero CO₂ is valid. Invalid numeric ranges and strings fail validation.

## Native timeline and state

The run-design deck now has a visible **Plate events** timeline. It uses the editor's existing saved events and staged preview; it does not create another persistence or acceptance path. The proposed incubation shows its plate, scope, duration, temperature and CO₂ before Apply, and reads **Saved plan** after Apply/reload. The timeline remains visible while the plate is focused. Labels/icons, display fields, and omitted-well scope are declared in `labware-operations.yaml`. Rendering tests also cover mix events with declared shaking/vortex modes; separate shake/vortex prompts were not exercised in this browser acceptance.

Omitting a subset on an incubation means the whole labware, following the existing incubation schema. The native projector and well-history reader now agree on that scope: **all 96 wells** carry the same incubation event and its conditions. Explicit subsets remain subsets; an explicitly empty subset affects no wells. Multiple placed vessels do not cause an unidentified operation to be guessed onto a plate.

The actual native projector was checked against the saved pre-incubation graph and Prompt 3's recorded states. All prior component ledgers, source contributions, volumes and material rows remain unchanged. The **32 seeded wells retain their explicit 10,000-cell counts and assumed source-density provenance**. A1/B1 retain their 100 µL medium/serum mixture, and empty wells acquire no material or volume. The H5 tooltip retains its composition/counts and reports four events, including the incubation.

## Validation

- **154 server tests passed across 12 files**, including full compilation/binding, quantity grounding, actual schema loading/validation, vocabulary mirrors, earlier preparations and checkpoint returns.
- **59 focused app tests passed across 10 files**, including timeline mounting, proposed/saved states, condition disclosure, whole-plate/subset/ambiguous scope, well history, prior seeding/mixtures, proposal handling and persistence of review state.
- A broader app run also exposed two **pre-existing failures**. Both reproduce in an isolated checkout of `d0c498716`: `eventGraphPersistence.test.ts` expects hydration without the already-returned empty `equipments` map, and `RunWorkspacePage.surface.test.tsx` expects a preview callback that its current fixture does not receive. These tests are not reported as passing.
- Typechecks retain **6 server / 10 app diagnostics**, with no added diagnostics. These checks are not globally clean. `git diff --check` passed.
- Live browser acceptance includes the exact prompt, real model extraction, native proposal, explicit Apply, API persistence, reload, native state computation, focused-well inspection and an API restart/readback.

Run `RUN-2026-11-18-run-k1ci`; graph `EVG-mwm5ffi7-3tnq`; plate `lbw-placed-mwm5feeu-avb5sk`; original thread `11ba8bc2-d3c9-4613-8a4d-fc1cb6d4b9ba`.

Private evidence: `/home/brad/.local/state/computable-prompt1b-eqrimdk1/evidence/prompt3a/`. Key artifacts are `before-graph.json`, `preview.sse.txt`, `native-preview.png`, `applied-graph.json`, `applied-reloaded.png`, `reloaded-H5.png`, `reloaded-timeline.txt`, `native-all-well-state.json`, `result.json`, browser scripts and validation/baseline logs. Service configuration and credentials are excluded.

**Next: Prompt 4**, media aspiration and two PBS washes, with adherent-cell retention and growth projected under the explicitly assumed 30-hour doubling time. This slice records incubation context without inventing that growth assumption or a measured cell count.
