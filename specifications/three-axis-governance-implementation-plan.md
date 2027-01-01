# Three-axis governance through CLL

**Proposed implementation plan · 30 December 2026**

Implements [principles 26 and 27](computable-lab-principles.md#26-governance-follows-use) across scientific objects and operations. Extends the [library pilot](../docs/library-governance.md) and its [release gates](library-use-governance-implementation-plan.md#7-delivery-order-and-release-gates). The commands below are proposed language extensions.

## First release test

Maya asks, “Can I use this table to set the acceptance criterion for this project, and who will see my work?” Answer from a single preview, before anything changes.

- **Control** identifies the intended use, applicable project and lab rules, and the independent review required for the criterion. Saving a background citation remains available.
- **Stewardship** explains that the project's mandatory PI grant covers the result, identifies any new access caused by this proposal and leaves Maya's annotations private. If the PI already has access, say so.
- **Scientific Authority** identifies the passage, relevant experimental conditions, two visible competing interpretations and any unresolved applicability question. Approval of this use cannot settle the disagreement.

Ask for missing instrument context only if it affects the decision. Once supplied, offer to prepare the specific review. Repeat with AI disabled. The same facts, restrictions and available actions must appear. The preview itself creates no request, grant or approval.

## Proposed CLL contract

Use explicit targets so a follow-up cannot silently switch to the last object in chat.

```cll
DESCRIBE GOVERNANCE OF @"RUN-044";
SHOW CONTROL OF @"RUN-044";
SHOW STEWARDSHIP OF @"RUN-044";
SHOW SCIENTIFIC AUTHORITY OF @"CLM-7";
```

Object inspection explains the current revision and what depends on the proposed use. If a claim or operation is missing, return the unresolved question. Never issue a universal permission or a claim-independent verdict on a publication.

```cll
DESIGN reliance USING associate_source
  FROM @"source-id" ON @"RUN-044"
  WITH destination_field = "acceptance_criterion",
       purpose = "validation", passage = ?passage;
SHOW GOVERNANCE FOR reliance;
SHOW CHANGES FOR reliance;
SHOW REQUIREMENTS FOR reliance;
```

Reuse CLL binding to supply missing values. Each inspection projects the same compiler response. Extend the existing requirements query to return outstanding decisions with their reasons. Describe supported operations, fields, evidence types and capabilities through the existing catalogue. An unsupported operation returns an explicit limitation. No CLL command may sign, grant access or apply a preview.

## Shared result

Create a versioned, typed governance result in `server/src/governance/`. Both native controls and the AI request this result from the same service. The server resolves the authenticated actor and authorized scope. Model access also requires the applicable processing permission.

| Part | Required content |
|---|---|
| Context | Accessible object revisions, operation, destination field, declared and effective purpose, project, instrument, policy versions and evaluation time |
| Each axis | Applicable facts, provenance, rules, uncertainties and what the proposed effect would change. Distinguish unavailable, unknown and inapplicable wherever safe |
| Decisions | Affected action, originating axes, reason, missing information, eligible role, required evidence, independence, expiry and authorized next action |
| Outcome | Available actions, blocked actions, unresolved questions and required confirmations, reviews or signatures. Preserve simultaneous obligations |
| Verification | Server-held dependency snapshot, opaque preview identifier, freshness conditions and eventual receipt reference |

Keep decisions separate from evidence. A contradictory finding becomes a procedural block only under an applicable rule. A policy permission supplies no evidence of scientific validity. An approval confers no new read rights.

Filter before traversal, aggregation, ranking or model context construction. Return the same external response for absent and inaccessible targets. Never expose hidden evidence through counts, changes, identifiers or review notifications. If restricted evidence affects a decision, expose only the permitted next action. Keep internal dependency hashes out of unauthorized responses.

## Delivery order

### 0. Establish the baseline and freeze the first fixture

Trace one publication, claim, project result, private note, planned run and effective instruction through the current checkout and the separate library integration work. Map the record revision and access authority for each. Record expected answers for investigator, second investigator, PI, QA reviewer and unauthorized reader. Include a project with mandatory PI access and one without it.

**Exit test.** Capture current API, native and tool behavior, including gaps. Fixtures demonstrate the difference between human read access and model processing permission. Reuse the existing parser and stores.

### 1. Deliver read-only inspection for the first fixture

Extend `server/src/cll/ast.ts`, `index.ts` and `governance/use/Compiler.ts`. Add the result schema and a read-only endpoint under `/api/governance`. Route `inspect_governance` and Inspect CLL through the same evaluator. Support the three object queries and one proposed source association end to end. Start with the existing readers below. Mark unsupported facts explicitly and advertise only working capabilities.

**Exit test.** All example queries parse. The UI, HTTP and tool results agree for the same permitted context. Anonymous inspection exposes no instance data. Repeated previews leave the store, journal and review queue unchanged.

### 2. Resolve Control and Stewardship across operations

- **Control** reuses `RunPolicy.ts`, readiness checks, lifecycle rules, `use/Reliance.ts` and `use/Gate.ts`. Resolve effective purpose from persisted context and applicable rules. A requested lower purpose cannot weaken a controlled task. Cover citation, method adoption, run start and document release.
- **Stewardship** reuses `PolicyBook.ts`, `Workspace.ts`, authorization explanations and `use/Sources.ts`. Separate attribution, custody, ownership, required access, defaults and discretionary grants. Evaluate discovery, reading, editing, model processing, redistribution and signing individually. Treat missing ownership facts as unknown.
- Add proposed sharing, project assignment and custody changes. Compare effective access before and after, including effects on linked outputs. Show authorized audience changes and why each occurs. Do not infer access from a job title, citation or collection membership.

**Exit test.** A PI sees only mandated evidence. A custodian transfer preserves authorship. A project move cannot silently expand rights. A controlled run cannot be downgraded through chat. The preview and enforcement paths agree on each fixture.

### 3. Resolve Scientific Authority at the claim level

Reuse the permission-filtered inquiry reader behind `Projects.tsx` and the existing claim, assertion, evidence and relationship schemas. Trace a claim to exact passages or observations, contributor, source revision, shared origins and supporting or opposing links. Compare stated conditions with the proposed use. Distinguish an untested condition from a known mismatch. Record missing context explicitly. Preserve disagreement and distinguish independent replication from multiple citations of one dataset.

**Exit test.** Two authorized investigators can reach opposing conclusions from the same source. A third reader cannot infer private work. A manual can support a device specification without establishing assay validity. Withdrawal makes dependent uses stale while preserving the historical record.

### 4. Preview changes and route the smallest decision

Compute current and proposed results against one consistent snapshot. Combine obligations without losing their originating axes. Ask for only facts that could change the result. Deduplicate existing valid approvals and pending requests within exact scope. Route independent review only after explicit submission. Keep signoff in authenticated native controls.

On submission and at execution, resolve permissions and recompile against current policy, dependencies, reviewer eligibility and expiry. Reject changed proposals with a fresh explanation. Bind the receipt to the reviewed effect and prevent duplicate effects on retry. Enforce the same checks on direct write and release paths.

**Exit test.** Change one fact at a time between preview and submission, including membership, intended use, source revision and reviewer eligibility. Stale approval never authorizes a changed effect. Retrying a valid submission creates one request. An unrelated draft remains editable.

### 5. Put the answers where the work happens

Add a compact “Why?” view to the record and task, with the three axes available on demand. Show only consequential changes inline. Extend My access and Decisions with links to the same explanation. Give QA a read-only policy simulation on authorized fixtures showing affected actions and audience differences. Reuse the saved-record prompt and AI tools to detect a change in use. Treat inferred intent as a question until confirmed.

**Exit test.** Complete Maya's journey from the editor, chat and native controls with inference disabled for the native run. Resume after deleting chat. No lifecycle navigation is required. QA can explain the exact reason for a review and its scope.

### 6. Expand coverage and release by operation

Maintain a tested capability matrix by object kind, operation, UI, CLL, API, model retrieval and enforcement point. Expand to report publication, derivative exports, investigator departure and policy changes. Verify search, caches, embeddings, gateway tools and notifications under access changes. Reuse the signed journal and independent verification procedure. Keep unsupported paths disabled for controlled reliance.

Run previews alongside existing enforcement on approved fixtures, then in a consenting pilot project. Measure disagreements with adjudicated decisions, missed consequential changes, unnecessary prompts and duplicate requests. Avoid logging private text. Disable suggestions independently of enforcement. If required facts are unavailable, pause only the dependent action.

**Release gate.** Require parity across supported entry points, no unauthorized disclosure and no successful controlled action without current authority. Any failure holds that operation out of rollout. Publish the coverage matrix and remaining limitations with each release.
