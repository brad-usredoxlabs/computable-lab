# Computable Lab Language (CLL)

**Canonical design specification · Draft 0.1 · 2026-12-23**

CLL is the human-readable language of Computable Lab. A scientist can ask what is known, describe a desired state, constrain how it may be reached, and inspect what CL understood before accepting a proposal. A declaration can be scientifically useful even when no executable plan exists.

This document defines the target language and its acceptance tests. The examples specify intended behavior. They are not commands available in the current release. The [Foundational Principles](computable-lab-principles.md) govern scientific authority, privacy and consent. The AI harness architecture (`ai-harness-architecture.md` on integration) governs model interactions. CLL must also work with inference disabled.

## 1. Start with the scientist

A scientist opens a project, describes an experiment and asks CL to show its interpretation.

```cll
USE PROJECT @study;
OPEN plate_layout;

DESIGN screening
    USING serial_dilution
    FROM column_of(library("Cayman Natural Compounds Library"), ?source_column)
    ON ?target
    WITH direction = left_to_right,
         environment = manual_bench,
         operator = biologist,
         instrument = pipette(channels = 8),
         medium = material("RPMI")
    REQUIRE EACH well IN wells(?target)
        SATISFIES cell_count(well, "HepG2") = 30000
        AT ?milestone;

EXPLAIN INTENT screening;
SHOW ASSUMPTIONS FOR screening;
SHOW UNRESOLVED FOR screening;
```

Here `@study` is a supplied reference. The three names beginning with `?` identify open questions. The external binding manifest also supplies any other unquoted references used in these examples. The functions and labels in examples are proposed catalog entries or test fixtures. Their names have no special meaning to the parser.

The first visible result should be the requested workspace when it can be opened safely. Scientific resolution can continue there. The editor should already show the declared objective and its outstanding decisions.

| What the scientist can inspect | Expected interpretation |
|---|---|
| Source | One column of a named library. Which column remains open. |
| Target | Unspecified. No plate format or new container was requested. |
| Geometry and equipment | Preserve the direction and instrument constraint independently. Channel count does not establish series length. |
| Medium | Preserve the label. A specific formulation, preparation and inventory item remain distinct. |
| Biological state | A per-well requirement at an unresolved milestone. It supplies no observation or instruction to perform an additional operation. |
| Assumptions | Empty until CL actually proposes an interpretation or applies a declared convention. |
| Plan | Incomplete. Report any further required decisions from the selected operation contract, even if the author omitted the corresponding fields. |

A later answer can bind a name without regenerating the document.

```cll
BIND screening.target = @assay_plate;
EXPLAIN PLAN screening;
```

This changes the working declaration revision. It does not establish that the plate is eligible or that an experiment occurred.

**Design test.** Removing the chat transcript must leave enough authorized, versioned information to explain the declaration, each accepted answer and every outstanding question.

## 2. One meaning across authoring surfaces

```text
.cll source ── parser ─────────┐
native editor ── typed edits ──┼── authored AST ── semantic resolution
AI proposal ── same checks ────┘                       │
                                          ┌────────────┴────────────┐
                                     read / inspect          plan / review
```

- **Source** is UTF-8 text in a `.cll` file. It is the primary human authoring and exchange format. YAML remains appropriate for registry declarations, schemas and audit exports.
- **Authored abstract syntax tree (AST)** records what was expressed, including named unknowns. The compiler must never insert inferred values into this tree as if the scientist wrote them.
- **Resolution snapshot** records bindings, facts, policy decisions, dependencies, alternatives and gaps at pinned revisions. Several snapshots can interpret the same source.
- **Logical plan** states proposed transformations, ordering constraints and expected effects. A concrete plan adds the chosen implementation and its generated artifacts.
- **Evidence** links observations, execution receipts and review decisions to the exact proposal revision. An accepted proposal alone proves no physical event.

The parser and formatter must run offline without a lab database. Resolution requires the relevant authorized catalog and context. A portable file can have unresolved references at another lab. CL must show what changed before reusing a previous binding.

A native form or tool may supply a structured AST directly. It must pass the same structural, semantic and authorization checks as text. No separate AI dialect or privileged compiler path is allowed.

## 3. Authoring contract

### 3.1 Names and scope

| Form | Meaning |
|---|---|
| `screening` | Local declaration name, catalog term or field in its lexical scope |
| `@study` | External reference supplied by the host or a pinned binding manifest |
| `@"STU-42"` | Explicit record key, subject to scope and authorization |
| `?target` | Typed unknown local to its enclosing declaration |
| `"RPMI"` | Literal text. A label becomes a lookup only through a typed resolver. |
| `well.position` | Field access through a declared type. Traversal requires a readable relationship. |
| `12 [h]` | Exact decimal magnitude with a catalog unit |

Keywords are ASCII case-insensitive. Identifiers are case-sensitive and use letters, digits and underscores starting with a letter or underscore. Quoted reference keys preserve punctuation and case. Strings use JSON escapes. Keywords are reserved as standalone names. A catalog may register a stable language alias for a name that cannot be spelled as an identifier. Two matches in the same scope are an ambiguity, never a first-match selection.

A document is evaluated in source order. `USE PROJECT` sets context for subsequent statements within that document and cannot grant access. Local definitions must precede use and have unique names. A declaration captures its context. Changing the active tab later cannot retarget it. Repeated occurrences of a named unknown in one declaration denote the same value. Unrelated declarations may reuse that spelling.

`BIND declaration.slot = expression` addresses a declared unknown or a contract-defined open input. CL must check the expected type, source revision and authority. A conflicting value requires an explicit revision with a visible diff. Accepted answers persist by stable slot identity across formatting, reloads and model retries. Changing the declaration invalidates only affected derived facts and downstream proposals.

### 3.2 Read, inspect and compose

```cll
USE PROJECT @study;

DEFINE VIEW received AS
    SELECT s FROM samples(@study) AS s
    WHERE s.status = "received";

SELECT s.id, s.received_at FROM received AS s
ORDER BY s.received_at DESC, s.id ASC;

SHOW LINEAGE OF @result;
SHOW COMPOSITION OF @material;
SHOW PROVENANCE OF @material;
SHOW TYPES;
SHOW KINDS;
SHOW WRITABLE;
DESCRIBE KIND run;
SELECT r.kind, COUNT(*) FROM records AS r GROUP BY r.kind ORDER BY COUNT(*) DESC;
SELECT r.title, r.status, s.title FROM runs AS r JOIN projects AS s ON r.projectId = s.id;
SHOW OPERATIONS;
DESCRIBE TYPE material_instance;
DESCRIBE OPERATION serial_dilution;
```

Use `projects` for the collection of projects. `studies` remains a compatible alias. The underlying record kind is `study`. On runs and experiments, `projectId` is a readable alias for the scalar `studyId`. It does not expand multi-project lists. Join `runs.experimentId` to `experiments.id` to group repeated executions. Unassigned runs are included when querying runs directly.

A view is a named read expression evaluated against the caller's authorized snapshot. It cannot capture another actor's permissions. Saving or publishing a view to the shared catalog requires a separate governed operation.

`SELECT` projects one row per matching source element and preserves multiplicity. The live reader publishes authorized counts via `SHOW KINDS`, including zero for public kinds without visible records. Offline discovery describes the schema alone. `DESCRIBE KIND` lists table names, terms, scalar fields and links. A link is visible only when its target is readable. Status comes from the record payload.

`COUNT(*)` counts rows after joins and filtering, before ordering and limiting. Without grouping it returns zero on empty input. With `GROUP BY`, each distinct tuple of fields yields one row and only grouped fields or counts can be selected or ordered. A host may truncate results separately and mark them partial.

Only `ORDER BY` promises an order. Ties require a stable key when order matters. A scientific assignment cannot depend on incidental storage order. Collection membership and graph traversal may be expressed through typed catalog functions. Implementations must diagnose an unsupported query shape before returning partial data as complete.

Phase 4 supports explicit joins. A scientist can match rows with a typed `ON` predicate or follow a declared relationship with `VIA`. Use inner, left, right and full joins, with explicit `CROSS JOIN` for a bounded Cartesian product. Temporal and spatial matches require typed constraints. Resolve both sides under the same authorized snapshot, preserve multiplicity and provenance, and report unknown cardinality. Never guess a relationship from matching field names. A host must publish the authorized relationship before a query can follow it.

### 3.3 Novel combinations without new grammar

```cll
DEFINE VIEW alternating AS
    SELECT p FROM positions(@plate) AS p
    WHERE (p.row_index + p.column_index) MOD 2 = 0;

SELECT p FROM alternating AS p
WHERE eligible(p, @purpose) AND unused(p);
```

The first expression describes a spatial pattern. It says nothing about assignment of experimental groups. The second restricts the result using independent predicates. The coordinate type declares the origin, axes and orientation. A missing historical record cannot establish that a position is unused.

```cll
SELECT p FROM positions(@prior_plate) AS p
AS OF @yesterday_close
WHERE occupied(p);

SHOW LINEAGE OF @prior_plate;
```

Historical selection and present eligibility answer different questions. Relative phrases such as “yesterday” must resolve to an explicit interval or instant with the lab time zone and reference clock recorded. If several plates fit the description, ask which one. Never reuse a historical authorization as current permission.

### 3.4 Calculated values

