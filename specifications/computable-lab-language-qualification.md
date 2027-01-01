# CLL migration and qualification

**Qualification blocked** · 12 failed checks

Runtime commit `5b4ae3967c0f4429abf4842988ecb9f33b405c74` · Node v26.13.1

Historical base `c74c5214` · [Replay manifest](../server/src/compiler/scientistIntent/goldens/MANIFEST.yaml) SHA-256 `4394204ac7a359840b065ad0a1de3c816a100d43b2f6de7551d96cb5f8fc0ae9`

[Suite pins](../server/scripts/cll-qualification.json) SHA-256 `cf3d77b09c16bb291df5dae083d26c749b8fa683dc0e10981d86a7bae4b41391` · Fixture context `c5c85e9b4d2a05802f18991311be4750806d6c8321bbe4170e6ad42d7e1bf84f`

## INSERT qualification · disposable

| Type | Syntax | Semantics | Pure plan | Review | Commit | Parity |
| --- | --- | --- | --- | --- | --- | --- |
| material | pass | pass | pass | pass | pass | pass |
| equipment | pass | pass | pass | pass | pass | pass |

- material · name, domain · excludes bulk writes, unattended acceptance · contract `c95c0681dff257bc6836a0709fc44bba2c53e70993002850e62c492323aec77c` · adapter `7ce823d84ac8a71c31ff294410c592055f1af3e86b922c3a3365692f84e064b3`
- equipment · name, manufacturer, model, serialNumber · excludes bulk writes, unattended acceptance, provisional writes · contract `d247b9c7177609bf84566a84d32ab23014639f39582af64750c5d75c348f8e59` · adapter `07f9160c56212c874fba06b5cfcec266d8cbdf4414ad8e39c920bc118064ffdc`

Disposable scenarios · created 2 · reused 2 · expired 2 · blocked 3 · promoted 1 · duplicateRetries 2 · crossDesignLeaks 0 · unauthorizedPermanentWrites 0
Fixture proposals verified for registration, witnessed receipt and location. No intake or batch writes.

## Results

- 5/15 normalized responses match exactly. 12/15 HTTP statuses match.
- 12 responses require clarification. 6 include at least one ambiguous noun.
- 15/15 repeat with identical normalized responses in reverse order, unchanged fixture objects and zero store writes. 37 input hashes checked before and after replay.
- First pass elapsed time per historical handler call has median 87.079 ms and p95 202.496 ms (nearest rank). This includes the canned model and fixture store. It excludes startup and live inference.
- 18/18 migration inputs retain their original source and all action fields. 13/20 actions yield symbolic fragments. 13/67 fields carry literals into fragments. 54 fields remain for review.
- Screening declaration with inference disabled · revokedReferenceDenied pass · targetBound pass · preserved pass · isolated pass · blocked pass

## Failed checks

- `CLL_RULE_DRIFT` · schema/scientist-intent/scientist-intent-vocabulary.yaml
- `CLL_RULE_DRIFT` · schema/workflow/scientist-intent.schema.yaml
- `CLL_REPLAY_DRIFT` · golden.intent-to-clarification.ambiguous-material
- `CLL_REPLAY_DRIFT` · golden.intent-to-clarification.unknown-local-term
- `CLL_REPLAY_DRIFT` · golden.intent-to-clarification.labware-hint-lookup-failure
- `CLL_REPLAY_DRIFT` · golden.intent-to-clarification.material-level-mismatch
- `CLL_REPLAY_DRIFT` · golden.intent-to-clarification.unresolvable-mixture-component
- `CLL_REPLAY_DRIFT` · golden.intent-to-clarification.mixfrac-canonical-ambiguous
- `CLL_REPLAY_DRIFT` · golden.intent-to-graph.mixfrac-canonical-flat
- `CLL_REPLAY_DRIFT` · golden.intent-to-graph.mixfrac-final-volume
- `CLL_REPLAY_DRIFT` · golden.intent-to-clarification.mixfrac-on-top
- `CLL_REPLAY_DRIFT` · golden.intent-to-graph.cells-rate-per-volume

## Installed rules

