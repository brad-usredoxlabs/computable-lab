# Journey Component Contract — proposal for plug-in journey steps

The consolidated normative specification is [Scientific component contract](component-contract.md). This document retains the original proposal, rationale and adoption history.

**Date:** 2026-11-22
**Status:** implemented in JCC-01–05; GC and genomics are the initial adoptions. Qualification details are recorded in [the implementation receipt](journey-component-implementation-20261123.md).

**Current coverage 2026-11-26:** that status describes the original implementation scope. Stage 1 adds declared active-chat destination discovery and verified reusable completion context. A general producer-to-consumer transition and complete journey enforcement remain pending; GC Standard Review remains a legacy component. The normative requirements are updated in [Scientific component contract](component-contract.md); implementation and enforcement are tracked in [Framework and GC Component Completion](framework-and-gc-completion-plan.md). Existing installation and component-local qualification do not establish completion of that whole journey.

**Author:** design discussion following the GC-FID standard review
**Read with:** `computable-lab-principles.md` (§12, declarative page invocation), `ai-drafting-and-ui-projection.md`,
`architecture-of-record.md`, `gc-fid-workflow-simplification.md`

---

## 1. The question this answers

The GC standard review now has a working journey: a milestone map, native boards anchored to steps, an
AI that can open a step, and a compile→accept loop that owns every write. The question that follows:

> If journeys exist and the chat loop knows how to drive them, can further features be added by *dropping in
> journey-aware components* — i.e. can a written manual turn a new scientific capability into a plug-in step?

**Answer: partially.** The declarative half is genuinely reusable. The half that makes a step *honest* —
derived facts, typed server-verified results, provenance pins, execution and recovery — is per-domain work
that a wrapper cannot invent. This document separates the two, and specifies what a component must declare
to be admitted to a journey.

---

## 2. What is already reusable (adopted, not proposed)

| Layer | Artefact | What a new component gets for free |
|---|---|---|
| Journey rendering | `app/src/journeys/JourneyMap.tsx`, `RoutedJourneyMap.tsx` | milestone lanes, status vocabulary, detail panel, "Open {step}", deep-link routing |
| Journey model | `app/src/journeys/gcJourneyMap.ts` (exemplar) | steps, descriptions, `canOpen`, attention text |
| Board anchoring | `data-journey-board="<step>"` on the native surface | the journey can open/focus the exact board |
| Adapter registration | `config/agent/components/<component-id>.yaml` (one declaration per component) | capability, surface, native review adapter, restoration, typed outputs, operation schemas, effects, acceptance, completion |
| Drafting registration | `config/drafting/adapters.yaml` | which operations may be staged, per adapter |
| Compile → accept → apply | `FormDraftService` + `useWorkstateProposalFlow` | Ajv validation, policy, review card, duplicate guard, stale-identity refusal, rollback |
| Record validation | schema / lint / UI triplet | structural validation (Ajv is the only authority), business rules as data, form rendering |
| AI surface | submitSuggestionTool + discovery | the agent can propose the adapter's declared operations without new prompt engineering |

A component whose work is *"create or edit a record type through a native review"* is close to drop-in:
declare the triplet, declare the adapter, write a board that **reports facts** instead of inventing them.

---

## 3. What is *not* plug-and-play (and must not be faked)

These are the admission criteria. Each is a place where a generic wrapper would produce a plausible lie.

1. **Fact derivation.** A journey step is honest only if its status is computed from records.
   The GC boards pass `detected` / `named` / `pendingNames` upward; that is a per-domain computation.
   A component must declare **which record query decides each step's status**, or its journey is decoration.
   *Evidence of the hazard:* the GC review once derived "you are here" from a local save receipt, so a
   reload showed an already-completed step as pending.
2. **Native acceptance and typed results.** "A browser success flag cannot complete an interaction."
   A component must return **owner-verified references** (record id + revision) produced by the server.
3. **Provenance and source checks.** Pinning, re-verification at accept, "source changed → re-review",
   frozen inputs. The wrapper can only enforce what the component declares as pinned.
4. **Execution boundary.** Anything that *runs* work (peak integrator, MAFFT, pipetting, image analysis)
   needs declared capabilities, an explicit run act, and an attempt record that distinguishes
   *queued / running / succeeded / failed / interrupted*. Inspection must never start an engine.
5. **Recovery.** Reload before accept; restart after write before receipt; duplicate submit; competing
   device edit; reattachment without replay. Cheap per domain, catastrophic to assume globally.
6. **Unknown ≠ zero.** Missing facts must surface as missing (or not determined), never as a default,
   a zero, or a plausible-looking number. The GC review learned this with C4:0 and the solvent region.

---

## 4. The contract (admission checklist)

