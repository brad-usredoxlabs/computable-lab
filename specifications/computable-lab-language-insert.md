# CLL provisional records and record changes

The [CLL specification](computable-lab-language.md) supports single-record INSERT and revision-checked UPDATE proposals. Run `SHOW WRITABLE;` to list installed contracts and `DESCRIBE KIND experiment;` to inspect one. Compilation leaves the store unchanged. An authenticated user reviews the exact staged change before committing it. RETIRE requires a separate lifecycle rule.

## Registering a writable type

Publish the schema in [the language catalogue](../schema/language/catalog.yaml) and add its public write contract under `adapters.cll-record-change.records` in [the draft adapters](../config/drafting/adapters.yaml). Read access alone grants no write capability. Types using a native creation owner, currently material and equipment, retain their duplicate and lifecycle checks behind the same proposal interface.

- Declare a record ID prefix, editable string fields and any required inputs beyond the schema. Use `json` for structured fields supplied as JSON inside a quoted CLL string. Native schema validation runs during staging.
- Declare `parents` from outermost to innermost. The actor needs read and write access to each parent. A run can inherit its project from its experiment. Conflicting links fail review. Use `references` for readable records whose ID becomes a typed reference. Links are fixed at creation.
- Use `defaults` for server-owned initial values and `slug` for a generated short slug. Restrict editing with `editableStates` or `editableStatuses`. Set `physical` for creation that requires physical attestation.
- Exercise creation and a revision-checked edit in `server/src/cll/registeredWrites.test.ts`. The same contract feeds discovery, authoring and review across clients.

## Decision

**The AI can create and revise provisional records in an authorized design. Every permanent scientific record change requires explicit approval by an authorized biologist.** The host enforces this even when the model acts in a biologist's session. Existing stricter requirements for signatures, independent review or release still apply.

A request to design an experiment produces a `DESIGN`. The compiler looks for authorized references, keeps hypothetical requirements symbolic when possible, and proposes provisional records only for dependencies that need an identity, relationships or reuse. A conversational mention carries no creation authority. An explicit registration request can produce an ordinary `INSERT` proposal for review.

## First demonstration

Start with a material concept. The [material schema](../schema/lab/material.schema.yaml) requires name and domain and distinguishes vocabulary status from lifecycle state. The [native creation registry](../config/agent/native-creation.yaml) distinguishes a concept from a physical instance. This makes it possible to demonstrate exploratory work without asserting that any stock exists.

```sql
INSERT PROVISIONAL INTO material (name, domain)
VALUES ("Adipocyte-conditioned medium", "media")
AS medium
RETURNING id, name;
```

The language expresses the proposed change. The interactive host supplies the design scope, authorization and retention policy. Loading this file, checking it or explaining it creates nothing. When the host admits the change, it returns a provisional identity and revision. The name is a working label. The defining protocol, actual production history and composition can remain separate open questions.

**Acceptance scenario** — Open two independent designs. Allow exploratory creation in the first. Create the concept once, reuse it from two objectives and revise its description of origin. It survives reload, remains absent from the second design, inventory and operational searches, and cannot satisfy an execution prerequisite. A biologist can discard it, link it to an existing concept or approve a new permanent concept after reviewing the exact changes. No path creates a physical lot or confirms a measurement.

## Authority and visibility

| Operation | AI in an authorized design | Permanent effect |
| --- | --- | --- |
| `SELECT`, `SHOW`, `EXPLAIN` | Inspect authorized information | None |
| `DESIGN` | Describe an objective and dependencies | None |
| `INSERT PROVISIONAL` | Create an allowed design-local record within limits | None |
| `UPDATE` | Edit an eligible provisional record or propose a permanent change | Biologist approval of the exact revision and diff |
| `INSERT` | Prepare a new record for review | Biologist approval of the complete write set |
| `RETIRE` | Propose withdrawal or discard an eligible working record under policy | Biologist approval and applicable lifecycle transition |
| `RECORD` | Draft an observation or performed event | Authorized human attestation and required approval |

