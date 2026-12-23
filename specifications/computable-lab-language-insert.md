# CLL INSERT implementation plan

Proposed extension to the [CLL specification](computable-lab-language.md). The syntax below is prospective. No current CLL command creates a laboratory record.

## First milestone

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
- `DESIGN` expresses a desired outcome. A future `RECORD` would attest to something observed or performed. Registering a sample alone cannot establish receipt, custody, placement or processing.
- Source files, CLI queries, pasted statements, model responses, imports, inspection and replay cannot approve a write. Keep the current read-only query contract and reject mixed batches before evaluating any statement.
- `RETURNING` projects named readable fields from the committed record under current authorization. Show pending server-generated values during review. Always distinguish a confirmed write with a restricted result from an unsuccessful write.
- Start with one tuple of typed expressions. Reject duplicate columns, mismatched arity, undeclared fields, ambiguous references, unsupported expressions, ambiguous units, invalid types and attempts to supply protected metadata. Never silently discard a field. Preserve source spans, exact decimals and the difference between missing, unknown and explicit values. Defer explicit null until the language defines it.
- The first implementation excludes bulk writes, subqueries, conflict shortcuts, cross-statement references to proposed identities and unattended acceptance.

## Delivery sequence

### 1. Declare the creation contract

Extend the [language catalog](../schema/language/catalog.yaml) and its meta-schema with a versioned creation capability. Reference existing schema, lint, authoring policy and registered creation adapter IDs. Declare allowed inputs, required and generated fields, explicit defaults, scope, reference types, duplicate checks, review requirements and readable return projections. Validate declarations against installed schemas and adapter contracts on load. Report drift as unavailable. Expose installed support separately from the actor's current access in `DESCRIBE TYPE`.

Start with [equipment](../schema/lab/equipment.schema.yaml), [native creation](../config/agent/native-creation.yaml) and the [local-record-creation adapter](../config/drafting/adapters.yaml). Trace the actual journey through identity allocation, physical attestation and linked records before promising any write. Keep identifiers, ownership, timestamps, grants and provenance host-controlled.

**Exit test** — Add a second synthetic type by declaration without changing grammar or the permanent prompt. A catalog type with no admitted creation path remains readable only.

### 2. Parse and resolve one row

Add an insert node to the [AST](../server/src/cll/ast.ts) and extend the [parser and formatter](../server/src/cll/index.ts). Check new contextual keywords against existing identifiers. Share slot binding, reference checks and revision semantics with [resolution](../server/src/cll/resolve.ts). Keep insert obligations distinct from event-preview obligations. Extend the CLI, console and report format to identify the operation and target. Keep existing documents readable and reject unsupported AST versions explicitly.

**Exit test** — Parse, format, export, reopen and bind the example. Compare canonical meaning across clients. Verify syntax diagnostics point to the correct UTF-8 ranges. Check zero writes and zero model calls.

### 3. Explain without persistence

Extract or reuse a pure planning step from the existing creation logic. [FormDraftService.compile](../server/src/drafts/FormDraftService.ts) can persist a draft. Calling it directly from `EXPLAIN` would break the read-only contract. Plan against scoped read interfaces, with synthetic keys for fixtures only. Report every input as mapped or blocked. Show all intended side effects, unresolved defaults and policy gates. Redact inaccessible duplicate candidates. Pin source, semantic and context digests, referenced revisions, contract and adapter revisions.

**Exit test** — With store writes, identity allocation and model calls configured to throw, obtain a valid offline plan and an honest blocked plan. Reopening a saved file produces no stored draft, receipt or inventory change.

### 4. Connect explicit review and acceptance

Use a configured authenticated host. The current offline and fixture profiles must stay incapable of production writes. Add an explicit **Prepare review** action that may store a draft. Route it through the existing [equipment journey](../server/src/agent-runtime/EquipmentCreationTaskService.ts) and [native creation service](../server/src/agent-runtime/LocalCreationTaskService.ts). Compare the compiled payload and all linked writes against the explained plan. Display any changes before acceptance. Reuse native decision controls, review hashes, transaction recovery and provenance. Check parity with the [record creation gates](../server/src/api/handlers/RecordHandlers.ts). Do not call the underlying store from CLL.

Bind acceptance to the actor, scope, draft ID, revision, review hash and stable request key. Recheck policy, dependency revisions and uniqueness at commit. Changed inputs require fresh review. Distinguish a retry of the same accepted draft from a deliberate second insertion of identical data. Recover uncertain outcomes by request key before retrying. Never report creation without a matching receipt. Preserve the original source and link it to the reviewed draft and committed revision.

**Exit test** — Demonstrate accept, reject, stale review, access revocation, concurrent duplicate attempts, failed linked writes and recovery after a lost response. Confirm one committed identity and no orphaned writes. A second acceptance of the same review recovers the existing receipt.

### 5. Deliver equivalent authoring paths

Add an insert form on [the authoring page](../app/src/cll/CllAuthor.tsx) driven by the published capability. Support the same source and binding flow in the console. Add proposal-only model generation after direct authoring works. Keep approval outside the generated document. Use `SHOW` and `EXPLAIN` for introspection. A future console review control may open the authenticated native review. Leave unattended batch acceptance out of scope.

**Exit test** — Equivalent source, form and controlled model proposals produce the same normalized plan and authorization results. A model cannot assert consent or bypass the duplicate check. Repeat direct authoring with inference disabled.

### 6. Qualify and expand

Extend the [qualification suite](../server/scripts/cll-qualify.mjs) with separate columns for insert syntax, semantic support, pure planning, review and committed creation. Use disposable stores for explicit acceptance tests and keep historical replay read-only. Report new failures separately from the existing historical discrepancies. Publish the revision, supported fields and exclusions for each type.

Next cover [sample registration](../schema/services/sample.schema.yaml). Resolve the required request reference, assign the host-managed record identity and apply the permitted initial lifecycle status. Handle [sample receipt](../schema/services/sample-receipt.schema.yaml) as a distinct operation with evidence. Qualify an end-to-end example that registers, receives and locates a sample without conflating those claims.

**Exit test** — Compare native and CLL-created records, side effects, receipts and authorized readback. Expand production availability one qualified type at a time.

## Command priorities

| Priority | Proposal | Purpose and dependency |
| --- | --- | --- |
| With INSERT | `RETURNING`, existing `DESCRIBE TYPE`, `BIND`, `EXPLAIN PLAN`, `SHOW UNRESOLVED` | Discover writable fields, complete a proposal and retrieve committed identities using familiar syntax. |
| Next | `SHOW CHANGES FOR name` | Compare a proposed payload and any linked writes with a previous review or current revision. Console `.diff` continues to compare source text. |
| Next | `SHOW HISTORY OF @record` | Inspect authorized revisions, actors, reasons and receipts. Keep recorded history distinct from biological valid time. |
| Next | `RECORD` | Capture a performed event or observation with evidence, time and actor via existing event and lifecycle workflows. |
| Then | `UPDATE` and `RETIRE` | Require one exact target, expected revision and visible diff. Route changes through applicable lifecycle rules. Preserve history. |
| Later | Multi-row `VALUES`, `INSERT … SELECT` and a declarative transaction group | Support accession batches after row-level diagnostics, snapshot pinning, duplicate policy and all-or-nothing recovery are proven. |

Defer general `DELETE`, `UPSERT`, `MERGE` and SQL-style session transactions. Resolve identity and lifecycle semantics first. Keep approval, signing and execution in authenticated host workflows.