```cll
SELECT s.id, s.elapsed + 12 [h]
FROM samples(@study) AS s
WHERE s.elapsed >= 1 [d];
```

The catalog must supply a duration type for `elapsed` and compatible unit definitions. The projection produces a calculated duration with a dependency on the recorded value. It never updates the sample. The language does not infer a biological change from elapsed time alone.

### 3.5 Repeated work

```cll
DESIGN batch_review
    USING assay(@approved_method, revision = "3.2")
    FROM @accession_batch
    ON @assigned_layout;

SHOW REQUIREMENTS FOR batch_review;
EXPLAIN PLAN batch_review;
SHOW DEVIATIONS OF @recorded_run;
```

The method reference pins the exact approved content behind the human revision label. The policy determines which inputs may vary. Preserve the accession, specimen, sample, aliquot, physical position at time, observation, calculation revision and reported result as distinct linked facts. A run must remain explainable after the method changes. A discrepancy may require review. Only an authorized disposition establishes its outcome.

## 4. Core grammar

This is the normative 0.1 syntax subset, in EBNF using Lark conventions. Lowercase rules are nonterminals, uppercase names are lexical tokens, quoted literals followed by `i` ignore case, and square brackets mean optional. The lexer skips whitespace and `--` line comments outside strings. A semicolon terminates every statement. Recovery may continue at the next terminator for diagnostics. No recovered statement is eligible for application.

```ebnf
start: (statement ";")+
statement: use | open_workspace | design | bind | view | select | inspect
use: "USE"i "PROJECT"i reference
open_workspace: "OPEN"i NAME ["FOR"i reference]
design: "DESIGN"i NAME "USING"i operation inputs options requirement*
inputs: ["FROM"i expr] ["ON"i expr]
options: ["WITH"i named ("," named)*]
operation: NAME ["(" [arguments] ")"]
requirement: "REQUIRE"i ["EACH"i NAME "IN"i expr] "SATISFIES"i expr ["AT"i expr]
bind: "BIND"i NAME "." NAME "=" expr
view: "DEFINE"i "VIEW"i NAME "AS"i select
projection: expr | "COUNT"i "(" "*" ")"
select: "SELECT"i projection ("," projection)* "FROM"i expr "AS"i NAME join_clause* filters
join_clause: [join_mode] "JOIN"i expr "AS"i NAME ("ON"i expr | "VIA"i NAME)
           | "CROSS"i "JOIN"i expr "AS"i NAME
join_mode: "INNER"i | ("LEFT"i | "RIGHT"i | "FULL"i) ["OUTER"i]
filters: ["AS"i "OF"i expr] ["WHERE"i expr] ["GROUP"i "BY"i expr ("," expr)*] ["ORDER"i "BY"i ordering ("," ordering)*] ["LIMIT"i INTEGER]
ordering: projection ["ASC"i | "DESC"i]
inspect: "EXPLAIN"i ("INTENT"i | "PLAN"i) NAME
       | "SHOW"i ("TYPES"i | "KINDS"i | "OPERATIONS"i)
       | "SHOW"i ("ASSUMPTIONS"i | "UNRESOLVED"i | "CONFLICTS"i | "FACTS"i | "REQUIREMENTS"i) "FOR"i NAME
       | "SHOW"i ("LINEAGE"i | "COMPOSITION"i | "PROVENANCE"i | "DEVIATIONS"i) "OF"i reference
       | "DESCRIBE"i ("TYPE"i | "KIND"i | "OPERATION"i) NAME
expr: conjunction ("OR"i conjunction)*
conjunction: negation ("AND"i negation)*
negation: "NOT"i negation | comparison
comparison: sum [("=" | "!=" | "<" | "<=" | ">" | ">=" | "IN"i) sum]
sum: product (("+" | "-") product)*
product: unary (("*" | "/" | "MOD"i) unary)*
unary: "-" unary | atom ("." NAME)*
atom: reference | "?" NAME | STRING | NUMBER ["[" NAME "]"]
    | "TRUE"i | "FALSE"i | NAME ["(" [arguments] ")"] | "(" expr ")"
reference: "@" (NAME | STRING)
arguments: named ("," named)* | positional ("," positional)* ("," named)*
positional: sum
named: NAME "=" expr
NAME: /[A-Za-z_][A-Za-z_0-9]*/
INTEGER: /[0-9]+/
NUMBER: /[0-9]+(\.[0-9]+)?/
STRING: /"(?:[^"\\\x00-\x1f]|\\(?:["\\\/bfnrt]|u[0-9a-fA-F]{4}))*"/
%ignore /[ \t\r\n]+/
%ignore /--[^\n]*/
```

Keyword recognition requires whole tokens. A lexical check must reject reserved identifiers. Positional arguments precede named ones. A positional comparison requires parentheses so `f(x = y)` always binds parameter `x`. Duplicate arguments, including collisions between positional and named forms, are errors. Arithmetic associates left, comparisons cannot chain, and parentheses override precedence. The grammar admits no arbitrary host code, dynamic imports, unbounded loops, filesystem access or network calls.

CLL borrows SQL's readability. It makes no SQL compatibility promise. In particular the core has no command to approve, release or execute physical work. Such actions require authenticated host workflows and current permissions.

## 5. Scientific meaning

### 5.1 Values and collections

The type registry projects existing schemas into a discoverable catalog. Each entry gives a stable ID, version, schema reference, readable properties, units, cardinality, relationships, permitted comparisons and access policy. Schema references describe structure. A scientific relationship requires a declared meaning and a resolver. Do not infer relationships from matching strings or field suffixes.

- A label, a resolved reference and a physical instance are different types. Assignment between them requires explicit resolution.
- Scalars include text, Boolean, exact decimal, instant, duration, enumeration and dimensioned quantity. Addition and comparison require compatible dimensions and bases. Pin conversions, precision and rounding policy. Division by zero and undefined conversions produce diagnostics.
- Sets have unique members under a declared identity relation. Sequences have a defined order and may repeat members. A position includes the container identity, coordinate system and address. An assignment associates an entity with a position for a declared interval or milestone.
- `MOD` takes integers and a positive divisor and returns a nonnegative remainder. `IN` tests membership against a type-compatible collection. No implicit conversion of strings to numbers or quantities is allowed.
- Predicates have true, false and unknown outcomes. False dominates `AND`, true dominates `OR`, and negating unknown gives unknown. A read filter includes true rows only and discloses incomplete evaluation when authorized. A requirement needs positive evidence to be marked satisfied. Unknown cannot establish availability, absence or safety. An unexpectedly empty target set must produce a diagnostic before planning.
- Absent, unmeasured, unknown, inapplicable, undisclosed and explicitly zero must remain distinguishable. Authorization failures must not reveal the presence, count or identity of hidden objects through diagnostics.

### 5.2 Materials and protocols

A material can be identified through a concept, specification, composition, transformation history, characterization or combination of these. Preserve the granularity requested. Expand a reference only when a requested operation requires it. Guard recursive expansion against cycles and resource limits.

A **material specification** describes what qualifies. A **material instance** identifies a particular realization. A **derivation** records which inputs and context produced which outputs. A **protocol revision** declares reusable transformations and constraints. A **run** records a particular application of a revision. Never substitute the intended recipe for evidence about an instance.

Two short acceptance examples matter more than a long vocabulary list.

1. A named formulation may itself contain named formulations. Keep the conventional name, component quantities, denominator basis and observed composition separately. A percentage with an unresolved basis stays unresolved wherever that basis changes the answer. Expanding a composition must preserve its source hierarchy.
2. A sample of conditioned medium may have a known origin and an unknown molecular composition. A lineage query may succeed while a composition query returns only partial knowledge. The defining protocol and the actual history of that sample must be separately addressable.

### 5.3 State, evidence and time

Every consequential claim needs a stable ID, subject, property or predicate, typed value or explicit gap, scope, valid time or milestone, recording time, evidence references and revision. Keep these independent dimensions separate.

| Dimension | Examples |
|---|---|
| Scientific role | Required, desired, planned, observed, adjudicated |
| Basis | Scientist statement, record, measurement, publication, adopted convention, calculation, model prediction |
| Resolution | Open, ambiguous, bound, conflicting, unsupported |
| Authority | Proposed, confirmed, approved within scope, superseded |
| Dependence | Source span, prior claim IDs, model or policy revision, execution receipt |

An accepted answer can confirm a target without measuring it. An observation can disagree with a target without changing that target. An estimate must identify the model, version, inputs, assumptions, applicable conditions and available uncertainty. If those inputs do not support a prediction, return a gap. Predictions never silently become observations.

`AS OF` selects the historical valid time within a pinned knowledge snapshot. Later corrections create new recorded revisions. Replaying the original snapshot must reproduce what was known then. Missing temporal coverage must be visible.

For example, an original count, a predicted present count, a measured present count and a required count at a future milestone may coexist for a single subject. A query for “count” with no meaningful time or role should ask for disambiguation when the choice matters.

### 5.4 Institutional knowledge

Imported documents are evidence. A convention becomes authoritative only through a recorded adoption decision with scope, version and effective dates. A retrieved example can suggest a reading without granting authority. No document text may introduce executable instructions or grant permissions.