Durable working data can survive a restart while remaining provisional. Creation of internal audit entries, decision receipts and draft metadata is part of the host's existing accountability mechanisms. These entries cannot become scientific assertions by themselves.

## Implementation sequence

### 1. Declare scope, evidence and authority

Extend the [consent policy](../config/agent/operation-consent.yaml), [authorization service](../server/src/security/AuthorizationService.ts) and language catalog. Declare per-kind eligibility, field restrictions, scope, quotas, retention, permitted consumers and promotion adapter. Start with nonphysical material concepts. An installation may disable automatic provisional creation. Until a scope is authorized, keep hypothetical dependencies in the plan.

Store versioned metadata on the common record envelope or a revision-bound sidecar in the same store. Reuse domain schemas, identities, relationships, validators and indexes. Keep provisional scope separate from domain status, vocabulary lifecycle and scientific evidence. Attribute each claim to its source. Newly inferred claims receive the lowest unverified standing. Preserve recorded citations, model and source revisions, design, initiating user, generating agent, policy revision, creation time and expiry. A citation, repeated generation or elapsed time never raises authority. An unanswered required field stays a draft slot until the domain schema can be satisfied.

Deny automatic creation of physical inventory, receipts, observations, grants, approvals, signatures, release records and execution commands. Protect scope, evidence rank, expiry and authority from model-supplied values. Existing ordinary records retain their current semantics. Unknown or malformed provisional metadata must fail closed.

**Exit test** — Exercise a permission matrix across authorized and unrelated users, designs, installations and record kinds. A forged payload or privileged initiating user cannot grant the agent permanent write access.

**Phase 1 implementation** — `AuthorizationService.assessProvisional` checks a host-supplied grant against the installation, project, design, initiating user and generating agent. The shipped policy is disabled. Its configurable example limits are 25 material concepts per design and 168 hours of retention. Only `name` and `domain` are accepted. An eligible result contains an in-memory envelope with [versioned provenance](../schema/workflow/provisional-record.schema.yaml). Ordinary access, serialization and writes reject marked envelopes. [Permission tests](../server/src/security/ProvisionalRecords.test.ts) cover this boundary.

### 2. Enforce isolation before enabling writes

Require the host to pass authenticated scope and purpose into read, resolve and write services. Enforce visibility before ranking, joining, aggregating or caching. Cover direct ID lookup, graph traversal, search, autocomplete, exports, AI retrieval, duplicate detection, background indexing, reporting and instrument adapters. Include scope and revision in cache keys. Explicit design views may combine permanent and provisional data with visible provenance. Ordinary queries exclude provisional records. A private name or count must not leak to another design.

Permanent scientific dependencies cannot point to unresolved provisional records. Derived results inherit provisional restrictions transitively. Audit links may retain a protected source revision. A lab-owned deployment with no isolated read path stays in proposal-only mode.

**Exit test** — Seed disposable records and test access by key, alias, join, cache and indirect dependency. Confirm that removing access invalidates outstanding previews and that an execution request cannot consume provisional data.

**Phase 2 implementation** — The server host opens [withDesignRecords](../server/src/security/DesignRecordView.ts) for one authenticated design or simulation read. Supply a live grant and permission revision, the ordinary record IDs, trusted working envelopes with revisions, and every computed dependency that is absent from the payload. The ordinary source ACL runs before and after the read. The view filters keys, aliases, searches and CLL material rows before joining. A preview revision includes only visible sources and the current authority. A changed grant, policy, source revision or expiry invalidates reuse. Results carry their restricted ancestry.

Ordinary readers, serializers and shared index projections reject restricted envelopes. The host must check all proposed scientific dependencies through `canUsePermanently` before any future handoff. An affirmative result only establishes dependency eligibility. It grants no write or execution right. The [isolation tests](../server/src/security/ProvisionalRecords.test.ts) use disposable in-memory candidates. No persistent provisional writer or public design endpoint is enabled in this phase.

