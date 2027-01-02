# Reference comparison and the CL component developer guide

Proposed implementation order · 1 January 2027

Build a working component and write the guide alongside it. A developer should be able to follow the guide in a clean checkout and offer a scientific operation to Pi, CLL and the web without writing an agent workflow. Every phase ends with a runnable example and a test. Keep a short log of changes required outside the component, why each is needed and whether another component benefits.

## Acceptance scenario

A scientist asks “Is this reading outside our reference range?” A synthetic dataset has a reading of 12 mg/L. A cited interval is 8–10 mg/L inclusive. A second interval is 9–13 mg/L and comes from a different instrument. The first source supports exploratory use. The project requires independent review before adopting an acceptance criterion.

- With the first interval, report 2 mg/L above the upper bound. Give the source, edition and relevant conditions. A difference from a boundary says nothing by itself about statistical significance.
- With both intervals, show the numerical result for each and explain the instrument difference. Withhold a single applicable verdict if the evidence cannot distinguish them.
- Ask “Can we use that as a release criterion?” Show the required decision, audience and evidence limits. Leave the criterion unchanged. Confirm that asking the question did not create a review or grant access.
- Repeat with an unauthorized source, a changed revision, and AI disabled. Test the same operations through direct calls, Pi CLI and Pi web. Never reveal a hidden source through counts, explanations or cached history.

## Phase 0 — Establish the baseline and write the guide outline

Inventory [component packages](../components/README.md), [the scientific contract](component-contract.md), [Pi tools](../pi-lab/README.md), [Library governance](../docs/library-governance.md) and [the three axes](computable-lab-principles.md). Verify installed CLL and API behavior against a temporary lab. Mark proposed commands as proposals. Check whether the native and preview registries can share an ID, how revisions are pinned and which measurement layouts are readable.

Create docs/component-developer-guide.md with a decision tree for a pure preview, a record-backed operation and a native editor. Add the acceptance fixture, actors, test policy, expected results and baseline inventory. Define the smallest first release as one exact scalar, one explicit interval and a read-only comparison. Defer inferred intervals, group statistics, batch jobs and dedicated screens.

**Gate** — A fixture runner can load the records and identify missing capabilities without a model, production credentials or changes to a real lab.

## Phase 1 — Define scientific identity and evidence

Reuse [measurement](../schema/lab/measurement.schema.yaml), [measurement context](../schema/lab/measurement-context.schema.yaml), [measurement definition](../schema/knowledge/measurement-definition.schema.yaml), existing quantity types, claims, assertions and evidence. Identify a reading by dataset revision and a validated selector such as channel, well and timepoint. Never silently select the first row.

Represent a reference interval as a typed value associated with a scoped assertion. Introduce a separate record only if independent reuse, ownership or revision tracking requires one. Include the quantity definition, bounds, endpoint inclusion, units, reference population or material, method, instrument restrictions, source revision and evidence location. Preserve who asserted its applicability and why. Distinguish a reported interval, an observed historical spread and a policy acceptance limit. A measurement definition states what was measured. An assertion states where the interval applies.

**Gate** — Round-trip the fixture through YAML and the registry. Two conflicting assertions coexist. Missing units, an ambiguous selector, a group summary used as an individual observation and a reversed interval produce specific diagnostics.

## Phase 2 — Ship the smallest useful calculation

Create components/reference-comparison/ with component.yaml, input and output schemas, compiler rules and tests. Follow [relative change](../components/relative-change/component.yaml). Register a pure preview operation, provisionally bundle_reference_comparison. Use YAML for supported arithmetic. If classification needs a trusted pure handler, document the limitation before considering a shared compiler extension.

Return the normalized reading, interval, below/within/above relation and distance to the violated boundary in the same unit. Distinguish an excluded endpoint from an included one even when distance is zero. Compare before rounding. Start with identical units and add only verified conversions. Reject unsupported dimensions, unstated units, non-finite values and ambiguous qualifiers. Preserve original values. Never infer a mean or distribution from two bounds.

**Gate** — Test endpoints, exclusions, zero, negative values, precision, conversion, stale operation revisions and invalid inputs. Verify identical results through the bundle CLI and lab_preview. Confirm zero record writes. A raw preview makes no claim about record origin or applicability.

