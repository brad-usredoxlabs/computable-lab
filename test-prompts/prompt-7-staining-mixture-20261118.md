# Prompt 7 — staining mixture and shared-reservoir transfer

Date: 2026-11-18. Branch: `journey/creation-recovery`.
Starting commit: `e72b7f52f997396767aee2e109604b2ee038a885`.

## Delivered behavior

The selected saved protocol now supplies its pinned reference text, selected
steps and equipment/labware roles to run chat. Derived procedures read the
family revision preserved in their source reference. A changed family head or
an inaccessible source cannot substitute new instructions. Run chat uses the
editor prompt declared by the shorthand-surface policy; prompt asset paths no
longer depend on the server starting inside `server/`.

Mixtures retain actual component identities through the ordinary scientist-intent
compiler. The material landing zone includes the configured material hierarchy;
the existing, separate referent-level and custody checks still apply. Both
action-level and nested `params.composition` lists pass the same noun-resolution
and coverage checks. Resolved ingredients become record references in the
snapshot rather than remaining mint affordances.

Explicit pipette channels survive the wire schema, lift, parse, normalization,
lowering, review card and saved transfer. A declarative endpoint adapter binds
primitive source/destination aliases to exact deck IDs and expands addressed
ranges before preview. Unknown, ambiguous and conflicting endpoints fail closed.
The shared prose lexicon recognizes plural volume spellings and compares scalar
and quantity-object values in their declared units. It still refuses unstated
amounts and channel counts. Single-well context includes the actual address,
definition and capacity instead of just an opaque deck alias.

## Interpretation and catalogue setup

The original wording is retained in `AI-Chat-Corpus2.md`, with an appended
implementation clarification: **10 mL is the final mixture volume**. The saved
K2169 source gives 10 µL of each 1000x dye stock and 9.98 mL carrier. The user
substitution replaces that carrier with Invitrogen Live Cell Imaging Solution;
it does not rewrite the saved protocol.

Catalogue records were added through the existing ontology-material helper and
ordinary record API, with verified vendor identities and source URLs. These
records assert neither receipt nor physical stock availability.

| Material/product | Saved record |
| --- | --- |
| Nile Red concept, CHEBI:52169 | `MAT-chebi-chebi-52169` |
| Hoechst 33342 concept, CHEBI:51232 | `MAT-chebi-chebi-51232` |
| APExBIO Nile Red (1000x), kit component B8209S1 | `VPR-apexbio-b8209s1-c156` |
| APExBIO Hoechst 33342 (1000x), kit component A3472S2 | `VPR-apexbio-a3472s2-1hpl` |
| Invitrogen imaging solution, A59688DJ | `VPR-invitrogen-a59688dj-j90t` |

The imaging buffer has a separate local concept, explicitly described as lacking
an exact selected ontology anchor. Absolute dye concentrations and stock solvents
are not invented. Percentages describe the vendor reagents' volume fractions.

The existing curated 25 mL single-trough design was reused, copied into the
ordinary definition store, and placed on the native overflow bench. Its declared
single-well multichannel-source capability is retained; no measured geometry or
purchased reservoir identity is asserted. Its address is `1`, not `A1`.
The existing instance-mint helper created `LAB-INST-31705557`, linked to
`lbw-def-generic-single-trough-25ml-reservoir`; an optimistic graph update bound
that instance to deck vessel `lw-1795048654716-zbs9dy` (`res1`). The legacy manual
Add to deck action alone did not mint the canonical instance, so that existing
helper was exercised separately. Automated native instance creation from that
manual button is outside this change.