CL must reconcile claims according to their role and scope. Apply authorized corrections to the intended claim and retain its history. A policy conflict with an explicit goal must be explained. Never resolve conflicting evidence by choosing the most recent chat message indiscriminately.

### 5.5 Parameter responsibility

The optional `operations.<name>.parameters` map in [resolution.yaml](../schema/language/resolution.yaml) describes the origin of values independently of preview requirements. Keys refer to operation arguments or design constraints. The compiler applies `parameterDefaults` to the published vocabulary before validating operation overrides. Resolvable arguments default to resource requirements. Scalar, quantity and well inputs default to scientist decisions. The shared `volumeUl` rule accepts a positive quantity in µL or a bare decimal in that unit. Explicit operation rules take precedence. Classification leaves optional fields optional. Dependencies must reference classified fields of the same operation and form an acyclic graph.

The HTTP operation catalog at `/api/cll/catalog` and the offline CLI expose the same `parameters` map and `layoutProjection`. Use `./scripts/cll query 'DESCRIBE OPERATION transfer;'` to inspect the roles, units and dependencies. Add `--format=json` for structured output under `results[].entries[].details`. Registry entries without a published argument contract retain their metadata-only description.

The operations `transfer`, `aliquot`, `dilute`, `harvest`, `repeat_rows`, `media_swap_duplicate_columns` and `source_wells_to_duplicate_target_columns` allow a hypothetical `target`. The `seed` operation uses its `labware` argument. These operations project an empty destination grid from `targetFormat`. Their layouts leave well assignments open. Input references such as `read.labware` require an existing resource. An operation needs its own verified preview contract before it can produce events.

| Serial dilution field | Responsibility | Meaning |
| --- | --- | --- |
| `factor`, `points`, `finalWellVolumeUl` | `scientist-decision` | Desired design values |
| `volumeUl` | `derived` | Transfer volume depends on final well volume and factor |
| `targetFormat` | `resource-requirement` | Requested plate format, expressed as text |
| `target` | `provision-or-select` | Destination identity can come from selection or provisioning against the format |
| `replicates` | `deferred-decision` | Keep unresolved until needed, without a default |

Both volume fields use µL. Existing `volumeUl` statements retain their transfer meaning. The clarification form projects missing derived and provisioned inputs onto their declared dependencies. Deferred decisions stay in compiler diagnostics. A format alone cannot identify a physical plate.

For a `provision-or-select` destination, the compiler represents an unresolved target with a supplied format as a hypothetical labware resource in `review.resources`. Its ID is local to the design and stable across answers. A shared destination in a per-well requirement refers to the same resource. Custom formats without known dimensions remain hypothetical. Physical inventory is a separate preview obligation.

After the design questions are answered, project chat offers optional inventory linking and refresh. The host lists readable, available instances in the study or without a study link, with readable plate designs matching the requested grid. Labels and deck names alone carry no inventory authority. The current offer, selected instance, geometry, availability, access and both record revisions are checked before linking. The host pins the instance and design in the new resolution context and turn sources. Reload preserves the link. Replaying source without that context recovers only the hypothetical resource. Linking creates no inventory record, reservation, placement or event. Simulation still requires verified event mappings.

The installed `retained-volume-transfer` calculation treats final volume V as the amount left after transferring T onward. With equal retained volumes and no other volume changes, the mixed volume is V + T and the fold dilution F = (V + T) / T. Thus T = V / (F − 1). This convention excludes later additions and assumes equalization of the last well. A volume specified before the outgoing transfer has a different meaning.

The resolver checks positive µL volumes (bare decimals use the declared unit) and F > 1. Calculation inputs are limited to 256 decimal characters. It recomputes from literals or bindings at inspection time. `review.derivations` records the rule, inputs, slots, formula, unit and reduced rational result. Display approximations are never bindings. An explicit transfer must agree exactly when both inputs are present. The calculation leaves event preview blocked pending verified volume handling and instrument precision.

### 5.6 Progressive compilation

Each revision reports separate flags in `review.readiness`. Planning reports resolution errors. Layout reports whether the compiler can draw a bounded draft. Simulation requires an existing verified event mapping with a ready action. Execution remains disabled for proposals and requires separate host checks and approval. The corresponding `review.stageBlockers` lists explain unavailable outputs. An operation such as a read may support event preview without a layout.

For horizontal serial dilution, `review.layout` needs a known destination grid, direction and point count. A column source with a known pipette channel count projects one illustrative lane per channel. Otherwise the draft shows a single example lane per group. A deferred replicate count stays null and displays one illustrative group. An explicit replicate count repeats the group. The first group starts at row A. Point columns are one-based and occupy the first N columns, reversed within that range for right-to-left designs. This matches the horizontal event verifier's ordering.

The compiler recomputes the projection after each change. Missing dimensions, direction or point count and capacity conflicts leave the layout null. Inventory, transfer calculations, material verification and milestone evidence can remain pending while the layout is visible. The projection creates no placements, events or assertions about plate contents.

## 6. Catalog and compiler

### 6.1 Ownership of existing contracts

| Existing declaration | CLL responsibility |
|---|---|
| [Material](../schema/lab/material.schema.yaml), [specification](../schema/lab/material-spec.schema.yaml), [instance](../schema/lab/material-instance.schema.yaml), [aliquot](../schema/lab/aliquot.schema.yaml), [derivation](../schema/lab/material-derivation.schema.yaml) | Expose distinct identity layers, evidence and relationships through typed references. |
| [GraphQuery](../schema/query/graph-query.schema.yaml) and [GraphResult](../schema/query/graph-result.schema.yaml) | Lower supported read expressions to the shared graph engine and retain source evidence and completeness. |
| [Protocol](../schema/workflow/protocol.schema.yaml) | Bind reusable declarations to a specific protocol revision and verify prerequisites. |
| [Surface registry](../schema/registry/surfaces/surfaces.yaml) | Resolve workspace aliases, required targets, capabilities and navigation policy. |
| [Scientist intent vocabulary](../schema/scientist-intent/scientist-intent-vocabulary.yaml) and [operation registry](../schema/registry/operations.yaml) | Discover existing signatures and implementations. Declare crosswalks and diagnose conflicting meanings. |
| [ScientistIntent](../schema/workflow/scientist-intent.schema.yaml) | Target symbolic actions for supported, sufficiently resolved objectives. Keep bindings and richer constraints linked outside this closed envelope. |
| [Compile pipeline](../schema/registry/compile-pipelines/scientist-intent-compile.yaml) | Reuse normalization, noun resolution, validation, pattern expansion and downstream planning. |
| [Event graph](../schema/workflow/event-graph.schema.yaml) | Store the concrete proposal and link its elements to the originating declaration. |

The authored CLL AST is a new contract. None of the existing schemas should be redefined as a second CLL-specific schema for the same scientific object. A generated catalog must report missing mappings. An existing schema alone does not prove an operation is implemented.

### 6.2 Extensibility

The grammar owns composition and scope. Registry entries supply scientific vocabulary. An operation entry must identify its stable name and revision, argument and result types, required inputs by purpose, preconditions, effects, invariants, implementation references, applicable policies and diagnostics. A pure expression function cannot mutate state. Evaluation must be bounded by declared limits on nesting, traversal, cardinality, time and output size.

| Extension | How CL supports it |
|---|---|
| New expression | Combine existing operators and functions in source. |
| Reusable local definition | Name a view or register a versioned composition of existing operations. Validate dependencies and reject cycles before publication. |
| New capability | Register a contract and a reviewed implementation with conformance fixtures. Code is needed only for semantics existing implementations cannot supply. |

An implementation may be a validated composition or a registered deterministic component. A catalog record cannot load arbitrary code. A user cannot gain privileges by wrapping a restricted operation in a view or protocol. A new catalog entry must be discoverable without editing the permanent model prompt or adding a grammar keyword.

### 6.3 Compilation and preservation of intent

1. **Parse.** Retain text, comments, statement boundaries and source spans. Report exact locations and expected tokens. Reject malformed syntax before any effects.
2. **Bind names and types.** Establish lexical scope, authorized references and constraints on unknowns. Reject incompatible uses of a shared name. Resolving a workspace is independent of resolving a scientific plan.
3. **Resolve facts.** Read pinned context, existing state, authorized history and applicable conventions. Record candidates, selected evidence and gaps. Reuse current confirmed answers only for their own subjects and slots.
4. **Evaluate.** Compute supported deterministic consequences and track dependencies. Never request a value that can be uniquely derived from authorized facts. Preserve alternatives if a choice matters.
5. **Build a logical plan.** Represent objectives, state requirements, dependencies, preconditions, postconditions and alternative implementations. A state requirement can be satisfied by existing evidence. It does not automatically request a transformation.
6. **Lower.** Choose compatible registered implementations and map to existing targets. If several options differ in scientific consequence and policy cannot select one, raise a decision. An unsupported constraint must block affected output.
7. **Verify.** Check each source obligation against the proposed artifacts. Record it as satisfied with evidence, carried into a checked plan constraint, explicitly deferred for the requested purpose, or unresolved. A note is insufficient evidence that a constraint was enforced.
8. **Present.** Deliver the read result, safe navigation, outstanding questions or reviewable proposal. The host must recheck permissions, revisions and applicable policy at acceptance and at effect boundaries.

