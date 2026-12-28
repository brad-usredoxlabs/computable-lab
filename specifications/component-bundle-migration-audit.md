# Component bundle migration audit · 27 December 2026

**Adopt a common package layout incrementally. Keep the v1 calculation contract specific to previews.** A directory can be the distribution unit for an entire component even when only one of its operations is a calculation. Moving every native operation into the preview compiler would remove behavior that all installed components need.

This audit covers the integration working tree at `0bd670419` including local changes. It compares the [bundle guide](../components/README.md), [compiler](../server/src/compiler/bundles.ts), [native declarations](../components/) and live installation projections in a disposable server fixture. It excludes standalone tools that do not declare a controller component. No production data or live model was used.

## Migration outcome

All 20 native declarations moved to [component packages](../components/README.md). The equipment pilot and the full migration matched the pre-move installation flags, review hashes and qualification fingerprints for implemented owners. The three reserved entries have no factories. The generated registry retains the existing native services and their shared bindings.

`SHOW COMPONENTS;` now returns 21 distinct IDs across CLI, chat, HTTP and MCP. GC analysis has both native operations and a retention-time preview under its existing ID. Relative change remains a standalone preview. Calculation revisions are separate from native reviews. The GC tests cover the same arithmetic and continued use of native retention times outside the anchor interval.

The following findings and verification describe the pre-migration baseline. Links point to current package locations.

## What was installed

Of 20 controller declarations, 17 were installed and three were reserved. The administrative and contracts-only projections agreed on every installation flag. Nine installed components use the native AI profile and eight use the legacy profile. All 17 declare a native save. Seven also declare execution. Nine declare continuation ports and five declare composition support. These groups overlap. The separate calculation registry contains one operation, `bundle_percent_change`.

| Declared acceptance | Component-operation pairs | Migration consequence |
|---|---:|---|
| Native save | 50 | Retain review, current revisions and durable receipts |
| Native run | 9 | Retain execution owner, status and recovery |
| Scientist selection | 2 | Preserve the selected identity and context |
| User request | 18 | Inspect effects individually. These include editing, cancellation and resumption |
| **Total** | **79** | **No complete native component fits v1** |

