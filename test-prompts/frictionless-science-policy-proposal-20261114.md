# Start freely. Preserve specificity. Require detail when it matters.

Date: 2026-11-14
Status: Proposed foundational philosophy and operating policy, written for Brad's review. This document does not amend the canonical principles, existing acceptance criteria, policy bundles, or Hermes instructions.

## Proposed foundational statement

**Computable-lab lets scientists begin recording and building experiments with the information they actually have. Inventory registration, catalogue research, ontology curation, and quality paperwork are not admission requirements for ordinary scientific work.**

A scientist may place a generic 96-well plate on the deck, add six ordinary 1.5 mL microcentrifuge tubes to a rack, or record that they used a 5 mL tube. CL supplies familiar, reusable descriptions and records the scientist's work without demanding a manufacturer, catalogue number, lot, barcode, or purchasing history.

**Low friction never licenses invented precision or lost specificity.** When the scientist names a particular product, coating, material, geometry, or other relevant property, CL preserves that information. It resolves or helps create the matching definition and product, then continues the original request. It never quietly replaces the requested item with a convenient generic or a near match.

CL records what is known, who or what supplied it, and what remains unspecified. It gathers additional detail when that detail is required for the next operation, a scientific interpretation, or an applicable declared quality rule. It asks for the missing information that matters at that boundary, while preserving the work already done.

**Scientific precision and procedural oversight are separate dimensions.** All work deserves faithful identities, quantities, provenance, and uncertainty. Additional approvals and qualification requirements follow the lab's declared policy and the operation being performed. A casual research workflow is legitimate science, not defective regulated work.

The purpose is to make accurate recording easier than omission: begin with an honest description, enrich it as knowledge becomes available, and retain the history of what was known when.

## Why this statement is needed now

The recent Hermes struggles involve both implementation defects and ambiguity about what must exist before a scientist can proceed. These are different problems and need different remedies.

The reviewed evidence shows:

1. **An inventory admission rule was explicitly withdrawn.** The November 13 definition-identity ruling originally required offered entries to be store records and sent vocabulary-only choices through creation. Its final amendment quotes Brad rejecting that requirement: “Inventory should become richer as a consequence of recording lab work — not be the admission fee for recording it.” The amendment allows type-only recording and distinguishes generic types, products, and physical items.
2. **The starter pack was confused with the missing-product test.** The November 14 starter-pack ruling reversed a plan to remove generic definitions to make prompt 1 start from absence. The pack is intended product functionality. The scenario was changed to a named Thermo product so that generics can remain available while specific-product creation is tested.
3. **The AI route loses explicit identity.** The iteration-8 browser report records a selected Thermo 384-well candidate becoming a `create_container` event for a generic `96-well-plate`, with the selected record reference dropped. It also reports catalogue information surviving only in prose, missing product and instance records, and an empty deck. These are reported findings from that served revision, not fresh browser verification in this review.
4. **Absence detection creates false work.** The latest orchestrator handoffs describe an entire sentence being searched against record names, leading to an absence card even when the plate exists. The architect also identified a lookup that omitted the definition registry. A failed search is not evidence that a type must be created.
5. **The manual placement action already exists.** The deck-action ruling identifies `addLabware` and `addLabwareFromRecord`; source inspection confirms they dispatch placement to the editor. That proves a shared editing operation exists, not that persistence, product identity, or full journey completion is already correct.

The policy should prevent the specific-product test from becoming the admission procedure for every generic plate. It should also prevent the easy generic path from becoming an escape hatch when the scientist explicitly requested something more precise.

## Keep these facts separate

| Fact | What it establishes | What it does not establish |
|---|---|---|
| CL understands “96-well plate” | A usable category and, where supplied, a generic representation | A particular vendor, coating, lot, or physical stock |
| A reusable definition is saved | An identified specification with declared properties and provenance | That the lab owns a specimen of it |
| A product is registered | A manufacturer/catalogue identity and its relationship to a definition | That it was purchased, received, or used in this run |
| A vessel is represented in a run | A distinct container to which positions, contents, and events can refer | A stock count, barcode, receipt, or completed physical action |
| Physical use is reported | The scientist's assertion of what was used, with attribution | Independent verification of every product property |
| Inventory is tracked | Declared receipt, quantity, location, lot, and related facts | That every run must begin with this level of tracking |