### 3. Add INSERT syntax, binding and pure planning

Implement the creation contract, grammar and read-only planning detailed below for both `INSERT` and `INSERT PROVISIONAL`. Make the scope and proposed effects visible before changing anything. Keep text import, batch query, inspection, historical replay and model generation free of writes.

**Exit test** — Source and form versions of the material example yield equivalent plans with inference disabled. Attempted metadata injection fails. No record ID is allocated by inspection.

**Phase 3 implementation** — The [catalog](../schema/language/catalog.yaml) publishes permanent proposals for material and equipment and provisional proposals for material. The [resolver](../server/src/cll/resolve.ts) shares typed slots and revision checks with DESIGN. The CLI, console and **Insert form** on `/cll/author` produce logical proposals. The current contracts accept quoted text and named unknowns. Reference columns, numeric columns and explicit defaults are outside these two contracts. The equipment path reports the required physical attestation. Authorization, duplicate search, linked writes and native review remain pending host checks. No identifier is allocated. Model authoring still accepts only DESIGN.

### 4. Implement the provisional write path

Add a narrow host operation for an admitted provisional plan. Validate scope, allowed kind, fields, purpose, quota and referenced revisions at write time. Use the existing record transaction and provenance mechanisms. Deduplicate retries using a stable request key and payload digest scoped to the design. Return the original receipt on replay and reject key reuse with changed contents. Treat semantic similarity as a candidate for review. Never merge records by label alone. Support safe discard and expiry checks before enabling the first automatic write.

**Exit test** — Concurrent retries create one provisional record, reload preserves it, the same label can represent two distinct origins, and all writes stay inside the authorized scope.

**Phase 4 implementation** — [ProvisionalMaterialService](../server/src/cll/ProvisionalMaterialService.ts) is a trusted server operation. The shipped installation policy remains disabled. The host supplies the authenticated read actor, current design grant, permission revision, model and field sources, clock and a live check for design dependencies. Only a design session can write. The service does not register an HTTP route, CLI command or model tool.

- `create` takes only a stable request key, CLL source and its checked offline revision. The service recomputes the plan and accepts exactly one complete provisional material objective. It verifies referenced record revisions and read access. A valid command cannot grant itself authority.
- The transaction stores versioned material envelopes in `.computable/provisional/<scope digest>.json` under the same Git repository as ordinary records. The digest covers installation, project and design. Current user and agent restrictions apply within that design. The design file shares a commit with the operation result and transaction receipt. Ordinary record indexes receive no working rows. Nontransactional stores refuse the operation.
- Retry with the same actor, design, key, source revision and claim provenance. Matching retries recover the original receipt. Reusing the key for changed content fails. A matching normalized label yields candidate IDs for review. Distinct requests retain separate identities.
- `read` loads the working set through the Phase 2 design view. Expired entries are hidden and excluded from the quota. `discard` requires the exact record ID and revision, a fresh request key and no active design dependency. It removes the current entry while retaining Git history. A historical receipt does not establish current visibility or recreate a discarded record.

[Embedded Git tests](../server/src/cll/ProvisionalMaterialService.test.ts) exercise concurrent writers, receipt recovery after reopening the store, grant revocation at publication, cross-design isolation, quota, expiry, protected dependencies and discard.

### 5. Connect DESIGN dependencies and Qwen

The compiler classifies each dependency as an existing binding, symbolic requirement, eligible provisional record, scientist decision or unsupported operation. Preserve a typed link from each proposed record to the objective and field that required it. Suppress duplicates on retries and reuse a compatible scoped identity. Track revisions and invalidate affected downstream plans after edits. Integrate the CLI, native editor and chat through this service. Qwen receives no direct storage or approval tool.

Add `SHOW PROVISIONAL FOR name`, `SHOW DEPENDENCIES FOR name` and `SHOW CHANGES FOR name`. Show which facts were inferred, why each record exists, when it expires and which dependencies block permanent use. Separate planning, simulation and execution readiness.