| Contract | Historical SHA-256 | Installed SHA-256 |
| --- | --- | --- |
| schema/scientist-intent/scientist-intent-vocabulary.yaml | `d39fd67b18c8d82486d7f43900b0114284884f4654ede016a2a56e1112185fab` | `c15c4166cc82997a901cd0d8175729bd8a7599a32dd51ced99cc2a40d69f4a34` |
| schema/workflow/scientist-intent.schema.yaml | `78682999056a930eeb86b29fd1c26e8baa27a08ac90ed45a18c175a59b8f32c6` | `fcdba88dbd48d96c32446b207166efd166294d1c299dce4d9e272ba2a462dc82` |
| schema/registry/compile-pipelines/scientist-intent-compile.yaml | `b91ef3b4e5e30e619e5fa7b44daa5d2be1f45c8b7bfaad0a4c169f2ad1bd8536` | `b91ef3b4e5e30e619e5fa7b44daa5d2be1f45c8b7bfaad0a4c169f2ad1bd8536` |

## Historical fidelity

A 422 is a request for clarification. Exact matching uses the original replay kernel and its normalization rules. The table identifies the first changed path and lists clarification reasons. JSON includes up to five changed paths.

| Case | Expected | Observed | First change | Reasons | Isolated | ms |
| --- | --- | --- | --- | --- | --- | --- |
| transfer-read | 200 | 200 | match | — | yes | 202.496 |
| labware-hint-regression | 200 | 200 | match | — | yes | 80.23 |
| ambiguous-material | 422 | 422 | $.clarifications.0.journey | ambiguous-noun | yes | 80.176 |
| unknown-local-term | 422 | 422 | $.clarifications.0.journey | unknown-noun | yes | 83.331 |
| labware-hint-lookup-failure | 422 | 422 | $.clarifications.2.journey | resolution-lookup-failed, unknown-noun, missing-required-argument | yes | 87.079 |
| model-unresolved-passthrough | 422 | 422 | match | the scientist did not state how long to incubate | yes | 70.974 |
| roles-seam | 200 | 200 | match | — | yes | 72.583 |
| missing-required-address | 422 | 422 | match | missing-required-argument | yes | 68.839 |
| material-level-mismatch | 422 | 422 | $.clarifications.0.journey | unknown-noun | yes | 70.15 |
| unresolvable-mixture-component | 422 | 422 | $.clarifications.0.label | ambiguous-noun, unknown-noun, composition-fraction-sum, composition-role-gap | yes | 98.443 |
| mixfrac-canonical-ambiguous | 422 | 422 | $.clarifications.0.label | ambiguous-noun, unknown-noun, composition-fraction-sum, composition-role-gap | yes | 99.727 |
| mixfrac-canonical-flat | 200 | 422 | $.outcome | ambiguous-noun, unknown-noun | yes | 198.048 |
| mixfrac-final-volume | 200 | 422 | $.outcome | unknown-noun | yes | 130.295 |
| mixfrac-on-top | 422 | 422 | $.clarifications.0.label | ambiguous-noun, unknown-noun, composition-fraction-sum | yes | 102.638 |
| cells-rate-per-volume | 200 | 422 | $.outcome | ambiguous-noun | yes | 92.985 |

## Compatibility gaps

Three standalone shorthand files are read verbatim. For manifest fixtures the adapter receives the recorded model output as JSON. The manifest pins the complete original YAML. Every action needs a scientist to distinguish existing state from requested change. Multiple actions retain their original order only in the review record. Fragments have no approval or execution authority.

| Input | Fragments / actions | Literal fields / total | Review codes |
| --- | --- | --- | --- |
| shorthand-add-dmem.yaml | 1/1 | 1/4 | STATE_OR_CHANGE, LABEL, SHAPE |
| shorthand-ambiguous-material.yaml | 1/1 | 1/4 | STATE_OR_CHANGE, LABEL, SHAPE |
| shorthand-deck-plate1.yaml | 1/1 | 1/4 | STATE_OR_CHANGE, LABEL, SHAPE |
| transfer-read | 2/2 | 3/6 | ORDER, STATE_OR_CHANGE, LABEL |
| labware-hint-regression | 0/1 | 0/3 | STATE_OR_CHANGE, FIELD |
| ambiguous-material | 1/1 | 1/3 | STATE_OR_CHANGE, LABEL |
| unknown-local-term | 1/1 | 1/3 | STATE_OR_CHANGE, LABEL |
| labware-hint-lookup-failure | 2/2 | 1/4 | ORDER, STATE_OR_CHANGE, LABEL |
| model-unresolved-passthrough | 1/1 | 1/3 | UNRESOLVED, STATE_OR_CHANGE, LABEL |
| roles-seam | 1/1 | 1/4 | STATE_OR_CHANGE, LABEL |
| missing-required-address | 1/1 | 1/3 | STATE_OR_CHANGE, LABEL |
| material-level-mismatch | 1/1 | 1/3 | STATE_OR_CHANGE, LABEL |
| unresolvable-mixture-component | 0/1 | 0/4 | STATE_OR_CHANGE, LABEL, SHAPE, SYNTAX |
| mixfrac-canonical-ambiguous | 0/1 | 0/4 | METADATA, STATE_OR_CHANGE, LABEL, SHAPE, FIELD |
| mixfrac-canonical-flat | 0/1 | 0/4 | METADATA, STATE_OR_CHANGE, LABEL, SHAPE, FIELD |
| mixfrac-final-volume | 0/1 | 0/3 | METADATA, STATE_OR_CHANGE, SHAPE, FIELD |
| mixfrac-on-top | 0/1 | 0/4 | METADATA, STATE_OR_CHANGE, LABEL, SHAPE, FIELD |
| cells-rate-per-volume | 0/1 | 0/4 | METADATA, STATE_OR_CHANGE, LABEL, SHAPE, SYNTAX |