## Phase 3 — Connect records and evaluate governance

Build one server-side path that resolves authorized records and their revisions, extracts the selected reading, evaluates candidate applicability and invokes the same calculation. Return separate fields for arithmetic, applicability, uncertainty, evidence, and decisions for the intended use. Preserve unknowns and conflicting evidence. Use the existing governance inspection and enforcement services where supported. Record any coverage gaps explicitly.

| Axis | Required behavior | Negative test |
| --- | --- | --- |
| Control | Evaluate purpose, process maturity, validation, review, signatures and applicable policy revisions. | An exploratory preview cannot authorize release. |
| Stewardship | Check actor, custody, permissions, source-use obligations and destination audience. | Revoke access between preview and save. No write or disclosure occurs. |
| Scientific Authority | Check the specific assertion, source quality, measurement definition, population, method, instrument and counterevidence. | An approved source with a mismatched method still yields an applicability warning. |

**Gate** — Change one axis at a time and assert that unrelated decisions remain unchanged. Block consequential use when required checks are unavailable. A policy decision cannot convert uncertain evidence into support. Preserve the direct, model-free inspection path.

## Phase 4 — Offer the service to CLL and Pi

Use published inventory and shared CLL read registrations for discovery and authorized record lookup. Verify what SHOW COMPONENTS, DESCRIBE KIND and existing inspection tools actually return. Expose the record-backed operation through a typed shared interface. If existing tools require an open draft, add a reusable read-only operation interface for saved records. Keep authorization on the server. Avoid a new comparison-specific Pi tool, URL dispatcher, keyword router or startup instruction.

Describe inputs, effects, output semantics, prerequisites, evidence inspection and recoverable errors. Supply short examples for CLI and web. Have the host retain opaque revision pins. Use lab_draft only if there is a genuine editable working state. Register any reversible edit through the native declaration and consent checks. Keep the scientist free to ask follow-up questions in ordinary language.

**Gate** — Given the fixture and just the original question, live Qwen discovers the service, compares the selected reading and explains the result. Test an ambiguous range, a corrected selection and a missing unit. Record tool calls, retries, unsupported claims, human interventions and writes. Replay the same contract with a scripted client.

## Phase 5 — Save and present results

Keep comparisons ephemeral until the scientist requests persistence. Reuse the reviewed write path for saved comparisons or interpretations. Pin input and source revisions, selector, operation revision, conversion, actor, time, purpose, decisions and evidence. Keep a proposed interpretation separate from the computed result. Recheck access, policy, input versions and destination audience on commit. Ensure retries cannot duplicate a save. Recompute into a new revision when sources change.

Render the same result as accessible text, a terminal range plot and a web range plot with units, endpoint markers, applicability and links to evidence. Start in existing result surfaces. Add a standalone surface only for a demonstrated inspection or review need. No chart should imply scientific certainty through color alone.

**Gate** — Verify model-free and agent-assisted parity, including stale review, cancelled save, approved save, reload, and reproduction from pinned data. Confirm the plot and text agree for both ranges.

## Phase 6 — Prove the guide works

Finish the guide, a minimal scaffold and a conformance command. Link them from the component README and scientific contract. Label compatibility instructions for older journey and chat infrastructure. Cover registration, validation, evidence, all three axes, Pi exposure, optional UI, provenance, recovery and test commands. Document every required core change from the log.

Have a second developer or clean coding-agent session use only the guide to add a small independent operation, such as comparing two timestamps against a declared time window. Run registry, CLL, authorization, compiler, CLI, Chromium and live-model checks. Publish the fixture, expected outputs and gap log with the guide.

**Release gate** — The second operation is discoverable without a custom prompt or conversation controller. Each governed operation has a tested decision on each axis or a documented reason an axis does not apply. No unresolved capability is advertised as available.

## Later extensions

Add versioned historical cohorts and documented interval estimation only after defining inclusion, exclusions, aggregation, minimum sample sizes and uncertainty. Add batches through existing jobs and notifications when volume justifies them. Literature discovery can suggest additional intervals. A scientist must be able to inspect the source and applicability before adopting one.