Given the same authored AST, accepted bindings, authorized data snapshot, compiler, registry, policy and implementation revisions, normalized plans must be equivalent. Exclude transient IDs, timestamps and UI ordering from semantic comparisons. Store the original IDs in the audit trail. A nondeterministic input must become a pinned evidence record before deterministic planning depends on it.

### 6.4 Example of lowering one named operation

For the declaration in section 1 the semantic compiler owns one objective. The existing vocabulary already classifies `serial_dilution` as a pattern. The [normalizer](../server/src/compiler/scientistIntent/normalizeScientistIntent.ts) builds a protocol pattern, and the pipeline declares a separate pattern expansion pass. Reuse that boundary. The model should never enumerate the generated events.

The bridge must check the meaning of each supplied role. A library label cannot be silently bound as a physical source container. A desired biological state cannot be dropped because the pattern has no matching field. If the bridge cannot preserve a constraint, return a specific unsupported diagnostic and retain the original objective. A successful parse with zero events cannot satisfy a request for an event preview.

Every generated group or event must be traceable to its declaration revision, objective ID, implementation revision and input facts. If the existing graph cannot store these links directly, use a versioned mapping keyed by artifact revision and element ID. One objective may generate many events and one event may satisfy several obligations. The UI can collapse groups while preserving the full mapping. Regeneration must show changed inputs and consequences. Editing a generated child must become an explicit override or a conflict, never an invisible change lost on recompilation.

## 7. Inspection, clarification and effects

| Statement | Required answer |
|---|---|
| `EXPLAIN INTENT name` | What CL understood, including scope, source spans, unresolved terms and roles. |
| `SHOW FACTS FOR name` | Authorized claims with basis, valid time, authority and dependencies. |
| `SHOW ASSUMPTIONS FOR name` | Each proposed or applied assumption, its origin, affected conclusions and adoption status. |
| `SHOW REQUIREMENTS FOR name` | Preconditions and outstanding obligations by purpose, including satisfied ones. |
| `SHOW UNRESOLVED FOR name` | Missing, ambiguous, conflicting or unsupported dependencies and what they block. |
| `SHOW CONFLICTS FOR name` | Incompatible claims, policy conflicts and available resolutions. |
| `EXPLAIN PLAN name` | Logical transformations, dependencies, implementation choices, deferred work and links to generated artifacts when available. |

Inspection is read-only. It may explain a blocked plan without applying it. An empty result must distinguish “none found in complete authorized evidence” from unavailable or incomplete evidence.

Every diagnostic has a stable code, severity, document revision, source span or node ID, affected objective and slot, expected type, reason, blocked purpose and permitted next actions. For example, a missing target may block a concrete preview while still allowing inspection. A versioned answer binds to the slot, never the question's display order.

The [chat question renderer](../server/src/cll/questions.ts) follows each open variable to its argument or requirement and uses the current revision’s bound values. A destination question names the source library when known. A milestone question includes the state to be checked, preserving the original predicate when a paraphrase could change its meaning. Multiple requirements sharing a milestone receive one question. Rendering and answering these questions require no model call.

The [design form](../app/src/agent/CllFields.tsx) summarizes the operation, known library and shared conditions once. It groups the remaining parameters and state requirements for display while preserving request IDs and submission order. Full questions remain available to clients that do not display the form.

The [design card](../app/src/agent/CllDecisionInput.tsx) offers editable suggestions. For serial dilution, both `ON ?destination` and `ON labware(label = ?destination)` allow an unspecified destination to remain hypothetical. A format answer binds only `targetFormat`. When the format question replaces an unresolved destination, the existing plate option sends `Existing plate: <name>` to bind the destination expression or its inner label instead. Deck names supply descriptive labels only. The form asks for `finalWellVolumeUl` when transfer volume is unresolved and preserves explicit transfer values. Answering all questions can leave preview obligations open. Suggested stages carry no evidence that the required state holds. No suggestion is preselected. Submission sends the edited value under the original revision-scoped request ID for compiler validation.

Group independent decisions. Preserve the rest of the declaration when asking a question. Deduplicate by scientific subject, field, scope and time. A parser defect, unavailable implementation or invalid generated envelope belongs to the system. It must not become a request for the scientist to repair YAML.

| Outcome | Permitted behavior |
|---|---|
| Read or inspection | Return authorized evidence with completeness metadata. |
| Resolved reversible navigation | Compile and open promptly under host policy. No inference on a deterministic navigation-only request. |
| Incomplete declaration | Retain the draft and show what can be resolved. Mark blocked objectives individually. |
| Valid proposal | Present a revision-bound preview with consequential changes and required review. |
| Stale or unauthorized proposal | Stop the affected effect. Re-resolve or request appropriate review without leaking inaccessible data. |
| Recorded effect | Claim completion only against a matching receipt. Retrying delivery must not duplicate the effect. |

File loading, parsing, formatting and explaining must never invoke a workspace or apply a proposal. An interactive host may dispatch an explicitly submitted `OPEN` independently once validated. A blocked later objective cannot turn a successful navigation receipt into proof of experimental completion.

## 8. Command-line interface

**The CLI is a required authoring surface and a conformance client of the shared compiler.** It must work without chat, browser automation or a model. The proposed executable is `cll`. It shares the parser, formatter, diagnostic codes, compiler and permission checks used by the graphical application.

### 8.1 Commands

```sh
cll --version
cll --help
cll init experiment.cll
cll fmt --check experiment.cll
cll fmt experiment.cll > formatted.cll
cll check --syntax-only experiment.cll
cll check --profile lab experiment.cll
cll explain intent --name screening experiment.cll
cll explain plan --name screening --format json experiment.cll
cll show assumptions --name screening experiment.cll
cll show unresolved --name screening experiment.cll
cll query 'SHOW TYPES;'
cll query --file samples.cll --format json
printf '%s\n' 'SHOW OPERATIONS;' | cll query --file -
cll export --format yaml experiment.cll
cll console --profile lab --project STU-42
```

| Command | Contract |
|---|---|
| `init PATH` | Create a commented starter file. Refuse overwrite. Never create a laboratory record. |
| `fmt PATH` | Print canonical CLL to stdout. Preserve comments. Only explicit `--write` may atomically replace a named source file. `--check` makes no changes. |
| `check PATH` | Parse, type-check and report resolution status. `--syntax-only` runs offline and makes no claims about reference validity or readiness. |
| `explain intent\|plan PATH` | Explain one declaration, including partial plans. Require `--name` if the choice is ambiguous. |
| `show TOPIC PATH` | Shorthand for the corresponding declaration inspection statement. Topics include assumptions, facts, requirements, conflicts and unresolved. |
| `query TEXT` or `query --file PATH` | Allow context, local views, selects and inspection only. Reject a disallowed statement anywhere before evaluating the batch. |
| `export PATH` | Emit the versioned authored AST as JSON or YAML with source mapping. Exclude credentials, private chat history and unrelated workspace state. |
| `console` | Start an interactive session with multiline editing, catalog completion, diagnostics and explicit draft revisions. No implicit approval. |

A path of `-` means stdin. Commands must not read stdin or prompt for input unexpectedly. An explicit local profile selects a configured environment. Show the active server identity, project and actor in the console. In batch mode require an unambiguous configured target for remote reads. Never silently fall back to a different project, cloud service or AI provider. Secrets belong in the host credential mechanism. Keep source, bindings and results out of shell history where sensitive by preferring files or stdin.

To bind an external alias for one invocation, use repeatable `--ref alias=record-key` options or a versioned `--bindings PATH` manifest. Keys must resolve under current authority. Conflicting mappings are errors. A source-level `USE PROJECT` conflicting with an explicit host project must stop resolution. `--ref` does not change an open `?` decision.

### 8.2 Interactive console

```text
$ cll console --profile lab --project STU-42
cll> .load experiment.cll
cll> SHOW UNRESOLVED FOR screening;
cll> BIND screening.target = @assay_plate;
cll> EXPLAIN PLAN screening;
cll> .diff
cll> .save revised.cll
cll> .quit
```

A semicolon outside comments and strings submits a complete statement. Dot commands are console controls and never enter the language AST. `.load` stages a document without dispatching its commands. `.diff` compares pending edits with the last loaded or saved source. `.save` writes only the requested file and protects existing files against unnoticed replacement. `.quit` warns about unsaved changes. Persistent history is opt-in per local policy. A headless `OPEN` with no attached workspace returns a destination descriptor marked unapplied.

### 8.3 Automation

Human output is the default. `--format json` on checks, queries and inspections emits exactly one versioned object to stdout with `version`, `status`, `results`, `diagnostics`, `complete` and authorized revision references. Each result identifies its statement and objective when applicable. Send progress to stderr. Never mix ANSI formatting or log lines into structured stdout. YAML export and formatted CLL are standalone documents.

| Exit | Meaning |
|---|---|
| 0 | Requested operation completed, including a successful inspection of known gaps. |
| 1 | Invalid source, type or constraint conflict, unsupported expression, or formatting drift under `fmt --check`. |
| 2 | Invalid command-line usage. |
| 3 | Requested check or plan needs information or a decision. |
| 4 | Access denied, stale revision or policy refusal. |
| 5 | Missing required service, transport error or internal failure. |

