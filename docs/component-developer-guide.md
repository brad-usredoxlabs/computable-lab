# Building a scientific component

Choose the smallest interface that owns the work.

- Use a pure preview when the caller supplies all inputs. Start with [relative change](../components/relative-change/component.yaml).
- Use an authorized record read when the operation depends on identity, evidence, audience or revisions.
- Add a native editor only for working state that needs its own interaction, such as [paper review](../components/paper-intake/native.yaml).

## Baseline

The integration checkout at ecbca11ce exposed 17 native components, two preview-only components, three reservations and three preview operations. The GC package already shares a component ID across native and preview manifests. SHOW COMPONENTS lists public declarations. It cannot determine whether the current actor may use a specific record.

## Acceptance fixture

Use the synthetic [reading and intervals](../server/test/fixtures/comparison/example.yaml). A reading of 12 mg/L is above 8–10 by 2 mg/L. It falls within 9–13, which was measured with another instrument. Test those three facts independently. Never infer permission to adopt an acceptance criterion from arithmetic.

## Start with a pure operation

From a checkout with server dependencies installed, try the existing example.

```sh
node server/scripts/cll.mjs query 'SHOW COMPONENTS;'
node server/scripts/cll.mjs query 'DESCRIBE OPERATION bundle_reference_comparison;'
node server/scripts/cll.mjs preview bundle_reference_comparison '{"reading":12,"unit":"mg/L","lower":8,"upper":10,"range_unit":"mg/L","include_lower":true,"include_upper":true}'
```

Expect `above`, distance 2, and `executionAuthorized: false`. A caller can pass the returned operation revision to subsequent previews. On stale revision, inspect the contract again before retrying. The installed server takes its snapshot on startup. Restart after changing components.

To build your own package, run these commands in a development checkout.

```sh
node scripts/scaffold-preview.mjs elapsed-time
node server/scripts/cll.mjs query 'DESCRIBE OPERATION bundle_elapsed_time;'
node server/scripts/cll.mjs preview bundle_elapsed_time '{"start":100,"end":120}'
```

This creates a new directory and refuses overwrites. Expect 20 seconds. Reverse the timestamps to exercise the constraint. Change the owner, description, terms, inputs, outputs, rules and version before publishing. Include one successful and one rejected example. The [manifest contract](../components/README.md) describes the supported arithmetic. The [range handler](../components/reference-comparison/handler.mjs) uses a trusted pure module because branching and unit normalization exceed that arithmetic. Review handlers as installed code. Keep IO and authorization in the server. The time example has no record source, audience change or execution effect. Its scientific assumption is integer Unix seconds on the same clock.

## Offer a saved-record read

Publish domain terms in [read kinds](../schema/language/read-kinds.yaml) and describe the operation on its input kind. Verify SHOW KINDS, DESCRIBE KIND measurement and SHOW COMPONENTS from a live connection. The offline CLI can inspect installed bundles. An authorized record view needs a live session.

[The read](../server/src/comparison/read.ts) takes one authorization snapshot. It looks up visible assertions within the read budget and checks their linked sources. [The comparison](../server/src/comparison/compare.ts) resolves a one-based inline row, verifies the individual measurement definition, then calls the installed preview. Missing units require a source correction. Multiple rows require an explicit selection. Use AGAINST to narrow a large search. Missing, inaccessible and retired intervals produce the same public diagnostic.

In Pi web, enter a complete statement with a semicolon. In Pi CLI, prefix the statement with `/lab-read `. An agent uses the same statement with lab_query. These IDs belong to the temporary test lab.

```sql
SHOW COMPARISONS FOR @"MSR-TEST" ROW 1;
SHOW COMPARISONS FOR @"MSR-TEST" ROW 1 AGAINST @"ASN-A";
SHOW COMPARISONS FOR @"MSR-TEST" ROW 1 AGAINST @"ASN-A" AS CRITERION;
DESCRIBE RECORD @"EVD-ASN-A";
```