A component is admitted to a journey when it declares all of the following. The manual is this checklist,
written once per capability.

### 4.1 Journey declaration
- step ids, labels, and one-sentence descriptions of **what happens on that board**;
- for each step: the **fact** that decides `completed / current / attention / expected`, expressed as a
  query over records (not a component-local flag);
- `canOpen` conditions, and the attention text shown when a step is stuck;
- what "done" means *scientifically*, and what it deliberately does not claim.

### 4.2 Board
- which surface hosts it, and its `data-journey-board` anchors;
- the **decisions it owns** (each rendering as exactly one explicit action);
- confirmation that no write occurs outside an explicit accept/run;
- how the board reports facts upward, and that those facts are re-derivable on reload.

### 4.3 Adapter
- operations with request schemas (Ajv), effects (`domain_mutation` / `compute_submission` / none);
- acceptance (`native-save` / `native-run`) and completion (saved / queued / succeeded);
- **typed outputs** and which accepted receipt field carries each;
- recovery behaviour, and which faults are inapplicable (with a reason).

### 4.4 Data
- schema + lint + UI triplet; where the facts live; what is pinned by revision;
- controlled vocabularies used (CURIEs), and what happens when a noun has no term yet.

### 4.5 Evidence and refusals
- the server-side receipt that proves completion;
- the **named** refusal tokens the board may show (never a silent no-op, never a disabled control
  standing in for a missing capability).

### 4.6 AI evidence and inspection (native context version 1)

A new scientific component declares `discovery.aiContext` in its own `config/agent/components/<component-id>.yaml`: its snapshot schema, `displayed-sources-at-observed-revisions` selection policy, and read tool names with `effect: read-only` and `scope: displayed-sources`. The shared snapshot schema is `workflow/native-ai-context.schema.yaml`.

- `chatContext(conversationId)` returns `contextVersion`, current working `fields`, `displayedSources` (source and artifact IDs plus observed revisions), and `evidenceLimits`. Domain-specific evidence can extend the snapshot. Displayed sources must identify what the native board actually renders. Working edits and settings used to produce a saved result remain distinguishable.
- `chatReadTools(conversationId)` supplies declared tool schemas and a server-owned read executor. The runtime discovers these through the component interface, validates the snapshot and tool arguments with Ajv, and refuses undeclared tools. Installing a component that declares this facet without its schema or handlers reports it unavailable.
- Read execution is scoped to the actor and selected sources captured for the turn. Each read rechecks the selection and artifact identities, and `verifyCurrent()` rechecks them before the final answer is published. Source changes cause an explicit refusal; arbitrary record IDs, paths and engine invocations are not inspection arguments.
- The AI may inspect saved evidence and then answer or propose a native edit. Inspection never accepts a draft, starts an engine, changes a record, or falls through to the general execution bridge. The existing compiler and explicit scientist action continue to own writes and execution.
- Publish compact source metadata eagerly and detailed evidence on demand. Requested intervals retain every saved sample at full resolution. A filtered result table is not a substitute for the displayed signal; missing accepted results, missing observations, unknown identities and reference values must remain distinguishable.

GC standard review and sample comparison are the first adopters: their agent can inspect the saved signal and baseline for a requested interval, including visible features absent from the accepted peak table. Certificate retention times are not assumed to be aligned to the current method. Other installed components retain their existing behavior until they adopt the facet; declaration alone cannot invent a scientific data adapter.

The inspection facet is versioned separately from the scientific write/review contract. Adding or changing read-only inspection metadata does not invalidate an existing composition plan; changing its scientific contract still requires the existing explicit revision and review. Every inspection continues to validate its current schema, actor and pinned sources.

Qualification covers current selection, full-resolution reads, permission denial, stale-source refusal, schema validation, zero writes/engine calls during inspection, and returning to the same task. A new package supplies its domain snapshot and read adapter; the harness needs no component-specific routing change.

### 4.7 Tests
- the shared fault set, parameterised: reload before accept, restart after write before receipt,
  duplicate submit, stale/unauthorized source, competing device edit, reattachment;
- one dogfood fixture with the scientist's own language;
- a negative case for every "unknown" path (missing fact, undetermined component, refused split).

### 4.8 Non-goals
An explicit list of what the component does **not** claim — e.g. "naming is not quantification",
"a preview comparison is not a saved analysis". This list is part of the contract, not an apology.

---

## 5. Three generic pieces that make the contract real

Without these, "plug-in" remains a manual with no teeth.

1. **Journey as data.** Today `gcJourneyMap` is a TypeScript function. Proposed: a `journey.schema.yaml`
   (lanes, steps, status rules evaluated against declared record queries) so a new journey is a YAML file.
   This also removes the temptation to encode domain rules inside a `.ts` file.
