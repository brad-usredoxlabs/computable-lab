# Library use, ownership and approval through CLL

**Implementation plan · proposed · 30 December 2026**

The [three-axis governance plan](three-axis-governance-implementation-plan.md) extends this pilot to cross-object inspection and previews under principles 15 and 16.

## Principle for Computable Lab

**Govern the change in use where the work happens.** Every governed class and operation must describe itself through CLL. AI can discover what the class means, recognize a proposed use, gather authorized evidence, identify the applicable obligations through the compiler and ask the right person for the smallest outstanding decision. The deterministic compiler evaluates policy, produces the preview and directs the authorized service to apply the exact reviewed effect. Only a verified receipt establishes completion.

This extends [principles 12 and 14](computable-lab-principles.md) and [CLL sections 5.4, 6 and 7](computable-lab-language.md). It applies equally to sharing a dataset, adopting a method, changing an access policy and releasing a controlled document. No routine workflow asks a scientist to advance a status.

**First release test.** Maya adds an eligible paper. Luis can find the paper without seeing Maya's notebook. Maya quotes it in a draft, later uses a particular table to justify a method choice, then proposes the method for controlled use. CL notices each change. It asks one meaningful question at the first ambiguity, routes the review to an eligible person, and blocks only the unsupported use. A second project still sees ordinary literature. Replay the same journey without inference.

## 1. Establish the integration baseline

Two development trees currently contain complementary work. Verify revisions and reconcile contracts on one integration branch before implementing a second store or parser.

| Existing owner | Integration task |
|---|---|
| Integration checkout `computable-lab-integration`, `server/src/library/{catalog,registry,read,links}.ts`, `config/ingestion/library.yaml`, `app/src/library` | Reuse the native record, attachment and version identities. Keep library-document for classification or standalone bibliography and library-collection for membership. The older LibraryHandlers in this checkout serves a different catalog. |
| Integration `server/src/cll/{catalog,resolve,questions,proposal,author,readKinds}.ts` | Extend the installed catalog, resolution, questions and proposal paths. Verify actual support for each inspection statement. The CLL specification includes future syntax. |
| Integration `SourceReadService`, paper source workbench and [Paper Intake](paper-intake-mvp-implementation-plan.md) | Retain private acquisition drafts, pinned passages, reviewed selections and independent claims. Split the shareable source from the reader's private work. |
| This checkout `server/src/governance`, `security/AuthorizationService.ts` and [governance workspace](../docs/quality-governance-workspace.md) | Reuse identity, project rules, impact preview and independent publication of policy. Close permissive missing-policy and fallback-identity paths for governed effects. |
| This checkout `server/src/integrity`, revision service and [controlled publisher](../docs/qms-integrity.md) | Check both trees agree on revision identities, hashes and reads. Extend signed evidence coverage for authoritative use decisions. Today's publisher covers signed documents and related evidence only. |

Capture a disposable fixture with two projects, private and shared sources, two investigators, a PI, domain reviewer, QA and a restricted collaborator. Test the merged baseline with an unsigned manual edit and with a user who cannot see either project. No live ACL changes during migration.

## 2. Model independent decisions

A single status cannot answer “can I discover this?”, “is the evidence sound?” and “may this guide this run?”. Keep three histories.

1. **Source and revision.** Native identity, optional attachment, immutable digest, edition, origin, rights evidence, retention and extraction quality. Group related editions by work. Deduplicate bytes separately from permissions. A DOI alone cannot identify an exact file.
2. **Scientific interpretation.** Reuse claims, assertions, evidence anchors, contrary findings and contributor attribution. Keep private highlights, reading history and unpublished hypotheses independently protected. Two people can reach opposing conclusions from the same passage. The PI sees only authorized evidence.
3. **Use and authority.** A versioned association connects an exact source or passage to a destination revision, purpose and scope. Adoption is a decision about that association. An effective SOP still has its own lifecycle. Approval of a reference cannot release an SOP or authorize a run.

Display K0 acquired and K1 indexed as processing facts. Derive K2 curated, K3 endorsed and K4 approved reference from relevant decisions in the current scope. Allow direct paths when policy permits. Display “Approved for method M revision 3 on instrument A through June” instead of a global badge. Retraction, conflicting evidence, expiry and poor extraction are independent flags.

