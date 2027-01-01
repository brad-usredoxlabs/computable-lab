# Material knowledge audit · 28 December 2026

Scope covers the integration checkout at 9b39a8099 with local concept and pricing changes, the live CLL creation catalog, and the current lab records tree at 56df047. Findings below are code inspections unless explicitly marked as tested. No scientific records were changed.

The findings below describe the pre-change state. The [updated CLL guide](computable-lab-language.md#material-knowledge-and-provenance) covers the implemented reads, reviewed writes and clofibrate example.

## Capabilities at the time of the audit

| Question | Finding | Evidence in the checkout |
|---|---|---|
| Can CL distinguish the material from a statement about its activity? | Yes. A material has an exact identity and can carry activities. The activity entry has a relation, target and optional note. It has no typed claim or evidence link. Claims support ontology triples. | [Material](../schema/lab/material.schema.yaml), [claim](../schema/knowledge/claim.schema.yaml) |
| Can Qwen author a connected chain of knowledge? | Partly. Live CLL writes require statement and paperStatement=true for claims. Assertion writes expose statement, scope and comparisonDescription. Neither provides the complete typed links. The evidence adapter verifies an archived passage, target, result and context. It cannot cite a standalone ontology axiom that way. | [Write declarations](../config/drafting/adapters.yaml), [review service](../server/src/agent-runtime/InsertReviewService.ts) |
| Can a reviewed paper supply the chain? | Yes. The publisher creates a claim, context, assertion, observation and evidence. It uses a semantic object for the claim object. A paper finding needs its own scope and source. | [Paper publication](../server/src/knowledge/paper/PaperPublication.ts), [intake interface](../app/src/literature/paper/PaperIntake.tsx) |
| Can Pi-Lab find all evidence for one material? | Partial. Claim triples and evidence fields are readable. The concept index groups by identity and follows product, specification and instance links. It does not collect claims. The connected SELECT path uses tables with no graph relations. Assertions, specifications and derivations lack dedicated field projections. | [Concepts](../server/src/cll/concepts.ts), [read fields](../schema/language/read-kinds.yaml), [chat reads](../server/src/cll/chatRead.ts) |
| Can Pi trace a conditioned medium back through production? | The derivation schema and state reader represent lineage and missing inputs. The connected chat query path does not publish that reader. No generic CLL insert for material-spec or material-derivation appeared in the live catalog. | [Derivation](../schema/lab/material-derivation.schema.yaml), [state reader](../server/src/cll/state.ts) |
| Can products be tied to a formulation? | A specification can reference a vendor product. The vendor-product write adapter links the material and lacks structured composition inputs. A shared concept cannot establish that the formulation qualifies. | [Specification](../schema/lab/material-spec.schema.yaml), [vendor product](../schema/lab/vendor-product.schema.yaml) |
| Does costing enforce scientific requirements? | It checks product identity, explicit offer, package, pricing conditions and stock. It does not evaluate claims or formulation requirements. No automatic substitution was found in this path. | [Manifest pricing](../server/src/cll/pricing.ts), [costing](../server/src/procurement/Costing.ts) |

## Clofibrate as a regression case

The live material MAT-087D7A18F0592DE94F2DBD60B7E9C8A3 identifies CHEBI:3750. No claim, assertion or evidence record folders were present at the inspected records revision. The following example passed the CL claim validator in memory. The ID is illustrative. Use the web form's generated ID when available.

```yaml
kind: claim
id: CLM-CLOFIBRATE-ROLE
statement: Clofibrate has the biological role of a PPARα agonist.
subject: {kind: ontology, id: "CHEBI:3750", namespace: CHEBI, label: clofibrate}
predicate: {kind: ontology, id: "RO:0000087", namespace: RO, label: has role}
object: {kind: ontology, id: "CHEBI:70782", namespace: CHEBI, label: PPARα agonist}
```

[ChEBI's clofibrate entry](https://www.ebi.ac.uk/chebi/CHEBI%3A3750) reports this exact role. Keep a dated source reference. A separate experiment can evaluate receptor activation in its own context. A relevant paper reports species-dependent responses [PMID 15319530](https://pubmed.ncbi.nlm.nih.gov/15319530/). Keep clofibric acid separate from clofibrate.

Two retrieval problems deserve tests.

1. [The class registry](../schema/registry/compound-classes/PPARa-activator.yaml) associates the activator class with [water](https://www.ebi.ac.uk/chebi/CHEBI%3A15377) and [ethanol](https://www.ebi.ac.uk/chebi/CHEBI%3A16236). [The registry test](../server/src/compiler/pipeline/passes/CompoundClassChebiLink.test.ts) asserts both IDs. Correct the registry and replace the fixture assertions with checks of scientific meaning. This finding alone does not establish that an erroneous substitution occurred.
2. The [paper planner](../config/agent/question-planner.yaml) and [same-agent traversal](../server/src/graph-query/VersionedGraphSources.ts) explicitly look for CL:agonist_of. The [projection](../server/src/graph-query/QualifiedProjection.ts) derives targetKey from object.label. A role triple uses RO:0000087, and a paper semantic-object pin may lack a label. Test recall for each representation. CHEBI:70782 denotes the role. A direct CL:agonist_of statement instead needs a receptor as its object.

## Recommended order

1. Correct the registry issue. Verify no activator search returns water or ethanol from those links.
2. Expose validated triple fields, scoped assertion links and source citations through the existing shared write path. Support a pinned ontology release or dated source separately from an experimental result. Preserve explicit unknowns and retractions.
3. Expose the existing lineage and knowledge relationships to connected CLL. Resolve the exact chemical identity across local and ontology references. Map role and receptor queries through a reviewed vocabulary mapping, retaining original statements and sources. Require identical results across Pi-Lab and web for the same permissions.
4. Evaluate specification requirements as satisfied, contradicted or unknown before comparing eligible products. Test a missing composition declaration, a derivative with undocumented parental traits and a control supported only in a different context.