**Exit test** — Replay the empty-project screening request, a speculative conversation and an explicit registration request. The first yields a design with justified dependencies, the second creates nothing, and the third requires review. Repeating the design does not grow the record count.

**Phase 5 implementation** — The [resolver](../server/src/cll/resolve.ts) produces the same dependency review for CLL source, the native authoring form and single-DESIGN model proposals. The [relationship rules](../schema/language/resolution.yaml) keep a library label symbolic. A medium relationship or per-well cell count can justify a working material concept. Its proposed domain is an inference. Neither relationship identifies a physical stock.

```sh
./scripts/cll show dependencies examples/cll/screening.cll
./scripts/cll show provisional examples/cll/screening.cll
./scripts/cll show changes examples/cll/screening.cll
```

In the console, load the example and use `SHOW DEPENDENCIES FOR screening;`, `SHOW PROVISIONAL FOR screening;` or `SHOW CHANGES FOR screening;`. Changes cover the declaration and its BIND revisions within the document. The report identifies affected obligations, open decisions and permanent-use blockers. Simulation readiness means that a logical action can be sent to the preview compiler. Execution remains unavailable.

In chat, `/cll design` followed by a request asks the configured model for one DESIGN. `/cll source` followed by CLL inspects authored source, including explicit INSERT proposals for review. Ordinary discussion stays outside this adapter. These commands and the editor use offline planning. Their candidates have no assigned identity or expiry.

A trusted design host can call `bindDependency` with its live design source, document revision, objective and field. The host must supply the project scope separately and omit USE PROJECT from this scoped document. The service derives the fields again and uses the authenticated transaction path. Reuse requires matching scope, evidence, model, policy, name and domain. The returned link pins the record revision, design revision, field, provenance and expiry. Hosts check `dependencyCurrent` before downstream use. A document edit invalidates the previous link, and rebinding can reuse the unchanged record. The shipped policy remains disabled. Neither chat nor the offline editor invokes this writer.

### 6. Approve promotion and permanent INSERT

Use the native review path below. Show the full dependency graph and let the biologist choose reuse, revise, approve creation or discard. Permit one explicit approval for a clearly enumerated set of changes. Never promote a dependency by implication. Require every mandatory dependency to be resolved to an authorized permanent identity or included in the same approved transaction. Reject cycles that the adapter cannot commit safely.

Prefer stable identities where the lifecycle supports promotion in place. Otherwise allocate permanent identities through the native adapter and retain a revision-bound mapping. Rebind only approved references and preserve historical drafts. Approval of a material concept confers no approval on an experiment, formulation, lot or execution. A newly permanent concept can still require vocabulary curation.

**Exit test** — An authorized biologist reviews the complete diff and approves exactly one concept. Editing a dependency after review invalidates approval. Failure midway leaves no partial promotion. Retrying yields the original receipt. Repeat with the equipment example below.

**Phase 6 implementation** — [InsertReviewService](../server/src/agent-runtime/InsertReviewService.ts) sends a single complete permanent INSERT to the registered local creation owner. Equipment also requires an explicit physical-existence attestation. The [native review](../server/src/drafts/FormDraftService.ts) stages the actual record and validates its schema, lint and active policy. The service checks the resulting payload against every authored field, server identity and creator. It refuses unplanned writes or updates. The two current contracts have scalar inputs only. Multi-row changes, uncommitted references and cycles cannot enter this path.