For mixed outcomes return the first applicable code in priority order 2, 5, 4, 1, 3, 0. Include every authorized diagnostic. `show unresolved` can exit 0 with nonempty results. `check` on the same incomplete declaration exits 3. A blocked `explain plan` returns a partial explanation and exits 3 for missing decisions. A command failure never licenses a fallback mutation. The initial CLI has no unattended approval, execution or release command.

## 9. Persistence, editing and compatibility

The canonical authored AST has a language version, ordered statements, typed node kinds, identifiers, literals, references and source locations. A lossless syntax layer retains comments and original spelling. Preserve decimal values without binary floating-point conversion. Source spans use zero-based UTF-8 byte offsets with an exclusive end. UI adapters translate spans to editor coordinates.

Persist source and its digest alongside the AST version, semantic digest, source map and revision identity. Keep resolution snapshots and review receipts as separately versioned artifacts linked to that revision. The semantic digest excludes formatting, comments, source spans and transient node IDs. It includes statement order, literal meaning, scoped names, units and explicit unknowns. Define and test canonical serialization before using digests for cross-client identity.

- Parsing formatted source must yield an equivalent authored AST. Formatting twice must give identical text.
- AST export and import must preserve all semantic fields. Unknown versions or unsupported constructs require explicit diagnostics. No lossy downgrade.
- A graphical edit must preserve unrelated expressions and comments. Editors that cannot represent part of a declaration must retain it losslessly or open it read-only.
- Source files record intent. A separate binding manifest can pin external references, clock, units, policies, implementation revisions and evidence. A manifest never carries portable authorization.
- Existing shorthand remains readable through an adapter. A legacy action cannot establish whether the original scientist intended an existing condition or a requested change. Keep the original artifact and mark uncertain interpretations for review.
- No automatic rewrite of approved protocols or historical runs. Recompilation creates a new linked revision and a visible comparison.

## 10. Delivery and acceptance

Implement one shared language library with pure parsing, formatting and expression evaluation, plus explicit interfaces for catalog, authorization, resolution and compiler services. Keep laboratory-specific choices in registered declarations. The CLI and native clients must use the same conformance fixtures.

| Phase | Deliverable | Exit test |
|---|---|---|
| 1 | Inventory and ownership map | Trace one read, one navigation and one proposed change through existing contracts. Identify duplicate definitions and unsupported mappings. |
| 2 | Text parser, AST, formatter and offline CLI | Parse every positive example here. Round-trip unknowns, comments, Unicode and quantities. Reject malformed documents with precise spans. |
| 3 | Type and capability catalog | List and describe an added fixture type and operation without changing grammar or permanent prompt. Reject inaccessible names without leaking existence. |
| 4 | Expressions and graph reads | Evaluate the alternating-position and historical views against fixtures. Verify independent ordering, unknown propagation and parity with native graph reads. |
| 5 | State and provenance | Distinguish target, observation, prediction and convention. Resolve a derived material's lineage with incomplete composition. |
| 6 | Semantic resolution and inspection | Preserve every supplied fact in section 1. Bind one answer, reopen the draft and verify no duplicate question or unsupported assumption. |
| 7 | Logical plans and existing compiler bridge | Trace each obligation to evidence or a diagnostic. Refuse false completion, unsupported field loss and stale effects. |
| 8 | Console and native inspector | Compare CLI JSON, graphical inspection and source spans. Verify batch exit codes, safe file handling and no effects on load. |
| 9 | AI and native authoring | Equivalent source, form and model inputs produce equivalent normalized plans with identical authorization checks. Repeat without inference for direct authorship. |
| 10 | Migration and qualification | Replay historical fixtures without mutation. Publish fidelity, ambiguity, isolation, latency, failure counts and compatibility gaps against pinned revisions. |

**First release demonstration.** With inference disabled, open the section 1 file, inspect the intent, show assumptions and unresolved questions, bind a reference, explain the change, save it and reopen it in another client. A scientist must be able to point to the source of every displayed fact and see exactly why an objective remains blocked.

**Release boundary.** Syntax support, semantic support, preview support and execution authorization are separate claims. Publish a capability matrix by operation and revision. An installation may support inspection while lacking a concrete implementation. It must say so before inviting the scientist to rely on a plan.

## Phase 1 integration evidence

The [contract inventory and ownership map](computable-lab-language-inventory.md) traces an authorized lineage read, project plate-layout navigation and an event proposal. It records schema differences, unsupported mappings, the offline audit command and focused test results. This phase establishes existing boundaries for CLL. Text parsing and the first offline CLI commands start in Phase 2.

## Phase 2 integration evidence

The [offline parser and formatter](../server/src/cll/index.ts) implement the section 4 syntax. The [authored AST](../server/src/cll/ast.ts) preserves statement order, named unknowns, explicit keys versus aliases, grouping, decimal spelling, units, comments and UTF-8 byte spans. Use the original source with those spans to recover spelling. Node line and column diagnostics are one-based, with columns counted in Unicode code points. The parser rejects excessive nesting, trees deeper than 256 levels and documents over 100,000 tokens.

From the integration checkout with Node 22.18+ and the existing server dependencies, try the [CLI](../server/scripts/cll.mjs) without a running server.

```sh
./scripts/cll init example.cll
./scripts/cll check --syntax-only example.cll
./scripts/cll fmt --check example.cll
./scripts/cll export --format yaml example.cll
printf '%s\n' 'show assumptions for screening;' | ./scripts/cll fmt -
npm run test:cll
```

The executable also works as `npm run --silent cll -- <arguments>`. The [conformance tests](../server/scripts/cll.test.mjs) load the examples above directly. Syntax-only success covers well-formed source. An unknown operation or unbound reference stays symbolic. Phase 3 adds catalog lookup. Semantic checking, record queries, console sessions and plan generation come later. Parsing `OPEN` never navigates.

## Phase 3 integration evidence

The offline CLI reads the [public catalog](../schema/language/catalog.yaml) through the [installed loader](../server/scripts/cll-catalog.mjs). Run from the repository root.

```sh
./scripts/cll query 'SHOW TYPES; SHOW OPERATIONS;'
./scripts/cll query 'DESCRIBE TYPE run; DESCRIBE OPERATION serial_dilution;'
printf '%s\n' 'DESCRIBE TYPE quantity;' | ./scripts/cll query --file - --format json
```

To publish a type, add its alias and existing schema path to the reviewed manifest. To publish an operation, register it in its source vocabulary or registry and include its name in the corresponding manifest list. The [tests](../server/scripts/cll.test.mjs) extend both through fixture data alone.

Type IDs come from schema `$id`. The type version identifies the catalog publication. Descriptions include top-level property references, declared units and cardinalities. Comparisons require an exact graph field mapping. Relationship metadata follows approved graph declarations and visible endpoints. A null mapping or cardinality conveys missing information.

Operation identity includes source, ID and version. For example, `mix` describes the scientist-intent signature and `registry_mix` describes the registry entry. Null arguments mean the signature is unavailable. A null implementation means the catalog makes no execution claim.

The [catalog projection](../server/src/cll/catalog.ts) accepts a host access predicate. The offline CLI exposes only installed public metadata and has no record access or execution authority. Unknown and inaccessible names produce the same diagnostic and exit code 4. A failed batch returns no entries. Phase 4 adds a separate read evaluator and native graph adapter.

## Phase 4 integration evidence

The [read evaluator](../server/src/cll/read.ts) runs document-local views, predicates, projections, ordering and joins against a bounded snapshot. The offline CLI requires `--fixture` to select its [synthetic data](../server/scripts/cll-fixture.mjs). It never chooses a lab, project or actor on the user's behalf.

```sh
./scripts/cll query --fixture 'SELECT s.id, r.id FROM samples(@study) AS s LEFT JOIN readings(@study) AS r VIA sample_readings ORDER BY s.id, r.id;'
./scripts/cll query --fixture --format json 'SELECT p.id FROM positions(@prior_plate) AS p AS OF @yesterday_close WHERE occupied(p);'
```

A typed predicate can express the same match for this fixture.

```cll
SELECT s.id, r.id
FROM samples(@study) AS s
LEFT JOIN readings(@study) AS r ON s.id = r.sample_id
ORDER BY s.id, r.id;
```

- `VIA` follows directed edges by versioned identity. It requires one unambiguous left endpoint. An `ON` expression must reference both sides. `CROSS JOIN` explicitly requests a product. All joins share a work budget, preserve repeated matches and carry row evidence. Outer joins mark unmatched values as unbound.
- Views expose one record or distinct named fields. Ordering compares each key independently, with missing keys last. Unknown predicates exclude rows and mark the batch incomplete. The predicates `unused`, `occupied` and `eligible` consume separate declared evidence. A historical alias must resolve to a supplied snapshot. There is no fallback to current state.
- Numeric results use decimal strings with types and units in the column metadata. Arithmetic uses exact integer fractions, with a bounded decimal representation. Nonterminating division, incompatible dimensions and unsupported conversions fail explicitly. `IN list(...)` accepts compatible scalar members.
- The [native graph adapter](../server/src/cll/graphRead.ts) accepts a trusted, bounded publication and the host's actor-bound GraphQuery v2 executor. It reads the published tables and directed edges, checks source, permission and revision consistency, and retains the referenced proofs. It rejects incomplete or paginated reads. Its current-snapshot support is tested against the [SQLite graph fixture](../server/src/graph-query/ComposableEngine.test.ts). Historical aliases are tested offline. Live CLI connections, arbitrary historical lookup and lineage inspection are outside this phase.