A store record is a persistence mechanism, not proof of physical ownership. Starter-pack definition records can be installed with provenance saying they came from CL's shipped library. That must not create fictional stock or imply the lab bought anything.

A run-local container identity is useful even for casual work: it distinguishes Plate A from Plate B and Tube 1 from Tube 2. Assigning those identities should be the application's bookkeeping, not six inventory forms for the scientist. The existing labware-instance schema already makes barcode and location optional; extending behavior should respect those lightweight semantics.

Planning and recording also remain distinct. Placing six tubes in a planned run records the planned layout. Reporting “I used these six tubes” records an attributed account of use. A drawing must not silently attest that a physical operation occurred.

## The generic path

For “Slap a 96-well plate onto the deck”:

1. Resolve the familiar category against the declared starter pack or an existing suitable generic definition.
2. Show and place a clearly labelled generic plate through the shared editor operation and ordinary review/save behavior.
3. Give the container a stable identity so wells and subsequent events can reference it; persist it with the run through the appropriate existing path.
4. Leave manufacturer, catalogue number, lot, coating, and other unspecified properties unspecified.
5. Keep the original conversation and selection context intact.

No vendor search, inventory-registration journey, or definition-creation dialogue is needed when the generic definition already satisfies the request. CL should not ask the scientist to choose among dozens of products merely because many products fit a generic description.

“Put a rack with six 1.5 mL epp tubes on the deck” should likewise produce a rack containing six individually addressable tubes. In ordinary casual usage, that phrase can select the generic microcentrifuge-tube category without asserting a particular manufacturer's product. The original wording remains available; an explicit brand or catalogue requirement must be preserved when the scientist supplies one.

A generic arrangement may be a declared schematic layout. CL must not treat that arrangement as verified physical rack coordinates. Tube positions and exact dimensions become required when an operation actually depends on them.

**Zero setup friction does not abolish the existing AI review contract.** A normal compiled preview and its ordinary Accept action may remain. It means no additional registration or curation gauntlet before that action. Manual placement and AI placement use the same operation; this proposal does not silently authorize AI writes or remove existing signoff requirements.

## The specific-product path

For “Place a Thermo black-walled glass-coverslip imaging plate, catalogue 12345, on the deck”:

1. Preserve the manufacturer, catalogue identifier, and requested properties as explicit constraints. Here `12345` is an illustrative user-supplied identifier, not a verified product.
2. Search the existing definitions and products for a match. Distinguish an absent product from an absent definition and from untracked physical stock.
3. If needed, use the available ingestion/search capabilities to obtain product information, preferably from the manufacturer. Retain the source and retrieval provenance. A catalogue identifier is scoped to its manufacturer; a text resemblance is insufficient.
4. Reuse a suitable existing definition, or create the missing product-specific definition with the supported properties. Preserve the relationship to a generic category without claiming that a generic shape establishes coating, optical material, or other unverified properties.
5. Present the result through the existing native review surfaces, prefilled from the instruction and retrieved evidence. Ask only for missing or conflicting facts that matter; do not make the scientist retype information already supplied.
6. On acceptance, create the necessary records, place the corresponding run container, and resume the original request. Repeated resume or reload must not duplicate the product or vessel.

Creating a new definition is conditional on the appropriate definition being missing. Every request for a new physical plate must not create a new type, and every newly registered product must not duplicate an already adequate reusable definition.

If the supplied identifier and description conflict, CL shows that conflict. If retrieval is unavailable or inconclusive, it says “I could not verify this product,” rather than “this product does not exist.” It can preserve the requested product as pending, or offer an explicitly chosen generic alternative. It cannot report the exact-product request as complete after substituting a generic.

Manufacturer documentation supports a claim about the product specification. It does not prove that the physical plate in the scientist's hand is that product. The latter may remain an attributed user statement unless inventory or other evidence establishes it.

## Specificity is more than a catalogue number