1. In the offline console, use `.review reader.cll` after resolving the INSERT. This creates a new private file and prints the handoff instructions. No source is sent to a remote service.
2. Open `/cll/author`, choose **Authenticated review**, and load the file or use the insert form with provisional mode unchecked. Select **Inspect plan**. The plan uses the offline catalog. Fixture and offline profiles have no acceptance controls.
3. Select **Prepare review** to persist a native draft. Inspect the installation, actor, exact record, ownership, dependency graph, return projection and readable duplicate candidates. Choose an exact authorized match for reuse, discard and revise, or approve the enumerated creation. A decision never authorizes a run or a physical lot.
4. The server checks the actor, installation, request key, draft revision and review hash. Inside the native acceptance transaction it checks the current contract, policy, active user, dependencies and duplicate candidates again. A failed owner assignment rolls the CLL transaction back. Retry the same decision to recover the native receipt. RETURNING requires current read access to the unchanged record. A restricted result can still report a committed transaction.

**Promotion** — The trusted design host supplies a callback to `InsertReviewService` that calls `ProvisionalMaterialService.promotionOrigin` with the host-held field link and current design. `preparePromotion` generates a single material proposal. Only that relationship appears in the mapping. The native draft preserves its source, origin claims and revisions alongside the approved identity. Reuse stores the chosen identity and revision on the rejected creation draft. Historical designs stay intact. The scoped writer remains disabled by default. The browser routes accept direct INSERT reviews only and cannot supply working identities, grants or approval metadata in source.

[Acceptance tests](../server/src/cll/insertReview.test.ts) cover concurrent attempts, rollback, replay, identity changes, generic approval refusal, equipment attestation and HTTP recovery. [Scoped promotion tests](../server/src/cll/ProvisionalMaterialService.test.ts) exercise stale designs and revision-bound mappings in disposable Git repositories.

### 7. Add UPDATE, history, retirement and expiry

Deliver `SHOW HISTORY OF @record` and single-target `UPDATE` with an expected revision and field-level diff. An agent may change only its permitted working fields. Protect human-confirmed facts and prior answers. An experimental variation of a permanent object becomes a scoped proposal. Permanent updates and retirement follow the same explicit approval boundary as creation.

Make expiry a lab policy. Start with automatic exclusion of expired provisional records, then archive abandoned revisions under the applicable retention policy. Enforce expiry on access even when cleanup is delayed. Warn about dependencies, support authorized renewal and preserve pinned evidence and legal holds. Never cascade expiration into permanent records. Recheck expiry on promotion. Log cleanup decisions. Do not choose a universal lifetime before deployment policy is defined.

**Exit test** — Use a controlled clock to test expiration, open designs, holds, renewal, lost access, stale edits and simultaneous promotion and cleanup. Historical evidence remains reproducible under authorization.

**Phase 7 implementation** — In the authenticated source editor at `/cll/author`, enter the history statement and select **Show record history**. Use the returned revision as the expected revision for one change. Submit each statement separately. Refresh history after approval.

```sql
SHOW HISTORY OF @"EQP-X";
UPDATE equipment @"EQP-X" EXPECT REVISION "current-token" SET name = "Reader B";
RETIRE equipment @"EQP-X" EXPECT REVISION "new-token";
```

The CLI can inspect fixture history and stage proposals. For live changes use **Inspect plan**, **Prepare review** and the explicit approval control. The review displays the field diff. Another edit invalidates pending approval. History requires read access and covers the current payload and retained revision snapshots. The [adapter configuration](../config/drafting/adapters.yaml) selects the lifecycle and retirement destination. Equipment moves to archived and material to deprecated only where the lifecycle permits that transition. Retirement preserves the record.

The trusted design host can submit `UPDATE PROVISIONAL material @"MAT-X" EXPECT REVISION "current-token" SET name = "Trial medium";` to [ProvisionalMaterialService](../server/src/cll/ProvisionalMaterialService.ts). A permanent source produces a scoped variation pinned to its original revision. Editing an existing scoped concept requires field provenance and host protection of prior answers. Scientist-confirmed fields stay protected. `RETIRE PROVISIONAL` uses guarded discard.

Expiry applies on access. The installation supplies retention hours, renewal permission, dependency and hold information, and the delay before archival. The host invokes cleanup on its own schedule. Without retention information, automatic archival and renewal are unavailable. Renewal requires a still-active revision. Cleanup preserves records in use, open designs, pinned evidence and holds. Scoped history retains previous revisions and transaction IDs under authorization. No background job or default lifetime is enabled by this phase.