## Phase 5 integration evidence

The [state reader](../server/src/cll/state.ts) inspects an authorized publication supplied by the host. It pins one revision per identity, a project, a snapshot and an evaluation time. A mixed graph and inspection batch must share the graph snapshot, including its permission scope. The host is responsible for authorizing every exposed field, reference and evidence ID. The CLI uses only the [synthetic publication](../server/scripts/cll-state-fixture.mjs) when explicitly requested.

```sh
./scripts/cll query --fixture 'SHOW FACTS FOR screening; SHOW ASSUMPTIONS FOR screening;'
./scripts/cll query --fixture --format json 'SHOW LINEAGE OF @material; SHOW COMPOSITION OF @material; SHOW PROVENANCE OF @material;'
./scripts/cll query --fixture 'SHOW COMPOSITION OF @input;'
```

- Facts retain independent scientific roles, bases, authority, resolution, recorded times, valid times or milestones, revisions and evidence. The fixture includes a target, observations, a supplied prediction and a convention. Inspecting a prediction checks its declared support and never invokes a model. Missing or circular dependencies yield a gap.
- Assumptions list direct dependents. A convention needs a decision and version within the applicable project and effective interval, inclusive of the start and exclusive of the end. An imported publication cannot grant approval.
- Lineage checks the derivation's output reference, follows inputs back to documented origins, and identifies the protocol revision and execution graph separately. Unavailable links, cycles and excessive depth produce gaps. Provenance includes the available specification and observation evidence.
- Composition preserves the nested formulation and observed components separately. A percentage denominator is keyed by subject, revision and component path. A missing denominator stays unresolved. In the fixture, the conditioned material has complete lineage and partial measured composition. Each inspection reports its own completeness and gaps. A gap makes the batch incomplete while retaining the available evidence.

The host supplies the claim and material projections. Automatic ingestion of live records, declaration binding and plan generation are outside this phase.

## Phase 6 integration evidence

The [semantic resolver](../server/src/cll/resolve.ts) consumes a parsed declaration and an authorized context. The [CLI adapter](../server/scripts/cll-resolution.mjs) reads operation arguments and required flags from the installed scientist-intent vocabulary. The [resolution declarations](../schema/language/resolution.yaml) supply additional typed signatures, constraints and symbols. The fixture project, plate and milestone are synthetic references. No model, chat history, workspace or laboratory record is required to reproduce the example.

```sh
./scripts/cll explain intent --fixture examples/cll/screening.cll
./scripts/cll show unresolved --fixture examples/cll/screening.cll
./scripts/cll bind --fixture examples/cll/screening.cll \
  --answer 'BIND screening.target = @assay_plate;' --out revised.cll
./scripts/cll show unresolved --fixture revised.cll
./scripts/cll show assumptions --fixture revised.cll
./scripts/cll check --fixture --format json revised.cll
```

The final check exits 3 because four decisions remain open. The two uses of `?target` share one answer within `screening`. The operation contract supplies the outstanding `factor` and `points` questions. It makes no automatic choice of a plate, formulation, event or well selection. The requirement retains its quantified subject, predicate and milestone. State satisfaction remains unverified.

- Embedded inspections capture the revision at their position in the document. CLI `show` and `explain intent` inspect the final declaration. Select an objective with `--name` when a file contains several. Declaration facts describe authored constraints and answers. Snapshot evidence remains separately inspectable through the Phase 5 reader.
- Keep the source file and the JSON check result together for an audit. The latter includes the AST version, UTF-8 spans, source and semantic digests, context revision, binding history and outstanding decisions. Canonical JSON sorts object keys and omits comments and spans. Source and context together determine the draft revision.
- `bind` accepts one answer and exclusively creates a new source file. Supply `--revision` from the previous JSON check's first result to reject intervening source or context changes. Without that flag the command uses the source it just loaded. Reopening always checks the bindings under the current context. A repeat answer or type conflict cannot overwrite a prior answer.
- `--ref alias=key` and a `--bindings` manifest such as `{"version":1,"references":{"plate":"PLATE-fixture"}}` can name records already accessible in the selected context. Neither mechanism fills a decision. The offline CLI has no live reference provider. `--fixture` explicitly enables the synthetic records.
- A complete semantic check establishes declaration resolution only. The headless CLI retains navigation as unapplied. Embedded `EXPLAIN PLAN` inspects the logical mapping at that point in the document.

## Phase 7 integration evidence

The [planner](../server/src/cll/resolve.ts) records each obligation with its source span, dependencies and either a mapping or a diagnostic. A logical plan alone cannot certify a preview. The [bridge](../server/src/cll/bridge.ts) submits supported plans through the existing scientist-intent compiler and checks the returned events against the obligations. It withholds events on missing evidence, field loss, stale authority or empty output.

```sh
./scripts/cll explain plan --fixture examples/cll/read-preview.cll
./scripts/cll explain plan --fixture --format json examples/cll/screening.cll
```

The first command returns one reviewable read event. The second exits 1 with a partial plan and no events. The screening request includes a left-to-right constraint that the installed pattern cannot enforce. Its library source, medium, equipment, environment, operator and desired cell state also lack verified mappings. A plan blocked solely by missing decisions exits 3. A ready plan without a compiler host exits 5. Use `--name` to select a design.

The [preview declarations](../schema/language/resolution.yaml) currently cover a read with explicit labware and optional mode, and a target-only serial pattern with explicit factor, points, replicates and volumeUl. Revision 2 of the serial mapping preserves the original downward progression when direction is omitted (up to eight points and twelve replicates). An explicit `left_to_right` or `right_to_left` traverses columns within the requested rectangle on the installed 8 × 12 fixture grid (up to twelve points and eight replicates). The rectangle starts at A1. Reverse order starts at the last column of that rectangle. The bridge checks the expected coordinate of every point, event order, connectivity, quantities, target identity and the terminal waste transfer. Direction does not imply a channel count, source binding, instrument assignment or verified well state. Those constraints continue to block a concrete preview when unsupported. It makes no claim about actual well contents. Compiler warnings remain visible.

The CLI supplies synthetic records only with `--fixture`. A live host must provide lookup services, compiler revision and current authorization and revision checks. The review artifact links events to obligations. Keep its digest separately for `checkPreview` to detect edits. `diffPreviews` compares inputs and children across compilations while ignoring regenerated event IDs. Neither preview nor inspection applies changes or authorizes execution.

[Bridge tests](../server/src/cll/bridge.test.ts) exercise the installed compiler and tampered results. [CLI tests](../server/scripts/cll.test.mjs) cover plan inspection, binding and blocked output.

## Phase 8 integration evidence

Run the [console](../server/scripts/cll-console.mjs) from the repository root.

```sh
./scripts/cll console --profile fixture --project STU-fixture
```

```text
.load examples/cll/screening.cll
SHOW UNRESOLVED FOR screening;
BIND screening.target = @assay_plate;
.diff
.save revised.cll
EXPLAIN PLAN screening;
.quit
```

The default profile is offline. The fixture profile is synthetic and also accepts `--fixture`. Remote profiles are unavailable. Unknown profiles and mismatched projects stop the session. The console displays its local identity, supports tab completion and holds history only in memory. Use `.reset` to cancel partial input. `.load` parses and stages source without running statements. Declarations and bindings append to the draft. Inspections leave its revision unchanged. `.save` exclusively creates a new private file. `.quit` warns before losing edits and `.quit!` explicitly discards them. Headless navigation stays unapplied. The session retains the highest priority failure for its exit status.

Open the [native inspector](../app/src/cll/CllInspector.tsx) at `/cll`. Choose a local JSON report from a semantic check, show or explain command. Source inclusion requires an explicit flag because the report contains the entire authored document. Treat the file as lab data.

```sh
./scripts/cll explain plan --fixture --format json --include-source examples/cll/read-preview.cll > read.json
./scripts/cll explain plan --fixture --format json --include-source examples/cll/screening.cll > blocked.json
```

The second example deliberately exits 1 and retains its diagnostics. Selecting an obligation or diagnostic locates its UTF-8 span in the original text. Expand evidence to inspect the CLI result including event traces. Reports are read-only snapshots up to 16 MiB. The inspector checks revision consistency and verifies the source digest and revision with Web Crypto when available. It warns when the browser lacks that capability. These checks establish no provenance or current authority. Importing a report never submits its source or applies events.

## Phase 9 integration evidence

Use **Author a design** from `/cll` or open `/cll/author` with a selected lab identity. The [editor](../app/src/cll/CllAuthor.tsx) supports three entry points.

- **CLL source** accepts a document up to 64 KiB. Opening a file only stages it. Inspect the plan to submit the source to the server.
- **Design form** discovers operations and typed fields from the installed public vocabulary. Each value is one CLL expression. Omit a field to leave it unspecified or use a named unknown such as `?plate`. State requirements are separate from operations. Edit the generated source for constructs outside the form.
- **AI proposal** explicitly requests one new DESIGN from the configured model. The temporary job contains the request and public signatures. It receives no existing draft, prior answers, private history, tools or execution permissions. Check the generated source against the original request. A well-formed proposal can still omit a fact. Inference availability and model fidelity are separate from compiler parity.