LABEL and SHAPE preserve unresolved identities or structured values. FIELD and OPERATION lack a published mapping. SYNTAX and TYPE withhold invalid fragments. METADATA and UNRESOLVED preserve extra context and prior questions for review.

## Capability matrix

All rows use the pinned fixture context above. Semantic support means a published signature accepted the probe, including any unresolved decisions. Registry-only names are discovery metadata. Verified previews cover only the tested fields and fixture geometry. Each preview shows its mapping revision. No execution is authorized.

| Operation | Parses | Semantic | Verified preview | Execution |
| --- | --- | --- | --- | --- |
| `seed` | yes | yes | no | no |
| `incubate` | yes | yes | no | no |
| `mix` | yes | yes | no | no |
| `resuspend` | yes | yes | no | no |
| `dilute` | yes | yes | no | no |
| `shake` | yes | yes | no | no |
| `count` | yes | yes | no | no |
| `read` | yes | yes | v1 · 1 event · labware, mode | no |
| `add_material` | yes | yes | no | no |
| `create_container` | yes | yes | no | no |
| `transfer` | yes | yes | no | no |
| `stain` | yes | yes | no | no |
| `fix` | yes | yes | no | no |
| `permeabilize` | yes | yes | no | no |
| `block` | yes | yes | no | no |
| `quench` | yes | yes | no | no |
| `label` | yes | yes | no | no |
| `transfect` | yes | yes | no | no |
| `aliquot` | yes | yes | no | no |
| `wash` | yes | yes | no | no |
| `elute` | yes | yes | no | no |
| `harvest` | yes | yes | no | no |
| `passage` | yes | yes | no | no |
| `freeze` | yes | yes | no | no |
| `thaw` | yes | yes | no | no |
| `spin` | yes | yes | no | no |
| `pellet` | yes | yes | no | no |
| `serial_dilution` | yes | yes | v1 · 6 events · target, factor, points, replicates, volumeUl | no |
| `media_swap_duplicate_columns` | yes | yes | no | no |
| `source_wells_to_duplicate_target_columns` | yes | yes | no | no |
| `repeat_rows` | yes | yes | no | no |
| `bead_beat` | yes | yes | no | no |
| `aspirate` | yes | yes | no | no |
| `registry_create_container` | yes | no | no | no |
| `registry_add_material` | yes | no | no | no |
| `registry_transfer` | yes | no | no | no |
| `registry_incubate` | yes | no | no | no |
| `registry_mix` | yes | no | no | no |
| `registry_read` | yes | no | no | no |
| `registry_centrifuge` | yes | no | no | no |
| `registry_load_plate` | yes | no | no | no |
| `registry_set_well_contents` | yes | no | no | no |
| `registry_wash` | yes | no | no | no |
| `registry_seed` | yes | no | no | no |
| `registry_harvest` | yes | no | no | no |
| `registry_elute` | yes | no | no | no |
| `registry_resuspend` | yes | no | no | no |
| `registry_dilute` | yes | no | no | no |
| `registry_stain` | yes | no | no | no |
| `registry_fix` | yes | no | no | no |
| `registry_permeabilize` | yes | no | no | no |
| `registry_block` | yes | no | no | no |
| `registry_quench` | yes | no | no | no |
| `registry_count` | yes | no | no | no |
| `registry_label` | yes | no | no | no |
| `registry_transfect` | yes | no | no | no |
| `registry_passage` | yes | no | no | no |
| `registry_freeze` | yes | no | no | no |
| `registry_thaw` | yes | no | no | no |
| `registry_aliquot` | yes | no | no | no |

Reproduce with `./scripts/cll qualify --disposable` or `./scripts/cll qualify --disposable --format json` from a clean checkout. Timings vary. Exit 1 signals failed qualification checks.