Sources: [APExBIO protocol](https://www.apexbt.com/downloader/document/K2169/Protocol.pdf),
[kit component catalogue](https://www.apexbio.cn/product/K2169),
[Invitrogen imaging solution](https://www.thermofisher.com/order/catalog/product/A59688DJ),
[Nile Red ontology lookup](https://www.ebi.ac.uk/ols4/api/search?q=Nile%20red&ontology=chebi&rows=3),
[Hoechst ontology lookup](https://www.ebi.ac.uk/ols4/api/search?q=Hoechst%2033342&ontology=chebi&rows=3).

## Live acceptance

App `http://127.0.0.1:5396`, API port 3296, actor `USR-BRAD`, Chrome 1600 × 1200.
Run `RUN-2026-11-18-run-k1ci`; graph `EVG-mwm5ffi7-3tnq`.

The exact original request exercised source context and the ordinary missing-noun
path. Model draws were variable: some repeated a vessel description instead of
the deck alias, and one treated 10 mL as carrier volume plus dye additions. The
quantity guard refused unstated dye amounts. No such draft was applied. The
successful live turn clarified existing `res1`/well `1`, `plate1`, the final
10 mL volume, and the source's 99.8/0.1/0.1 percentages, requesting one mixture
action followed by the transfer. This is not a claim of one-shot reliability
for every model response to the original ambiguous wording.

The resulting real chat proposal contained exactly two events, no questions,
three actual vendor-product component references, both actual deck IDs, 32
expanded destinations and `channels: 8`. The native review showed the volume,
destinations and eight-channel instruction. Before Apply the API still held 87
events, while the actual H5 hover showed the correct proposed mixture and cells.
Explicit Apply saved exactly the reviewed two events through the ordinary graph
write path. Reload reproduced the actual tooltip and all-well ledger checks.

- The graph has **89 events**; its first **87 are structurally unchanged**.
- All 32 wells A2–H5 have **100 µL** at **99.8% imaging solution, 0.1% Nile Red
  reagent and 0.1% Hoechst reagent**.
- Their existing **17,411.011… derived cells** and growth provenance are unchanged.
- The other 64 wells are unchanged.
- The reservoir retains **6,800 µL**, with the same component fractions.
- Transfer metadata preserves eight channels and exact source/destination IDs.
- Cell Seeding remains lead; both ordered method refs, saved protocol heads,
  immutable pins, method graph pointer and original deck lock are unchanged.
- An unintended `methodVariantId` preference from the first failed model draw
  was removed through an optimistic record update. The run payload otherwise
  differs only in its ordinary audit timestamp.

Acceptance's existing graph normalizer created the proposed reusable formulation
`MSP-DRAFT-EVG_MWM5FFI7_3TNQ_EVT_ADD_MATERIAL_RJSCDR87`, preserving all three
vendor-product refs, roles and fractions. It did not create a liquid stock
instance, aliquot, receipt, preparation date or execution attestation.

## Checks and evidence

- Relevant server checks: **178 passing across 26 distinct files**, including
  real-store product binding, both composition locations, source-pin isolation,
  endpoint refusal, quantity grounding and the material-eligibility suite.
- Relevant UI checks: **57 passing across 12 distinct files**, including actual
  well projection/tooltip, retained cells, unchanged untargeted wells, source
  context, single-well context, native review and channel display.
- Shared journey contracts: **258 passing** (243 server + 15 app), now including
  the declared channel argument.
- Typechecks retain the existing **6 server / 10 app diagnostics**; normalized
  comparison with the prior baseline adds none. These are not globally clean
  typechecks.
- A broader legacy `attachedProtocol.test.ts` check still fails its comparison
  to the old `51419ada` prompt template. The relevant template is unchanged by
  this work; a direct comparison proves the starting HEAD already differed from
  that legacy pin. It is not reported as passing.
- `git diff --check` passes.

Evidence is outside the source repository at
`/home/brad/.local/state/computable-prompt1b-eqrimdk1/evidence/prompt7-staining-mixture/`:
captured model/compiler requests, native preview and saved screenshots, actual
H5 tooltips, all-well before/after proofs, canonical graph/formulation read-back,
catalogue setup receipts, immutable-source checks and test logs. No credentials
are included. Prompt 8's NAS/image-analysis work is not part of this change.