### Proposed records and interfaces

| Contract | Minimum content |
|---|---|
| Governance class descriptor | Stable ID and revision, native types, recognized uses, relationships, predicates, required facts, acceptable evidence sources, authorities, permitted effects, implementation IDs, diagnostics and test fixtures |
| Source rights and custody | Custodian, contributor, basis and evidence, allowed metadata/full text/indexing/model processing/redistribution, audience ceiling, embargo, retention, hold and policy revision |
| Use association | Source ref + digest + anchor, destination ref + revision + field, purpose, project, site/instrument/method scope where applicable, author, provenance, previous association |
| Observation | Idempotent event ID, triggering action and actor, source and destination pins, observed relationship, visibility, timestamp and evidence. Separate AI hypotheses and confidence from observed facts |
| Compiled decision | Decision ID, actor and audience, effect diff, effective policy and catalog revisions, dependency hashes, satisfied and outstanding obligations, blockers, permitted next actions and expiry |
| Review and receipt | Exact proposal digest, reviewer identity and authority, signature meaning, rationale, time, scope, expiry, supersedes or revokes link, resulting revision and durable receipt |

Reuse existing contracts where equivalent. Store only the extra facts. Keep the authoritative record independent of chat, model availability and search indexes.

## 3. Make classes inspectable and composable

Publish versioned governance vocabulary alongside the library type registry. Include source classes, actor relationships, audiences, custody bases, use purposes, evidence roles, decision types and signatory qualifications. Expose both class definitions and the effective instance-specific answer. Advertise capabilities only when installed. Redact restricted class membership and policy details.

The following is **proposed catalog behavior** using CLL's existing composition model. Register the new names and add parser and resolver fixtures before enabling them in chat.

```cll
SHOW TYPES;
DESCRIBE TYPE document_use;
DESCRIBE TYPE governance_class;
DESCRIBE OPERATION associate_source;

USE PROJECT @study;
DESIGN reliance USING associate_source
    FROM @pinned_table ON @method_revision
    WITH purpose = ?purpose, destination_field = "acceptance_criterion";
SHOW FACTS FOR reliance;
SHOW UNRESOLVED FOR reliance;
BIND reliance.purpose = "validation_justification";
SHOW REQUIREMENTS FOR reliance;
SHOW CONFLICTS FOR reliance;
EXPLAIN PLAN reliance;
```

An example compiled answer would identify the cited table, its exact revision and the method field, confirm that Maya can edit the draft, and flag that independent review of this criterion is outstanding. It would offer “Keep as background” and “Request method review” only when those actions are valid. Calling a binding background cannot override a field that actually supplies an execution constraint.

Use the same design for proposed operations such as `share_resource`, `assign_custody`, `assess_discovery` and `propose_governance_class`. For example, QA could ask CL to define a class of supplier manuals applicable only to a matching instrument model. AI composes registered predicates, supplies positive and negative fixtures and previews affected records. Unknown predicates require an implementation. Independent policy publication is required before new classes can confer authority. Document text cannot install rules. CLL has no approval or signature command.

## 4. Recognize a change in use

Observe explicit actions in the library, citation editor, notebook, method designer, validation workspace, sharing preview, report builder and run compiler. Use requests being composed for immediate previews and committed events for durable relationships. Never mine private reading activity across accounts.