A request for a “black, low-binding 96-well plate” contains constraints even without a vendor. The system must preserve those constraints and use a matching definition or retain them as unresolved. Omitting a catalogue number does not grant permission to replace black with clear or low-binding with untreated.

Conversely, “96-well plate” does not assert tissue-culture treatment, optical-bottom material, sterility, or any vendor identity. Unknown is not false, and unspecified is not permission to invent a value.

Generic library values are allowed as declared, sourced model values. They are not measurements of the actual vessel. A conventional well arrangement can support a schematic editor; nominal capacity alone cannot establish safe working volume, aspiration depth, optical compatibility, or robot calibration.

## Ask for detail at the operation that requires it

Requirements should be declared by the capability and applicable policy, rather than imposed by a global “complete your labware record” gate.

| Requested work | Appropriate requirement |
|---|---|
| Sketch a run using a generic plate | Generic definition, container identity, addressable wells; no product registration |
| Record historical use of an ordinary tube | Type and attributed report; unspecified product details are allowed |
| Calculate composition from reported additions | Correct quantities, units, and material relationships; catalogue metadata is not automatically required |
| Check whether an addition fits safely | Supported working capacity and relevant conditions; nominal appearance is insufficient |
| Generate robot motions | Applicable physical geometry, placement, and compatibility; a schematic drawing is insufficient |
| Perform an analysis sensitive to plate optics | The properties the method actually requires, or an explicit limitation on interpretation |
| Execute or release work governed by a quality policy | The evidence, identity, qualification, and approvals that the applicable policy declares |

When a requirement is missing, explain the dependency: “I need the bottom geometry to calculate aspiration depth.” Preserve the draft and allow independent work to continue. A method may remain pending, or a supported alternative may be proposed; the system must not fabricate the input or claim the dependent result.

Recording that work happened is different from approving it. Even if a controlled procedure lacked required evidence, CL should be able to preserve an attributed account and the discrepancy without presenting the work as compliant or authorizing its repetition.

## Progressive detail without rewriting history

Later enrichment is expected. A scientist may discover that yesterday's generic plate was a particular manufacturer's coated plate. Record that new identification, its source, who supplied it, and when. Preserve the earlier state and distinguish a correction from information learned later.

Do not mutate the shared generic definition into that vendor product; other runs still refer to the generic. Bind or revise the appropriate run container through the existing provenance and revision mechanisms. Signed or otherwise controlled records retain their established change procedures.

If a result depended on an assumption that the enrichment changes, mark the affected result for review or recomputation. Additional metadata must not quietly make an earlier analysis appear more certain than its original inputs supported.

Cross-run queries must also respect this distinction. Runs with generic plate descriptions remain useful, but CL must not imply that their coating or optical properties match a precisely specified run when those properties are unknown.

## Scientific rigor is not a compliance slider

The repository already declares Sandbox, Notebook, Tracked, and Regulated policy bundles. These provide a place to express oversight differences; this proposal does not add a second policy mechanism.

Honest identity, correct arithmetic, unit handling, preserved user constraints, and truthful provenance apply in every mode. Policies may differ in when acknowledgment, qualification, or approval is required. They cannot make a generic plate become a named product or turn absent evidence into a verified fact.

Ordinary research should be a first-class experience, not something scientists must label a demo to use comfortably. The exact bundle settings need a separate consistency review before implementation: an `authoringGate` or placeholder rule must not accidentally prohibit the generic drafting and honest recording described here. A valid generic reference is not automatically an unresolved placeholder. Permission to auto-create records is also not permission to invent their contents.

Configured oversight is a product behavior, not by itself a claim that a lab meets any external regulatory standard.

## What Hermes should implement and test

The generic and specific paths are complementary acceptance cases. Neither may be used to waive the other.