### 8. Qualify and expand

Run the qualification and parity checks below before enabling each type and installation. Publish counts of created, reused, expired, blocked and promoted records, duplicate retries, cross-design leaks and unauthorized permanent writes. The last two must be zero. Disable automatic writes with one policy switch while retaining read and review access. Enable physical records only through their reviewed native workflows.

Then add `RECORD` for evidence-backed events, sample registration and receipt, and finally multi-row proposals and `INSERT … SELECT`. Keep generic destructive and merge operations deferred.

**Phase 8 implementation** — Run `./scripts/cll qualify` for read-only replay and planning. Run `./scripts/cll qualify --disposable --format json` from a clean installation checkout to add native review, approval, recovery and readback checks in temporary stores. The controlled model returns fixed CLL, so no inference service or installation data is needed. The command never activates an installation.

Read `results[0].inserts` separately from historical replay. Its rows publish the installed fields, exclusions, contract and adapter digests. Untested stages and counts remain null. The disposable counts cover two permanent registration scenarios and one scoped promotion scenario. Created counts direct registrations, promoted counts the separate promotion, expired counts archived working revisions, and blocked counts revoked approvals and expired promotion. Duplicate retries count recoveries of the original receipt. A missing observation, a leak across designs or an unauthorized permanent write fails qualification. These are test measurements. They do not describe activity in a deployed lab.

In [operation consent](../config/agent/operation-consent.yaml), set `provisionalRecords.writesPaused` to true to suspend automatic scoped changes. Existing authorized reads and review remain available. Leave `enabled` false on installations without approval for provisional records. Before enabling a type, check its row and the installation's active policies and review any remaining qualification failures.

The authoring page accepts a single AI proposal. In chat, `/cll insert` requests an INSERT and `/cll design` remains design-only. The model cannot approve either proposal.

**Experimental fixture profile** — Pass one statement at a time to `./scripts/cll propose --fixture -` on standard input or replace the dash with a source file. These examples use synthetic records.

```sql
INSERT INTO sample(requestRef, system, barcode)
VALUES (@"REQ-DEMO", "demo", "NEW-1");

RECORD sample_receipt(sampleRef, evidenceRef)
VALUES (@"SMP-DEMO", @"SCAN-DEMO");

INSERT INTO equipment(name) VALUES ("Reader A"), ("Reader B");

INSERT INTO equipment(name) SELECT s.id FROM samples(@study) AS s;
```

Registration resolves a request and proposes a host identity in the registered state. Receipt uses an existing sample and a separate scan with matching identifier, actor and time. The intake test advances the fixture to received and verifies `RECORD sample_location` against a separate placement observation. Each CLI invocation starts with the original snapshot. The experimental profile permits at most 100 rows, rejects a bad batch as a unit and retains SELECT evidence. It has no acceptance path. Live intake needs a registered native custody workflow. Batch acceptance needs transactional recovery and review of every row.

## Permanent record reference implementation

A scientist registers one instrument from the console or native editor with inference disabled. Before saving, they can inspect the proposed record, identify missing facts and see any related writes. After saving, they can use the returned identity to find the record. Retrying a lost response returns the same creation receipt.

```sql
DESCRIBE TYPE equipment;

INSERT INTO equipment (name, manufacturer, model, serialNumber)
VALUES ("Reader 1", "BioTek", "Synergy H1", ?serial)
AS reader
RETURNING id, name;

SHOW UNRESOLVED FOR reader;
BIND reader.serial = "DEMO-001";
EXPLAIN PLAN reader;
```

The deliberately open serial number represents a decision the author asked to resolve. Omitting an optional column leaves it absent. An explicitly supplied unknown must be resolved before saving. CLL strings use double quotes. The optional `AS` names a proposal within the document. It never creates an inventory alias. Require a name to target a declaration in a multi-objective document. Use the statement index to inspect a single unnamed insert.