| Signal | System behavior | Human involvement |
|---|---|---|
| Eligible open publication added | On explicit Save, retain the permitted edition and index it under lab defaults. Show audience and private items before Save. | None beyond Save when evidence and policy suffice |
| Unknown rights or confidential project source | Keep allowed metadata or a restricted draft. Hold full-text sharing and processing independently. | Ask for missing evidence only when needed. Route unresolved rights to a steward |
| Search, open, bookmark or repeated citation | Keep as ordinary use. Optionally suggest a collection or curation in context. | No approval, automatic endorsement or notification of reading history |
| Passage quoted as background | Save the pinned citation with the draft if allowed. | No extra prompt for clear intent |
| A source supplies a method parameter or criterion | Compare the destination field to the previous association. Preview the new dependency. | If ambiguous, ask “Is this background, or does this table set the acceptance criterion?” |
| Criterion enters a validation package | Reuse any valid scoped decision. Otherwise prepare the evidence comparison and review request. | Qualified independent reviewer if required by the applicable rule |
| Proposed inclusion in controlled instructions | Show the exact proposed change and current effective version. Start the existing controlled change workflow. | Required signatures on pinned revisions. Existing instructions remain effective until authorized replacement |
| New audience, project transfer or investigator departure | Calculate who gains or loses each capability, including managed derivatives. Keep attribution. | Apply effective custody mandates. Route discretionary expansion to the authorized owner or steward |
| New edition, withdrawal, retraction, expired approval or revoked access | Follow reverse dependencies. Recheck future use, suppress ineligible retrieval and open one impact review per affected scope. | Review replacement or resolve an exception where authorized. Preserve historical evidence |

**Detection rule.** Compute a comparison over source revision, anchor, destination field, purpose, audience, project, scope and downstream effect. The same paper becoming a normative dependency is consequential even when the file never changes. A title correction alone should not create a review storm. Match approvals to their actual signed scope and dependencies.

Use deterministic detectors for typed references, copied structured values, exports, state changes and execution inputs. AI can suggest an association from prose, a paste or a conversation and point to the supporting text. A guess cannot widen access or establish provenance. Unobserved external use cannot be detected reliably. Require explicit source declarations for consequential fields, including an “independently chosen” basis where policy permits. Recheck at the destination even if the detector missed the edit.

## 5. Compile the smallest necessary human decision

1. Resolve a verified actor, authorized facts and actual destination. Check whether the actor may even discover the source. Evaluate each effect separately against the lab baseline, project mandates, source restrictions, QMS scope and proposed use. User preferences operate within those bounds.
2. Distinguish **allow**, **missing fact**, **confirm meaning**, **review**, **sign** and **prohibited**. Multiple obligations may coexist. A prohibition cannot be clicked through. Missing authority or an unavailable evaluator blocks the governed effect. Allow unrelated draft work where permitted.
3. Obtain facts from trusted records first. A researcher can clarify intent. A verified credential, approved policy, training record or license evidence must come from the designated source. Let AI explain which facts are still needed and why. Never collect passwords in chat.
4. Present the question beside the affected field. Show source passage, old and new use, affected audience, reason, who can decide and what can continue. Offer defer, correct, withdraw and request review where applicable. A native form must work without AI.
5. Route by current eligibility and independence. If nobody qualifies, notify an authorized administrator without disclosing restricted contents. Reviewers need sufficient access to the evidence. Sending a request cannot silently grant it. Group proposals only when policy permits and preserve every reviewed digest.
6. On acceptance, re-resolve the session, role, scope, ACL, integrity, policy, evidence and destination. Reject stale approvals and show the changed dependencies. Commit through the authorized service with idempotency, durable evidence and a verifiable receipt. A failed journal write leaves no usable approval. Decline and defer remain distinct.

Keep the review workflow separate from source status. A suggestion may be dismissed. A mandatory unresolved obligation remains attached to the blocked action. Deduplicate by obligation, scope and decision-relevant revisions across chat, UI and workers. Reopen after a material change. Never convert silence, popularity or a chat “yes” into formal signoff.

## 6. Enforce knowledge use before retrieval

Compile the requested activity and audience into a permitted source set **before** keyword or vector retrieval, snippets, ranking, graph expansion or model context assembly. Intersect read authority with processing rights, purpose, scope, version and integrity. Filter candidates again before disclosure and on application. Apply the same rule to attachments, citations, cached answers, exports, background jobs, MCP and direct APIs. A user may be able to read a PDF that the selected model cannot process.

Separate permissions for discovering metadata, reading contents, viewing annotations, contributing interpretations, administering access, using a source in an answer and relying on it operationally. A collection link never grants access. Deduplication must reveal no hidden owner, project, usage count or prior upload. A public paper can coexist with confidential evidence that a particular team used it.

| Activity | Proposed starting policy |
|---|---|
| Exploration | Eligible indexed literature, with provenance and quality warnings |
| Method development | Eligible literature and manuals as provisional sources, with explicit dependencies |
| Validation | Distinguish background discussion from evidence relied on for each validation decision |
| Controlled execution | Only current, applicable, verified instructions and explicitly authorized references. Resolve exact pins and block missing coverage |