| Case | Required outcome |
|---|---|
| Generic 96-well plate, no registered products or stock | Visible, durable generic run container; no inventory setup, vendor search, or product-creation questions |
| Rack with six generic tubes | Six distinct addressable tubes, preserved contents/positions on reload, no invented vendor or lot |
| Existing exact product | Reuse its identity and definition, place a new run container as requested, no duplicate product/type |
| Missing exact product, suitable definition exists | Register the product against the appropriate definition and place it; preserve all explicit constraints |
| Missing product and required definition | Retrieve or collect supported properties, create what is missing, place it, and resume |
| Specified coating or optical material without catalogue number | Preserve the properties; no silent generic substitution |
| Search failure or conflicting product evidence | Honest pending state and targeted resolution; no false absence claim or fabricated match |
| Generic layout followed by robot execution | Layout remains usable; robot execution requests the missing physical facts at its boundary |
| Interruption after a record write | Recover existing effects and continue once; no duplicate type, product, or placement |
| The same request through chat and the picker | Same semantic identity, shared operation, equivalent persisted result |

Test scientific outcomes and user friction together. A generic plate path that writes perfect records after forcing the scientist through several setup forms fails this policy. A specific-product path that instantly draws the wrong plate also fails.

For the current prompt-1 campaign, retain the explicit Thermo product requirements. Add the generic path as a separate companion regression case rather than weakening the product test or deleting starter-pack data. Verify stored references alongside the screen: neither a plausible drawing nor a correctly named record alone proves completion.

The architect should give each assignment the applicable case and the level of specificity the sentence requires. The orchestrator should classify search, rendering, identity, persistence, and policy failures separately. Fixing a missing card must not introduce a new admission requirement or another guessing rule that drops the selected record id.

## Adoption recommendation

Promote the foundational statement near the top of `specifications/computable-lab-principles.md` after review, and reconcile existing wording about missing information, generic definitions, and admission rules against it. Keep implementation details and acceptance examples in a supporting document.

The reconciled policy should explicitly settle four recurring ambiguities:

- A saved definition is not physical stock.
- A generic run container is a legitimate result, not automatically an incomplete product.
- An explicitly requested product cannot be satisfied by silently using a generic.
- Required precision depends on the requested operation and applicable policy; it is not a universal prerequisite to starting work.

Update the existing architecture context and relevant Hermes instructions to point to that single statement. Superseded paragraphs should be retired from active instructions rather than left alongside contradictory amendments. Until adopted, this file is a proposal and does not silently change any binding ruling.

## Evidence consulted

- [Foundational principles](../specifications/computable-lab-principles.md) and [architecture of record](../specifications/architecture-of-record.md).
- [Definition identity ruling, including its superseding lightweight-recording amendment](/home/brad/git/cl-integration-2/.hermes/plans/decisions/DEFINITION-IDENTITY-UNIQUENESS-l2-20261113.md).
- [Starter pack and prompt-1 ruling](/home/brad/git/cl-integration-2/.hermes/plans/decisions/STARTER-PACK-AND-PROMPT1-l2-20261114.md).
- [Deck actions ruling](/home/brad/git/cl-integration-2/.hermes/plans/decisions/DECK-ACTIONS-ARE-THE-OPERATION-l2-20261114.md) and [absence rendering/probe ruling](/home/brad/git/cl-integration-2/.hermes/plans/decisions/ABSENCE-RENDERING-AND-PROBE-TIERS-l2-20261114.md).
- [Iteration-8 browser report](/home/brad/.hermes/cl/lanes/2/receipts/L2-PROMPT1-RECERT-1-ITER8-20261114T2223Z/report.md), reporting served revision `dc456071e0f5ce6e18b26b31e7adb64e0b94743f`; its own isolation caveats remain part of the evidence.
- Orchestrator handoffs [l2t2570](/home/brad/git/cl-integration-2/.hermes/plans/handoffs/2026-11-15T0055-L2-tick-l2t2570.md) and [l2t2575](/home/brad/git/cl-integration-2/.hermes/plans/handoffs/2026-11-15T0125-L2-tick-l2t2575.md). Filenames and timestamps are retained as found; this review did not reconcile their mixed timezone conventions.
- [Labware schema](../schema/lab/labware.schema.yaml), [labware-instance schema](../schema/lab/labware-instance.schema.yaml), and [declared policy bundles](../schema/core/policy-bundles/).

The lane checkout, profile files, and receipts are local evidence sources, not portable repository dependencies. No new browser certification, product lookup, policy change, or implementation was performed for this proposal.