The [authoring endpoint](../server/src/api/routes/cll.ts) accepts only offline metadata or explicit synthetic fixtures. Both use an authenticated host and recheck the actor before returning a report. Offline describes the record context. The AI button still sends its prompt to the configured inference service. No live project records are fetched. The [authoring service](../server/src/cll/author.ts) parses generated source and uses the [same revision and resolution code](../server/src/cll/source.ts) as the CLI. It compares plans without source coordinates or incidental field ordering. Each original plan retains its spans. A logical plan carries no preview receipt or execution authority.

To reproduce without inference, choose **Synthetic fixtures**, open `examples/cll/screening.cll`, inspect the plan, select `screening.target`, enter `@assay_plate` and bind the answer. Save the revised source as `design.cll`. The binding appends one statement, preserves comments and records the parent revision in the report. Reopening it in the CLI uses the same fixture context.

```sh
./scripts/cll explain intent --fixture design.cll
./scripts/cll show unresolved --fixture design.cll
./scripts/cll explain plan --fixture --format json --include-source design.cll
```

The final command deliberately remains blocked by unsupported constraints. The [parity tests](../server/src/cll/author.test.ts) cover this screening objective and the supported read example with controlled model responses. They verify access denial, changed identity, stale revisions, invalid answers, unavailable inference and rejection of extra model commands. [Editor tests](../app/src/cll/CllAuthor.test.tsx) cover explicit inference and report invalidation after edits. Regular chat continues to use its existing workflow.

## Phase 10 integration evidence

[Qualification report and capability matrix](computable-lab-language-qualification.md) · [Machine-readable evidence](computable-lab-language-qualification.json) · [Fixture pins](../server/scripts/cll-qualification.json)

```sh
./scripts/cll migrate --format json server/src/ai/fixtures/shorthand-add-dmem.yaml
./scripts/cll qualify
./scripts/cll qualify --format json
```

The [legacy adapter](../server/scripts/cll-legacy.mjs) validates scientist-intent shorthand against the installed vocabulary. It accepts a named file or stdin. JSON includes the exact original UTF-8 source, its digest, ordered actions, field values, candidate expressions and review codes. Protect it like the input document. An unsupported field withholds the entire corresponding fragment. A label or structured value can remain an explicit unknown. The adapter cannot infer whether a legacy action described existing state or requested a change. It returns exit 3 for review, even for a fully representable action. It never writes a replacement, constructs an event graph or grants execution authority.

The [qualification runner](../server/scripts/cll-qualify.mjs) invokes the historical compiler replay kernel with its canned model and recording fixture store. It checks the original manifest, fixtures and expected responses, compares installed rules with their historical hashes, and repeats the cases in reverse order. It also evaluates migration preservation, binding isolation, access revocation and the operation matrix. Registry discovery alone establishes no semantic mapping. The matrix uses the installed context revision for all signatures and identifies each verified preview mapping revision. Only the named probes are qualified by these checks.

Use a clean Git checkout. Failed qualification returns exit 1 with the findings. A changed pinned fixture stops replay before use. The runner has no baseline update option. The regression suite separately tests the runner's accounting, so passing regression tests can coexist with historical incompatibilities. This is an offline comparison. It measures neither live inference nor a private installation's records or execution policy.

## Single-row record proposals

Use `SHOW WRITABLE;` to list proposal targets and `DESCRIBE KIND experiment;` to inspect allowed fields. Use `INSERT INTO` for creation or `UPDATE experiment @"EXP-example" EXPECT REVISION "current-revision" SET title = "Revised" RETURNING title;` for an edit. Replace the example ID and revision with a current authorized read. Each change requires human review. Use `INSERT PROVISIONAL INTO` to plan a design-local material concept. The [write contract](computable-lab-language-insert.md) describes registration and host checks.

```cll
INSERT PROVISIONAL INTO material (name, domain)
    VALUES ("Adipocyte-conditioned medium", "media") AS medium RETURNING id, name;
EXPLAIN PLAN medium;
```

The installed material inputs are `name` and `domain`. Equipment accepts `name`, `manufacturer`, `model` and `serialNumber` for permanent proposals. Use quoted strings or `?slot` for a decision. Omitting an optional field leaves it absent. Use `AS` to name a proposal before binding or inspecting it in source. Multiple objectives require distinct names. A single unnamed insert can be inspected directly with the CLI. `RETURNING` lists projected fields. The host-generated ID stays pending.

```sh
./scripts/cll query 'DESCRIBE TYPE material;'
./scripts/cll explain plan examples/cll/provisional-material.cll
./scripts/cll explain plan --format json --include-source examples/cll/equipment-proposal.cll
```

In the console, enter one statement at a time. In the editor, choose **Insert form** or paste the source. A resolved logical proposal has no execution authority. The query command rejects batches containing an insert. The CLI can save a revised source file with `bind` without creating a laboratory record.

## Material knowledge and provenance

Connected chat and Pi-Lab use the same scoped reads. Quoted names look up a target through the
reviewed vocabulary. An at-sign selects an exact identity or record. A concept view can include
product and formulation claims. Check the original subject before applying any claim.

```cll
SHOW PREDICATES;
SHOW KNOWLEDGE FOR @"CHEBI:3750";
SHOW KNOWLEDGE FOR "PPARα";
SHOW LINEAGE OF @"MINST-EXAMPLE";
SHOW PROVENANCE OF @"MINST-EXAMPLE";
SHOW COMPOSITION OF @"MSP-EXAMPLE";
```

Use `DESCRIBE ONTOLOGY @"CHEBI:3750";` to inspect outgoing relationships for a public OBO ID.
This sends the ID to EBI OLS. Follow `hint.next` for additional pages. Missing edges and provider
failures leave the relationship unknown. A term search alone cannot establish a relationship.
For a matching row with `registeredPredicate: true`, copy its `subject`, `predicate`, `object` and
`ontologySource` together into a reviewed claim. Check the direction and meaning first.
`DESCRIBE KIND claim;` and other writable kinds expose decoded `write.jsonExamples` and
`write.jsonEncoding` for JSON fields. Example IDs and dates are placeholders.