No user journey, conversation state machine, model-specific prompt or draft is required. Use lab_preview for raw arithmetic. Use lab_draft for real working state. Native editors require an implemented native owner, a generated trusted handler and the host's consent and permission checks. Older journey scaffolds and Classic chat integration are compatibility paths. See the [scientific contract](../specifications/component-contract.md) and [Pi interface](../pi-lab/README.md).

## Three independent decisions

| Axis | What to check | Limit in this example |
| --- | --- | --- |
| Control | Use the installed [policy](../config/ingestion/governance.yaml), destination field and purpose. Pin the policy digest. | AS CRITERION reports validation and independent review. Without a controlled destination and signed review, adoption stays prohibited. No review starts. |
| Stewardship | Resolve every source as the current reader. Recheck dependencies on save and on web history access. | The comparison confers no sharing, processing, custody or redistribution grant. A saved assertion inherits source restrictions. A local terminal transcript remains under the user's control. |
| Scientific authority | Separate definition, context, assertion, supporting evidence and result. Check population, instrument, method, evidence direction and retractions. | Only explicitly linked evidence is assessed. QC notes require inspection. A condition match establishes neither statistical significance nor fitness for release. |

Use the [fixture builder](../server/src/comparison/fixture.ts) for valid YAML record shapes and private-record ownership. The definition identifies an individual measurement. The assertion owns the interval, endpoint rules, origin and locator. Its evidence links to a context and a result. The reader keeps each interval separate. Only g/L, mg/L, ug/L and µg/L conversions are implemented. No cohort estimation, file-backed row extraction or batch processing is implied.

## Reviewed persistence and presentation

For an exploratory result with contexts, pass the returned `proposal` unchanged to lab_propose or the usual CLL review service. Review the proposed assertion before saving. A human interpretation belongs in the assertion statement. The [save service](../server/src/comparison/save.ts) recalculates from current authorized records and compares the digest. The saved outcome carries input editions, selector, conversion inputs, operation revision, policy, evidence and numeric output. Authorship and time come from the reviewed write and Git history. Replay the receipt's inputs with its operation and revision. If rules changed, use the original checkout to reproduce them. Refresh a changed source and review a new assertion. Reuse the request key only for a retry of the same write.

The [plot](../server/src/comparison/plot.ts) uses brackets for included endpoints, parentheses for exclusions and a triangle for the reading. Text gives the exact values even when plotting resolution is insufficient. Both Pi clients consume the same text. The browser links to records and preserves raw tool output for inspection.

## Conformance

Install the server, app and pi-lab/web dependencies. From the root run the first command for offline checks. The second adds Chromium against a running local Vite checkout. The third sends the synthetic question to the configured Qwen provider in both clients and requires a working Pi profile. The disposable API exposes no writes.

```sh
scripts/check-reference-comparison.sh
CL_VITE_URL=http://localhost:5223 scripts/check-reference-comparison.sh
CL_COMPARISON_LIVE=1 scripts/check-reference-comparison.sh
```

The tests include the compiler and public registry, Pi tool and direct command parity, real temporary Git records, denial, stale review, discard, approval, retry and an empty-directory scaffold exercise. The [implementation plan](../specifications/reference-comparison-implementation-plan.md) lists the remaining release criteria.

## Core change log and gaps

- Measurement and assertion schemas add optional context and typed outcomes. Existing records require no migration. New scientific interpretations need their own evidence rules.
- Live CLL adds a grammar branch and read dispatch for saved comparisons. A raw bundle registers automatically. New record-backed semantics still require server code.
- Reviewed insertion and knowledge dependencies enforce recalculation and source access. The shared Pi web history now checks record dependencies passed by tools and direct commands. Pi CLI exposes the direct read command too.
- Both clients render a range result in existing output surfaces. No dedicated screen or extra tool was added.
- A synthetic Qwen run used 10 CLI queries and 7 web queries, including a guessed ID rejected by the reader. Both recovered without user intervention and explained the different instruments. Discovery cost varies by run. No release authority was inferred by the service.
- The elapsed-time example is an automated isolated registry exercise. An independent developer walkthrough remains open. Real deployment policy, source quality, full literature counterevidence and downstream distribution require separate review.