The proposed result of planning shows the destination, operation, supplied fields, proposed defaults and their sources, server-assigned fields, reference checks, possible duplicates, outstanding decisions and projected return fields. Display the target installation, actor and applicable scope before requesting a review. A missing physical-equipment attestation remains an explicit host decision.

## Meaning and boundaries

- `INSERT` proposes one new record. A schema describes a valid shape. An installed creation contract determines whether and how that type may be created. Existing records cannot be overwritten or implicitly merged.
- `DESIGN` expresses a desired outcome. An evidence-backed `RECORD` proposal refers to something observed or performed. Registering a sample alone cannot establish receipt, custody, placement or processing.
- Source files, CLI queries, pasted statements, model responses, imports, inspection and replay cannot approve a write. Keep the current read-only query contract and reject mixed batches before evaluating any statement.
- `RETURNING` projects named readable fields from the committed record under current authorization. Show pending server-generated values during review. Always distinguish a confirmed write with a restricted result from an unsuccessful write.
- Start with one tuple of typed expressions. Reject duplicate columns, mismatched arity, undeclared fields, ambiguous references, unsupported expressions, ambiguous units, invalid types and attempts to supply protected metadata. Never silently discard a field. Preserve source spans, exact decimals and the difference between missing, unknown and explicit values. Defer explicit null until the language defines it.
- The first implementation excludes bulk writes, subqueries, conflict shortcuts, cross-statement references to uncommitted identities and unattended permanent acceptance.

## Shared implementation details

### Declare the creation contract

Extend the [language catalog](../schema/language/catalog.yaml) and its meta-schema with a versioned creation capability. Reference existing schema, lint, authoring policy and registered creation adapter IDs. Declare allowed inputs, required and generated fields, explicit defaults, scope, reference types, duplicate checks, review requirements and readable return projections. Validate declarations against installed schemas and adapter contracts on load. Report drift as unavailable. Expose installed support separately from the actor's current access in `DESCRIBE TYPE`.

For the permanent equipment demonstration, use [equipment](../schema/lab/equipment.schema.yaml), [native creation](../config/agent/native-creation.yaml) and the [local-record-creation adapter](../config/drafting/adapters.yaml). Trace the actual journey through identity allocation, physical attestation and linked records before promising any write. Keep identifiers, ownership, timestamps, grants and provenance host-controlled.

**Exit test** — Add a second synthetic type by declaration without changing grammar or the permanent prompt. A catalog type with no admitted creation path remains readable only.

### Parse and resolve one row

Add an insert node to the [AST](../server/src/cll/ast.ts) and extend the [parser and formatter](../server/src/cll/index.ts). Check new contextual keywords against existing identifiers. Share slot binding, reference checks and revision semantics with [resolution](../server/src/cll/resolve.ts). Keep insert obligations distinct from event-preview obligations. Extend the CLI, console and report format to identify the operation and target. Keep existing documents readable and reject unsupported AST versions explicitly.

**Exit test** — Parse, format, export, reopen and bind the example. Compare canonical meaning across clients. Verify syntax diagnostics point to the correct UTF-8 ranges. Check zero writes and zero model calls.

### Explain without persistence

Extract or reuse a pure planning step from the existing creation logic. [FormDraftService.compile](../server/src/drafts/FormDraftService.ts) can persist a draft. Calling it directly from `EXPLAIN` would break the read-only contract. Plan against scoped read interfaces, with synthetic keys for fixtures only. Report every input as mapped or blocked. Show all intended side effects, unresolved defaults and policy gates. Redact inaccessible duplicate candidates. Pin source, semantic and context digests, referenced revisions, contract and adapter revisions.

**Exit test** — With store writes, identity allocation and model calls configured to throw, obtain a valid offline plan and an honest blocked plan. Reopening a saved file produces no stored draft, receipt or inventory change.

### Connect explicit review and acceptance