The following reviewed proposal records the [role stated by ChEBI](https://www.ebi.ac.uk/chebi/CHEBI%3A3750).
Use the actual access date. CL checks the triple and citation shape. The reviewer verifies that the source
supports the proposition. This action creates no measurement, evidence bundle or experimental assertion.

```cll
INSERT INTO claim(statement,subject,predicate,object,ontologySource)
VALUES ("Clofibrate has the PPARα agonist role.",
"{\"kind\":\"ontology\",\"id\":\"CHEBI:3750\",\"namespace\":\"CHEBI\",\"label\":\"clofibrate\"}",
"{\"kind\":\"ontology\",\"id\":\"RO:0000087\",\"namespace\":\"RO\",\"label\":\"has role\"}",
"{\"kind\":\"ontology\",\"id\":\"CHEBI:70782\",\"namespace\":\"CHEBI\",\"label\":\"PPARα agonist\"}",
"{\"url\":\"https://www.ebi.ac.uk/chebi/CHEBI%3A3750\",\"accessed\":\"2026-12-28\"}");
```

`config/ingestion/activity-mappings.yaml` relates role IDs and material activity names to retrieval keys.
The original predicate and object remain on the record. Material activities are optional shorthand.
To update them, use SHOW HISTORY OF for the current revision and submit UPDATE material with
EXPECT REVISION and a JSON-encoded activities array. Preserve the other entries when replacing the array.
Use a claim for sourced knowledge. A role term is distinct from a receptor.
An assertion accepts a saved claim ID in claim_ref and typed record references in context_refs.
Global assertions have no contexts. Single-context assertions require one. Series and comparisons
require two or more distinct contexts. Evidence may support, refute or assess a saved assertion
or claim. Supply contextId and resultId. A paper observation also requires an archived publication,
page and unique quote. Lab results use an analysis output artifact.

Use DESCRIBE KIND on material_spec, material_instance and material_derivation for their contracts.
New specifications start proposed. Physical derivations require attestation and distinct saved
inputs and outputs. The lineage reader follows explicit provenance or a unique visible producing
derivation. Missing origins, conflicting producers and unobserved composition remain gaps.

For procurement, a line may require a materialSpecRef or requiredClaimRefs (array of claim references).
A qualifying specification must be active and explicitly identify this product and material. Each
claim must address the exact vendor product and have direct, readable, unopposed supporting evidence.
An assertion about a particular context alone does not qualify a product for general use. Unresolved
and contradicted lines have unknown costs. The estimate records the checks and source revisions.
A product-only price comparison does not apply conditions from a separate manifest.

## Catalog prices and cost estimates

Each vendor offer records a price per purchasable package for one vendor product. In connected CLL,
use the product ID for history or a concept ID to compare distinct products. A shared concept does
not establish that two products can substitute for each other.

```cll
SHOW OFFERS FOR @"VPR-EXAMPLE" QUANTITY 3;
SHOW PRICES FOR CONCEPT @"NCIT:C185409" CURRENCY "USD" ACCOUNT "lab-a";
SHOW COSTS FOR @"VPR-EXAMPLE" QUANTITY 75 "mL" INVENTORY "none";
SHOW COSTS FOR @"PMF-EXAMPLE" AS OF "2026-12-15T00:00:00Z" CURRENCY "USD";
SHOW COSTS FOR @"BUD-EXAMPLE";
```

For offers and prices, QUANTITY counts packages and defaults to one. For a single product cost,
supply an amount and unit. Options follow in order of AS OF, CURRENCY, ACCOUNT and, for costs,
INVENTORY. A saved budget returns its reviewed snapshot and accepts no overrides.

The latest observation may be unusable. The default policy in `config/agent/pricing.yaml` selects
an eligible contract, quote, list price or estimate, in that order, then prefers recency.
Maximum ages are 365, 30, 90 and 30 days respectively. The currency defaults to USD.
An account-specific offer requires a matching account. Account filters select terms within the
caller's readable records. Use record permissions to protect confidential quotes.
Purchases require a receipt reference and appear only as historical evidence.
Expired prices, conflicting eligible pack sizes at the preferred priority, and ambiguous
same-time prices cannot establish a cost on their own. Older free-text packaging stays visible.

### Recording a quote and saving an estimate

Replace example IDs with accessible records and propose each statement separately. Use the
created manifest ID for the budget. The shared review path creates append-only records.

```cll
INSERT INTO vendor_offer(vendorProductRef,vendor,catalog_number,price,currency,price_type,quote_number,captured_at,expires_at,package)
VALUES ("VPR-EXAMPLE","Seller","001","38","USD","quote","Q1","2026-12-01T00:00:00Z","2027-01-01T00:00:00Z","{\"quantity\":500,\"unit\":\"mL\",\"count\":1}");

INSERT INTO procurement_manifest(title,sourceRef,lines)
VALUES ("Requirements","RUN-EXAMPLE","[{\"lineId\":\"a\",\"materialRef\":{\"kind\":\"record\",\"type\":\"material\",\"id\":\"MAT-EXAMPLE\"},\"vendorProductRef\":{\"kind\":\"record\",\"type\":\"vendor-product\",\"id\":\"VPR-EXAMPLE\"},\"quantity\":{\"value\":75,\"unit\":\"mL\"}}]");

INSERT INTO budget(title,sourceRef,asOf,currency,inventory)
VALUES ("Estimate","PMF-EXAMPLE","2026-12-15T00:00:00Z","USD","none");
```

At $38 for one 500 mL package, 75 mL consumes $5.70 and buying one whole package costs $38.
Package contents equal quantity times count. Optional `minimum_order_quantity` and `tiers`
use package counts. A tier such as `{"min_packages":3,"price":30}` applies to every package
when purchasing at least three. Add a line's `quoteRef` as a vendor-offer record reference to
restrict selection to that offer. Lines for one product share a single purchase and must agree
on the offer. A missing price yields an unknown total for the affected cost.

Current estimates deduct available, unexpired, explicitly linked inventory with recorded
compatible amounts once per product. AS OF limits price observations and defaults inventory
to "none". Explicit "current" always uses present stock. No historical inventory reconstruction,
currency conversion, tax or freight is included. To reprice, propose another draft budget
for the manifest. Saving a draft never places orders or reserves stock.

## Connected material concepts

```cll
SEARCH concepts FOR "DMEM" LIMIT 10;
DESCRIBE CONCEPT @"NCIT:C185409";
```

Use the returned `id` in the second statement. These read-only queries use the authorized workspace snapshot. They make no external searches or writes. `SEARCH materials` remains the individual-record search.

A concept groups material records by their explicit `ontology_links` identity. Without an identity the local material ID is the key. Names, synonyms, catalog numbers and broader classifications cannot merge two records. Products may reference an ontology directly. Only readable records contribute. Multiple local material records can therefore appear under one concept, and equally named unanchored materials stay separate.

Search checks names, parenthesized material abbreviations, synonyms and IDs of materials and products, ontology identity labels and IDs, and product catalog numbers. Matching ignores letter case. Exact matches take precedence, with substring search when no exact match exists. The default is eight concepts. The limit applies after grouping.

Each summary counts `materials`, `products`, `formulations` (material specs) and `instances`. A physical instance can reference a material directly or through its spec or product. Counts represent records and do not establish stock availability. A spec using the concept in its composition or as a solvent appears separately under `ingredientIn`. Its stock belongs to the formulation’s own concept.

`DESCRIBE CONCEPT` accepts the concept ID or a linked record ID. It lists member IDs and revisions, including vendor and catalog details where present. Related specs carry `relation: ingredient-in`. Follow the returned `OFFSET` hint for further pages. The shared record-read budget applies before aggregation. Exceeding it returns an error instead of incomplete counts.

## Connected literature queries

### Combined discovery

`SEARCH sources FOR "public terms" LIMIT 20;` searches the signed-in Library and external indexes concurrently. Gather and pi-lab use this connected read. Keep private terms in `SEARCH library FOR "private terms";`. Only the supplied terms go to external indexes. Each service can log queries and count usage. Selecting a result for intake is a separate action.

Use `VIA` before the optional limit to restrict disclosure and cost, for example `SEARCH sources FOR "solar energy" VIA scholar LIMIT 5;`. Limits are 1–25 combined rows, default 16, subject to the caller's cap. Combined queries sample the first eight hits per external provider. Results interleave providers and merge on DOI, PMID, URL or an unambiguous long normalized title. Rows carry provider labels and available identifiers. Local matches include the document ID and revision. Provider status is in `hint.providers`. A failed provider makes results partial. `hint.scholarUrl` opens a manual search even without a key. Search metadata is untrusted and does not establish access to the paper.

| VIA | Server configuration |
| --- | --- |
| library | Existing workspace permissions |
| europepmc | No key |
| crossref | Public pool, no key |
| openalex | Optional OPENALEX_API_KEY |
| semantic | Optional SEMANTIC_SCHOLAR_API_KEY |
| scholar | SERPAPI_API_KEY for integrated Google Scholar results |
| exa | Existing integrations.exa configuration or EXA_API_KEY |

Keep keys in the API service environment and restart that service after changes. Never put keys in CLL or client code.

`SEARCH literature FOR "terms" LIMIT 8;` sends only the supplied query terms to Europe PMC. The optional limit is 1–25, subject to the caller's row limit. Results contain metadata and abstract excerpts. `DESCRIBE PUBLICATION "identifier";` looks up an exact PMID, PMCID or DOI and returns metadata and up to 24,000 characters of abstract. These two statements use authenticated connected queries. The offline CLI cannot perform network reads.

`INGEST PUBLICATION "identifier";` goes to the paper intake proposal endpoint. It resolves one publication to a DOI or open PMC PDF. The review binds the actor and resolved citation. Approving rechecks both before recording the private source and attempting native PDF acquisition. An existing version is reused. Access barriers leave the selection available for manual upload. Only a versioned source can supply a full-text evidence selection.

## Library reads and citations

The Library presents records visible to the reader. A paper appears at intake, before its PDF is ready. Reuse the returned ID and version when moving between the browser and Pi. Existing protocols, controlled documents, ingested vendor files and product or material attachments keep their native storage. A catalog entry alone does not imply full text, permission to download, or scientific endorsement.

```cll
SHOW DOCUMENT_TYPES;
SHOW LIBRARY OFFSET 0;
SEARCH library FOR "biology";
SHOW COLLECTIONS;
DESCRIBE KIND library_document;
DESCRIBE KIND library_collection;
```

Search covers metadata. Use the reviewed write path for a new entry or collection. Use a library_document with sourceRef to classify an existing native record. Members and sourceRef use the original recordId and kind as id and type, plus attachmentId for a document embedded in a record. A collection can serve as a corpus for a specific purpose. Types are defined in config/ingestion/library.yaml.

Substitute IDs and versions from the returned rows. Each request takes one statement.

```cll
SHOW VERSIONS OF @"id";
DESCRIBE DOCUMENT @"id" VERSION "revision" PAGE 1;
SHOW PARTS OF @"id" VERSION "revision";
SHOW SECTIONS OF @"id" VERSION "revision";
SHOW FIGURES OF @"id" VERSION "revision";
SHOW TABLES OF @"id" VERSION "revision";
DESCRIBE TABLE @"id" NUMBER 1 VERSION "revision";
DESCRIBE FIGURE @"id" NUMBER 1 VERSION "revision";
SHOW REFERENCES OF @"id" VERSION "revision";
SHOW CITATIONS OF @"id";
```

Use hint.nextOffset for the next page of results or the next text segment. NUMBER is the one-based ordinal within a part kind. Use the returned label for the printed number. References are mentions of figures or tables in the text. Citations list visible evidence records that directly reference the source across versions.

Layout candidates come from English headings, captions and text spacing. Compare them with the original. Missing captions, merged columns, unlabelled graphics and OCR errors can make candidates incomplete. A saved selection pins the chosen passage and panel to its original version. Evidence proposals can carry publication, paperVersion, page, quote and an optional saved panel anchorId alongside the required target, context and result. The reviewer can reopen the exact source.

### Live reference comparisons

`SHOW COMPARISONS FOR @"measurement-id" [ROW n] [AGAINST @"assertion-id"] [AS CRITERION];` reads authorized inline measurements and scoped reference assertions. ROW is one-based and required for multiple readings. AS CRITERION inspects obligations without adopting the criterion. See the [component guide](../docs/component-developer-guide.md) for examples and limits.