2. **Startup validator.** Every declared step must resolve to (a) a board anchor in the served bundle and
   (b) an installed adapter operation; every adapter operation must resolve to a schema. A step with no
   board, or an operation with no schema, **fails the boot loudly** instead of becoming a dead link the AI
   can propose. Installation must remain distinct from request readiness and authorization.
3. **Scaffold.** One command that emits the triplet, an adapter stub, a board skeleton with anchors and
   fact reporting, a journey entry, and a **failing** acceptance test. The manual describes what the
   scaffold generates; the scaffold is what makes the manual credible.

---

## 6. The hard rule this contract exists to protect

> **A step's status is derived from records only. A board may never report progress it cannot show in a
> record.**

Corollaries:
- local state may hold *drafts*, never *progress*;
- a save receipt is a transient confirmation, not a source of truth;
- inspecting a saved result never creates a new one (no implicit re-run, no implicit re-accept);
- an AI proposal is never evidence that a step advanced.

---

## 7. What the GC journey contributes as the exemplar

The GC standard review is the worked example the manual should be written against, because it contains
every hard case:

| Contract clause | GC exemplar |
|---|---|
| Facts from records | measurement exists → attached; run status → integrated; recorded assignments → named |
| One action per decision | attach (one accept) · integrate (one click, runs the engine) · save names + finish (one save) |
| Typed outputs | `measurementId`, `methodRevisionId`, completion on the measurement |
| Provenance pins | acquisition package, method revision, peak artifact; source drift refuses |
| Execution boundary | integrator runs only from the explicit action; preview never writes |
| Unknown ≠ zero | C4:0 "not determined"; solvent region never auto-declared |
| Named refusals | `SPLIT_OUTSIDE_PEAK`, `DRAFT_INVALID`, `PACKAGE_*` tokens rendered verbatim |
| Recovery | reload carries names by measured RT; failed run surfaces its attempt id |
| Non-goals | naming is provisional identity; comparison is a read-only preview; no calibration claim |

---

## 8. Open questions

1. **Where do journey facts live?** Options: (a) declared queries evaluated server-side and returned with
   the surface, (b) a per-surface facts document the board reads and re-emits. (a) is more honest and makes
   reload/AI agreement automatic; (b) is cheaper to adopt incrementally.
2. **Granularity.** Is a step the unit of admission, or a *capability* with several steps? The GC journey
   has one capability spanning four steps; other features may have one step per capability.
3. **Cross-journey components.** A component (e.g. material intake) may serve several journeys. Does it
   declare a *reusable* fact set that each journey maps onto? This is the difference between a library and
   a set of bespoke boards.
4. **Retirement.** Once a journey is adopted, how do we retire the legacy page paths (the `returnTo` /
   `materialReturn` debt) without stranding bookmarks?
5. **Verification.** Should the startup validator also assert that each step's declared fact query returns
   a value on a fixture record (i.e. the journey is demonstrably non-vacuous)?

---

## 9. Recommendation

1. Write the manual as **this checklist plus the GC exemplar**, not as prose about ambitions.
2. Generalise the journey declaration to YAML and add the startup validator — small, high leverage, and it
   converts "journeys exist" into "journeys cannot lie".
3. Only then add the scaffold, and admit the next capability through the contract end-to-end, so the second
   journey proves the manual rather than the manual describing the first.


## Adopted implementation boundary (JCC-01–05)

The original proposal above records the design rationale. The implemented contract is detailed in [the authoring manual](journey-component-authoring.md). Existing adapter/capability/drafting/surface registries remain authoritative. Presentation definitions reference them and registered server fact readers. GC and genomics supply the two native exemplars.

Scientific completion requires verified native evidence. Execution state, input freshness and workflow position are independent. Current actions, suspended later forms, child interactions and pending decisions are derived from durable controller state; explicitly labelled local drafts may supplement the display. A failed newer attempt does not erase accepted evidence.

The shared projection is read-only, bounded and actor-authorized. It cannot capture revisions, write science, mint authority or run engines. Required installation contracts fail startup; optional unavailable components retain discovery diagnostics. A shared board manifest and build checks validate registration, while browser qualification verifies rendered anchors and focus. Named refusals are explained with recovery actions; raw diagnostics remain expandable. No general rollback or automatic scientific invalidation is promised.

Revision remains native: consumed revisions, annotation-only reuse, exact affected descendants and explicit review/update choices are declared and qualified per owner. Genomics retains the CC-11f behavior, and GC retains selected successful evidence separately from later attempts.

The scaffold writes into a fresh directory, remains uninstalled, and emits a failing acceptance test. Existing owners, schemas, scientific algorithms, saved records and bookmarked routes retain their authority. Other journey migration and legacy-path retirement remain separate work.