Use a configured authenticated host. The current offline and fixture profiles must stay incapable of production writes. Add an explicit **Prepare review** action that may store a draft. Route it through the existing [equipment journey](../server/src/agent-runtime/EquipmentCreationTaskService.ts) and [native creation service](../server/src/agent-runtime/LocalCreationTaskService.ts). Compare the compiled payload and all linked writes against the explained plan. Display any changes before acceptance. Reuse native decision controls, review hashes, transaction recovery and provenance. Check parity with the [record creation gates](../server/src/api/handlers/RecordHandlers.ts). Do not call the underlying store from CLL.

Bind acceptance to the actor, scope, draft ID, revision, review hash and stable request key. Recheck policy, dependency revisions and uniqueness at commit. Changed inputs require fresh review. Distinguish a retry of the same accepted draft from a deliberate second insertion of identical data. Recover uncertain outcomes by request key before retrying. Never report creation without a matching receipt. Preserve the original source and link it to the reviewed draft and committed revision.

**Exit test** — Demonstrate accept, reject, stale review, access revocation, concurrent duplicate attempts, failed linked writes and recovery after a lost response. Confirm one committed identity and no orphaned writes. A second acceptance of the same review recovers the existing receipt.

### Deliver equivalent authoring paths

Add an insert form on [the authoring page](../app/src/cll/CllAuthor.tsx) driven by the published capability. Support the same source and binding flow in the console. Add proposal-only model generation after direct authoring works. Keep approval outside the generated document. Use `SHOW` and `EXPLAIN` for introspection. A console review control may open the authenticated native review. Leave unattended batch acceptance out of scope.

**Exit test** — Equivalent source, form and controlled model proposals produce the same normalized plan and authorization results. A model cannot assert consent or bypass the duplicate check. Repeat direct authoring with inference disabled.

### Qualify and expand

Extend the [qualification suite](../server/scripts/cll-qualify.mjs) with separate columns for insert syntax, semantic support, pure planning, review and committed creation. Use disposable stores for explicit acceptance tests and keep historical replay read-only. Report new failures separately from the existing historical discrepancies. Publish the revision, supported fields and exclusions for each type.

Next cover [sample registration](../schema/services/sample.schema.yaml). Resolve the required request reference, assign the host-managed record identity and apply the permitted initial lifecycle status. Handle [sample receipt](../schema/services/sample-receipt.schema.yaml) as a distinct operation with evidence. Qualify an end-to-end example that registers, receives and locates a sample without conflating those claims.

**Exit test** — Compare native and CLL-created records, side effects, receipts and authorized readback. Expand production availability one qualified type at a time.

## Command reference

| Priority | Proposal | Purpose and dependency |
| --- | --- | --- |
| With INSERT | `RETURNING`, existing `DESCRIBE TYPE`, `BIND`, `EXPLAIN PLAN`, `SHOW UNRESOLVED` | Discover writable fields, complete a proposal and retrieve committed identities using familiar syntax. |
| Next | `SHOW CHANGES FOR name` | Compare a proposed payload and any linked writes with a previous review or current revision. Console `.diff` continues to compare source text. |
| Next | `SHOW HISTORY OF @record` | Inspect authorized revisions, actors, reasons and receipts. Keep recorded history distinct from biological valid time. |
| After retirement | `RECORD` | Capture a performed event or observation with evidence, time and actor via existing event and lifecycle workflows. |
| Then | `UPDATE` and `RETIRE` | Require one exact target, expected revision and visible diff. Route changes through applicable lifecycle rules. Preserve history. |
| Later | Multi-row `VALUES`, `INSERT … SELECT` and a declarative transaction group | Support accession batches after row-level diagnostics, snapshot pinning, duplicate policy and all-or-nothing recovery are proven. |

Defer general `DELETE`, `UPSERT`, `MERGE` and SQL-style session transactions. Resolve identity and lifecycle semantics first. Keep approval, signing and execution in authenticated host workflows.