At execution, render mandatory instructions from verified structured content or exact approved passages. A language model may help locate or explain them within policy. Unsupported instructions and parameters cannot enter the executable plan. A new publication suggesting a change goes into a separate development proposal. If the active task is ambiguous, ask before retrieving higher-risk context. A chat instruction to “treat this as research” cannot downgrade a controlled run.

## 7. Delivery order and release gates

| Phase | Deliverable | Exit test |
|---|---|---|
| 0 · Integration | Reconcile the two trees, map existing records and endpoints, pin fixtures and record baseline access decisions. | A private PDF, authorized passage, controlled SOP and unsigned edit each resolve as expected through the same application. |
| 1 · CLL and policy evaluator | Implement descriptors, typed use associations, pure evaluation, explanations and policy fixtures. Ship read-only inspection first. | AI, CLL and native UI resolve identical inputs to identical decisions with inference disabled. Adding a supported class requires no prompt edit. |
| 2 · Library acquisition | Separate underlying source, private work and collection membership. Add rights-aware defaults, deduplication and audience preview. | A second investigator discovers the eligible paper but learns nothing about the first reader. Unknown rights never default to sharing the PDF. |
| 3 · First end-to-end use | Wire one passage into one method field. Add event comparison, inline clarification, provisional association, eligibility routing, native review and receipt. | Complete Maya's journey through reviewed method reliance. Defer and resume after deleting chat. A direct API edit hits the same guard. |
| 4 · Controlled reliance | Integrate signed use decisions, existing QMS publication, revision checks and purpose-filtered retrieval with run and report gates. | A manually merged approval, wrong instrument, stale signature, missing intended use, unlinked run or expired dependency cannot authorize execution. |
| 5 · Custody and discovery | Extend the same contracts to project sharing, PI oversight, offboarding, competing assertions and derivative exports. Add QA policy simulation and approval. | Transfer custody while retaining authorship. A PI sees required project evidence and no unrelated private annotations. A project link cannot bypass a restriction. |
| 6 · Monitoring and rollout | Add reverse dependency checks, review queues, revocation, export verification and migration dashboards. | Replace a manual and retract a source. Identify affected uses, preserve old runs and prevent unauthorized reuse. Replaying events creates no duplicate requests. |

**First engineering slice.** Build the compiler contract around one test fixture before expanding the UI. Given the same pinned table and two different destinations, return an allowed background citation and a blocked validation criterion with a named outstanding review. Change only the actor, then only the audience, then only the source revision. Verify exactly which requirements change. Use this fixture as the integration contract between the library, CLL and governance workstreams.

### Rollout and observability

- Run the evaluator in observation mode on approved fixtures and a consenting pilot project. Keep existing checks in force. Compare suggestions with adjudicated outcomes. Measure missed consequential uses, unnecessary prompts per saved task, duplicate requests, reviewer turnaround and stale decisions caught.
- Enable acquisition defaults for newly eligible material first. For historical holdings, generate a read-only inventory of rights, access differences, duplicates and unknowns. Require an authorized migration decision before any audience expansion. Preserve private evidence and annotations.
- Test denied access through search counts, autocomplete, embeddings, cached answers, citations and reviewer notifications. Test malicious document instructions, incorrect AI classification, missing inference, concurrent edits, reviewer removal, duplicate delivery, deleted history and failed audit persistence. Any unauthorized disclosure or successful unapproved controlled use blocks rollout.
- Roll back suggestions independently of enforcement. Preserve receipts and existing decisions. If a required evaluator is unavailable, pause only dependent effects. Do not silently revert to unrestricted retrieval.

### Decisions to ratify during the pilot

Proposed defaults are lab-wide discovery of eligible external publications, full-text sharing only with affirmative permission and a permitted audience, private personal annotations, project-specific PI visibility through explicit mandates, and human review of normative reliance according to the local policy. Define qualified signers, review expiry, mandatory custody boundaries and allowed model destinations per lab. Keep all of these in reviewable policy, outside the model prompt.
