# Computable Lab paper intake and knowledge architecture review

**Decision under review.** Computable Lab (CL) is a scientific notebook with ontology-backed terms, run and measurement records, PDF intake, a chat-driven component system, and search over recorded relationships and source passages. We want knowledge to accumulate across papers and experiments and eventually support predictive modeling in Python or PyTorch. We propose two delivery points. Ship paper-to-library intake first. Then demonstrate one paper-to-experiment-to-dataset loop before calling the knowledge layer ready.

## The case the design has to explain

A scientist asks whether clofibrate increases the proportion of fatty acids that are monounsaturated (MUFA). In the liver PS/PI fraction of treated versus vehicle-control mice, Wheelock et al. report a 3.1-fold change in MUFA abundance and a 1.3-fold change in total fatty acid abundance. Their quotient gives an approximately 2.4-fold change in the ratio of group means. Figure 2 shows concentrations. The five mice per group yield one published comparison here. Individual fractions and the significance of the derived ratio remain unknown. [Wheelock et al. (2007)](https://doi.org/10.1007/s11306-007-0052-8)

## Proposed design

1. **Distinguish meaning, measurement, and result.** The phrase “MUFA share of fatty acids in liver PS/PI” identifies one semantic object with YAML-defined roles. Text spans point to individual bindings. A separately versioned measurement definition records actual analyte coverage, denominator, molar or mass basis, and aggregation rule. Each observation pins that definition. The two Table 1 operands and their derived quotient are addressable observations linked by a replayable calculation. Preserve original values, independent units and groups, uncertainty, and distinct coverage, detection and significance states. Record when the source was published and when CL learned each observation.
2. **Accumulate scoped findings.** A claim expresses a reusable proposition. An assertion records what a paper or run found under a particular comparison. Evidence reopens the exact PDF version, passage, table, figure, or lab result. A broad search can discover this finding. A scientist can deliberately save the broader claim that the increase *can occur* in a liver phospholipid fraction and link Wheelock as one example. A statement about what *generally* happens across fractions requires additional evidence. Private and group grants apply throughout.
3. **Build mechanisms one claim at a time.** A hypothetical receptor → gene expression → gene product → lipid → receptor loop can reference independently evaluated claims. A prospective experiment can also score a prediction of the whole mechanism at a pinned revision. A phenotype shared by several possible mechanisms leaves the intervening edges unresolved. Give the original experiment an identity across publications and reanalyses; count independent cohorts with known provenance.
4. **Build datasets for a declared question.** The versioned definition specifies the unit of observation, target, prediction-time features, eligible measurement definitions, conversions, and how related observations are grouped. Search can retrieve results under different fatty acid panels; strict exports exclude mismatched or unknown definitions with reasons. Every frozen row links to its sources and transformations. Source access applies transitively to managed derivatives, exports, and future model artifacts.

## Shipping boundary

The paper release covers DOI, URL, or upload intake, a single editable chat/UI draft, ontology review, exact citations, atomic Save, cross-project Find, and selective sharing. The knowledge-layer demonstration adds a frozen prediction, a compatible run fixture, and an intentionally incompatible denominator or lipid pool. Both results must be discoverable, and the strict dataset must explain the exclusion. A real hepatocyte GC-FID experiment is a candidate for subsequent biological validation. PyTorch qualification and predictive performance follow this evidence lifecycle demonstration.

## Questions for an independent reviewer

- What is the smallest defensible rule for deciding that two papers measured the same quantity? How should differences in assay coverage or denominator affect reuse and model eligibility?
- Can the proposed records distinguish evidence for a downstream phenotype from evidence for a specific feedback edge, including contrary findings, repeated citations, and inconclusive runs?
- Which information would be irrecoverable if omitted at intake? Could this observation contract prevent aggregation errors and use of future information while keeping source permissions enforceable?
- Is one experiment handoff and one dataset export the right second delivery point? What would you simplify, and which concrete experiment would expose a flaw before more infrastructure is built?

[Full implementation plan and acceptance tests](paper-intake-mvp-implementation-plan.md)