These are declaration counts, not observations of usage. The 79 pairs have 67 distinct operation names. GC review and GC analysis share ten names. Sequence library and alignment share two. Preserve component ID plus operation ID as the identity. Flattening their names into the [global bundle map](../server/src/compiler/bundles.ts#L204) would cause collisions. Preserve existing CLL aliases separately.

## Component decisions

The operation count includes all acceptance modes. A packaging pilot moves the declaration while preserving the same handler, consent and review behavior.

| Component | Operations | Recommendation and boundary |
|---|---:|---|
| [dna-alignment](../components/dna-alignment/native.yaml) | 8 | Keep native. Imports, saved collections and execution share pinned results with other components. |
| [formulation-preparation](../components/formulation-preparation/native.yaml) | 1 | Keep native. Quantities need units, ingredient resolution and separate attestation for physical stock. |
| [gc-analysis](../components/gc-analysis/native.yaml) | 21 | Pilot a scalar preview only. Retain sample eligibility, calibration, execution and saved results. |
| [gc-review](../components/gc-review/native.yaml) | 14 | Share calculations with GC analysis. Preserve peak decisions, review history and approvals. |
| [genomics-design](../components/genomics-design/native.yaml) | 0 | Reserved. Keep the separate installed components. Avoid reviving the monolithic workflow. |
| [image-analysis](../components/image-analysis/native.yaml) | 0 | Reserved. Reassess when the input and evidence contracts exist. Images and channel maps exceed scalar inputs. |
| [labware-creation](../components/labware-creation/native.yaml) | 2 | Keep the two reviewed saves together. A grid calculation alone cannot establish a definition or product. |
| [local-equipment-creation](../components/local-equipment-creation/native.yaml) | 1 | First native packaging pilot. One save and one output make equivalence straightforward to test. Preserve its checkpoint. |
| [local-record-creation](../components/local-record-creation/native.yaml) | 1 | Move after CLL creation discovery uses the shared loader. Preserve schema ownership and reviewed identity. |
| [material-acquisition](../components/material-acquisition/native.yaml) | 2 | Test selection and creation against the same pinned reference contract. Preserve source access and partial intake. |
| [oligo-comparison](../components/oligo-comparison/native.yaml) | 2 | Keep execution and evidence native. Preserve its shared implementation with intake. |
| [oligo-intake](../components/oligo-intake/native.yaml) | 1 | Keep the child review and parent return. Moving files must preserve shared handler resolution. |
| [paper-intake](../components/paper-intake/native.yaml) | 9 | Keep native. Source access, quoted passages, editable claims and reviewed selections require evidence. |
| [primer-design](../components/primer-design/native.yaml) | 4 | Keep native. Execution and selected results depend on verified upstream revisions. |
| [protocol-handoff](../components/protocol-handoff/native.yaml) | 1 | Retain source identity and destination binding. A single operation still changes durable state. |
| [protocol-workbench](../components/protocol-workbench/native.yaml) | 3 | Retain draft revisions, ordered steps and review before save. |
| [readout-controls](../components/readout-controls/native.yaml) | 0 | Reserved. Define measurement and role evidence before deciding on any pure calculation. |
| [sequence-library](../components/sequence-library/native.yaml) | 3 | Keep import and collection review native. Preserve both shared operation names. |
| [sequence-regions](../components/sequence-regions/native.yaml) | 2 | Keep the coordinate basis, source mapping and interval review together. |
| [sequence-specificity](../components/sequence-specificity/native.yaml) | 4 | Keep analysis scope, run outcomes and reviewed findings together. |

## What to reuse first

1. **GC percentage change already fits.** I compared [retentionScalePercent](../server/src/analysis/GcRetentionAlignment.ts#L79) with the existing bundle using a baseline of one and readings of 0.90, 1, 1.05 and 1.45. Both returned the same floating-point values, approximately −10%, 0%, 5% and 45%. No new bundle is needed for that arithmetic. I found no production caller of that helper in the server search. This is a parity example, not a reason to change the production path.
2. **The useful pilot is the GC retention-time preview.** [retentionForward](../server/src/analysis/GcRetentionAlignment.ts#L68) takes three numbers. Its [live caller](../server/src/analysis/GcWorkingEvidence.ts#L443) checks diagnostics, the source and the valid interval. Keep those decisions native. Offer a preview only if the same implementation can serve both callers. Compare valid examples and confirm that out-of-range inputs never become verified evidence.
3. **Keep unit conversions in one place.** The [formula engine](../server/src/knowledge/Formula.ts#L105) checks dimensions and converts units. The v1 compiler treats units as display labels. [Formulation math](../server/src/materials/formulationMath.ts#L101) and [working-volume lookup](../server/src/compiler/math/VolumeResolver.ts#L157) also depend on context. Reuse those owners before exposing their calculations. Copying arithmetic alone would give the two systems different answers for some inputs.

## Blockers before moving native files

- **Discovery is split.** [Native discovery](../server/src/agent-runtime/ComponentCatalogue.ts) and [calculation discovery](../server/src/api/routes/component-discovery.ts) have separate registries. A bundle can be visible in chat and CLL while absent from the native catalogue. Provide one read-only index that distinguishes preview, selection, review and execution. Keep capability filters and live authorization checks.
- **Several consumers assume a flat directory.** The [async loader and synchronous reader](../server/src/agent-runtime/InteractionAdapters.ts#L65), [catalogue cache](../server/src/agent-runtime/ComponentCatalogue.ts#L55) and [CLL creation lookup](../server/src/cll/source.ts#L47) must agree. Support legacy and packaged locations through a shared resolver. Reject duplicate IDs. Derive cache revisions from the same files the resolver reads. Keep one authored copy per component.
- **Installation is distinct from authority.** [Handler factories](../server/src/agent-runtime/InteractionHandlers.ts), [admission](../server/src/agent-runtime/InteractionAdapters.ts#L137) and [operation consent](../server/src/agent-runtime/InteractionController.ts#L290) remain necessary. Reference existing native owners by ID. A YAML file cannot authorize itself to save or run. The [v1 JavaScript loader](../server/src/compiler/bundles.ts#L192) runs trusted code with host privileges and no isolation. Keep untrusted bundles out of this path.
- **Preserve identity across relocation.** Compare [review hashes](../server/src/agent-runtime/CompositionCompiler.ts#L24), qualification fingerprints and saved task reload before and after moving a declaration. Retain the original component, operation, native handler and schema IDs. Keep UI details out of scientific rules. Required presentations still have startup checks.
- **Check distribution before rollout.** The bundle loader reads a fixed installation snapshot. Invalid declarations can prevent route registration. Validate the complete package set before deployment and keep the previous release available for rollback. Check fresh CLI and server processes against the same release.

## Proposed order and stopping conditions

1. Publish a combined inventory without moving files. Require identical visible IDs and revisions across clients for the same permissions. Test collisions, unavailable handlers and omitted optional views.
2. Add the shared declaration resolver and move only local equipment creation as a packaging trial. Compare saved drafts, unauthorized requests, stale review rejection, repeated saves, cancellation and return to the original task. Require unchanged review hashes for an unchanged scientific contract.
3. If that passes, move the remaining declarations by owner. Test shared GC operations and shared handlers explicitly. Migrate local record creation only after CLL creation, read-only fallback and permission tests pass. Leave reserved entries uninstalled.
4. Extract a calculation only where there is an actual consumer and a single source of truth. A preview may help explain a decision. It cannot be accepted as a native result without independent verification.

## Verification

The five retained suites passed 55 tests. A temporary audit probe also passed. It used `recordHarness()`, compared both `discoverComponents` projections, counted each contract's operations by acceptance mode, listed `installedBundles()` and checked the four GC examples above. The probe was removed after the run. This verifies the current installation and sample arithmetic. No component was relocated, and migration compatibility remains to be tested.

```sh
cd server
node_modules/.bin/vitest run src/agent-runtime/{ComponentRegistrySplit,ComponentCatalogue,ComponentDiscoveryParity}.test.ts src/compiler/bundles.test.ts src/analysis/GcRetentionAlignment.test.ts --maxWorkers=2
```
