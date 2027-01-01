# CLL Phase 1 · Contract inventory and ownership

**Integration baseline** `471f1190b` · 2026-12-23 · Companion to the [CLL specification](computable-lab-language.md).

This is a design-time crosswalk for the first CLL clients. The three traces start at existing runtime boundaries. The CLL statements name the intended inputs for future adapters. No CLL parser, dispatch or write capability is implied. The inventory covers the shared contracts and selected paths below. Domain-specific plugins still require individual qualification.

## 1. Three traces

### Read · SHOW LINEAGE OF @result

**Input contract.** Resolve the reference to an authorized record in a pinned project. For the upstream case, the existing structured request is `{op: "lineage", object: resolvedId, direction: "up"}`. The direction is mandatory in `schema/query/graph-query.schema.yaml`. The CLL statement does not supply one. Define upstream as the documented default for this adapter and display it in the explanation. Do not infer edge direction from the English label of a relationship.

1. `server/src/api/routes.ts` registers the graph search route. `server/src/api/handlers/GraphSearchHandlers.ts` establishes the read actor and dispatches the HTTP body. The legacy lineage path calls `assertGraphQuery` in `server/src/graph-query/GraphContracts.ts`, then semantic validation in `server/src/graph-query/GraphValidation.ts`.
2. `server/src/graph-query/GraphQueryEngine.ts` runs the bounded authorized projection when configured. `execLineage` walks inbound edges for up, deduplicates visited nodes and excludes the anchor from the returned objects. `server/src/mcp/tools/graphTools.ts` also exposes `lab.lineage`. CLL must require the authorized service and fail closed if scope is unavailable.
3. `schema/query/graph-result.schema.yaml` describes the collection, objects, edges and summary. Return freshness and limits where available. A bounded traversal does not prove that all ancestors were reached. The adapter must disclose unknown completeness when it cannot establish it.

**Gap.** This is general graph reachability. A scientific provenance query needs an explicit relationship policy before claiming that every reached object contributed to a result. A denied anchor, incomplete projection or exhausted budget cannot be reported as verified absence.

**Second read contract.** Versioned match queries take the `server/src/graph-query/QueryGateway.ts` branch. `schema/query/composable-graph-query.schema.yaml`, `schema/query/composable-graph-result.schema.yaml` and `schema/query/composable-graph-catalog.schema.yaml` own its request, response and catalog. Gate lowering by advertised capabilities. Arbitrary CLL expressions, time travel and views have no demonstrated lossless mapping here. Never retry a denied versioned query through the older service.

### Navigation · OPEN plate_layout

**Input contract.** `plate_layout` is a proposed language alias. The existing display phrase “plate layout” belongs to the project surface's `chatNavigation.editorNames` in `schema/registry/surfaces/surfaces.yaml`, governed by `schema/registry/surfaces/surfaces.schema.yaml`. The destination is a project route **and** a deck activation.

1. `resolveChatRequest` and `resolveChatNavigation` in `app/src/agent/chatNavigation.ts` collect candidate targets and resolve the project. A conflicting, missing or inaccessible scope must not silently pick another project. A unique editor match returns an editor decision with the bound project path.
2. `app/src/agent/SurfaceChatSession.tsx` checks pending review, preserves any remaining instruction and navigates with an `openChatDeck` request token. No model is needed for a resolved navigation-only request.
3. `app/src/event-editor/projects/ProjectEditorNavigation.tsx` waits for workspace readiness and matching session scope, then activates an eligible chat canvas or opens a deck tab. An unrelated graph or run cannot become the implicit target. A route change alone does not verify the destination was rendered.

**Gap.** `schema/workflow/agent-action.schema.yaml` describes structured actions. An ordinary open-surface action alone cannot be assumed to reproduce editor activation. Expose a typed destination carrying project scope and editor mode from the shared resolver. Avoid synthesizing chat prose or hardcoding URLs in a CLI. A headless client returns an unapplied descriptor. Opening a pane must not create a scientific record.

### Proposed change · DESIGN screening USING serial_dilution

**Input contract.** This is the pattern from CLL section 1. A fully bound synthetic fixture already exercises the compile path. The richer unresolved CLL declaration cannot yet be passed straight to it.

1. `server/src/api/handlers/IntentCompileHandlers.ts` accepts existing shorthand at `POST /intent/compile` as a document or YAML envelope. `server/src/compiler/scientistIntent/parseScientistIntent.ts` validates the closed wire shape with the vocabulary-injected enum. Invalid documents return 422. New CLL source must first pass its own parser and type checker.
2. `server/src/compiler/scientistIntent/compileScientistIntent.ts` calls `server/src/compiler/scientistIntent/normalizeScientistIntent.ts` and runs `schema/registry/compile-pipelines/scientist-intent-compile.yaml`. The normalizer produces a symbolic protocol pattern. The pipeline seeds the precompile slot deterministically, resolves nouns, validates and lowers protocol intent, expands patterns and validates downstream artifacts. Unresolved nouns bar dependent work.
3. The handler optionally applies `bindShorthandEventsToDeck` with the current deck and compiler offers. Preserve outcome, terminal artifacts, gaps, clarifications and any unbound references. The chat projection lives in `server/src/ai/shorthandChat.ts`. Compare equivalent inputs across these clients before projecting a review. This trace stops at a proposal. It includes no application or execution receipt.

**Gap.** The pattern's source role resolves in the labware domain. A library collection label is insufficient evidence of a physical container. The listed inputs below do not represent the full direction, operator, instrument, medium and timed state requirements. Even an accepted field may be unrealized by a downstream pass. Track each source obligation through lowering. Block affected preview when an obligation has no checked representation. A single source action can correspond to many events. Positional array indices cannot serve as durable source identity across edits.

## 2. Contract owners and remaining work

| Concern | Existing owner | Boundary for CLL |
|---|---|---|
| References, revisions and quantities | `schema/core/datatypes/ref.schema.yaml`, `schema/core/datatypes/revision-ref.schema.yaml`, `schema/core/datatypes/quantity.schema.yaml`, `schema/core/datatypes/quantity-ratio.schema.yaml` | Reuse typed values. A symbolic alias or named unknown needs a distinct authored node. Require explicit conversion and denominator semantics. |
| Material identity | `schema/lab/material.schema.yaml`, `schema/lab/material-spec.schema.yaml`, `schema/lab/material-lot.schema.yaml`, `schema/lab/material-instance.schema.yaml`, `schema/lab/aliquot.schema.yaml` | Keep concept, formulation, lot, instance and aliquot separate. No name-only joins. |
| Transformations and evidence | `schema/lab/material-derivation.schema.yaml`, `schema/knowledge/assertion.schema.yaml`, `schema/knowledge/claim.schema.yaml` | Bind origin and evidence independently of composition. A protocol or a publication cannot establish an observed state. |
| Protocol and assay | `schema/workflow/protocol.schema.yaml`, `schema/workflow/local-protocol.schema.yaml`, `schema/lab/assay-definition.schema.yaml` | Preserve each record kind. An assay definition alone does not attest approval of a protocol revision. Require a checked binding and policy. |
| Sample tracking and review | `schema/services/sample-receipt.schema.yaml`, `schema/services/sample.schema.yaml`, `schema/lab/measurement.schema.yaml`, `schema/lab/deviation.schema.yaml`, `schema/services/report.schema.yaml` | Bind separate record IDs and relationship evidence. End-to-end accession, placement, observation and report joins need qualification. |
| State and execution | `schema/workflow/planned-run.schema.yaml`, `schema/workflow/execution-run.schema.yaml`, `schema/workflow/human-task-receipt.schema.yaml` | Preserve plan, recorded execution and human receipt boundaries. Never manufacture a receipt from a plan. |
| Decisions and access | `schema/workflow/agent-task-runtime.schema.yaml`, `server/src/agent-runtime/TaskFacts.ts`, `schema/identity/access-policy.schema.yaml` | Reuse task-scoped facts and decision checks. Introduce stable document slots independent of chat message IDs. Check authority at every boundary. |
| Grammar and source identity | [CLL sections 4 and 9](computable-lab-language.md) | New parser, lossless syntax layer, versioned authored AST and source map. Existing action documents lack the required syntax and identity. |

## 3. Overlaps that must stay explicit

- **Verb vocabulary and wire enum.** `schema/scientist-intent/scientist-intent-vocabulary.yaml` owns argument contracts. `schema/workflow/scientist-intent.schema.yaml` owns the envelope. Its ordered enum mirrors the vocabulary. `server/src/compiler/scientistIntent/vocabulary.ts` loads the vocabulary. Type unions and fixtures are checked mirrors, never separate extension points.
- **Operation IDs and ontology mappings.** `schema/registry/operations.yaml` and `schema/registry/verb-action-map.yaml` serve different purposes. The former lists operations and the latter associates verbs with ontology terms or synonyms. Neither is a complete inventory of accepted shorthand. A mapping entry can explicitly lack a canonical term. Require an explicit versioned crosswalk before lowering. A matching name proves neither type compatibility nor implementation availability.
- **Event kinds.** `schema/workflow/event-graph.schema.yaml` embeds a PlateEvent definition. `schema/workflow/events/plate-event.schema.yaml` declares a narrower standalone enum. Validate the actual target contract. Never take the union, silently drop an event or infer execution support from either enum.
- **Query dialects and workspace destinations.** Preserve the two graph transport versions and the distinction between a registered surface and an editor subview described in section 1. Do not create a parallel surface catalog for CLL.

## 4. Reproducible snapshot

Run `node server/scripts/audit-cll-contracts.mjs --check` from the checkout root. Without the flag it prints the source list and live comparison. The script checks referenced files, parses YAML, verifies selected trace assumptions and compares the following data. Differences are by exact spelling. Review changes with the contract owner before refreshing this evidence. This is an offline audit, never a runtime registry.

```json
{
  "counts": {
    "verbs": 33,
    "mirror": 33,
    "operations": 27,
    "mappings": 27,
    "standalone": 21,
    "embedded": 28,
    "surfaces": 28,
    "passes": 18
  },
  "actionNames": {
    "shared": 24,
    "verbsOnly": [
      "aspirate",
      "bead_beat",
      "media_swap_duplicate_columns",
      "pellet",
      "repeat_rows",
      "serial_dilution",
      "shake",
      "source_wells_to_duplicate_target_columns",
      "spin"
    ],
    "operationsOnly": [
      "centrifuge",
      "load_plate",
      "set_well_contents"
    ]
  },
  "ontologyNames": {
    "shared": 27,
    "verbsOnly": [
      "aspirate",
      "media_swap_duplicate_columns",
      "repeat_rows",
      "serial_dilution",
      "shake",
      "source_wells_to_duplicate_target_columns"
    ],
    "mappingsOnly": []
  },
  "eventNames": {
    "shared": 21,
    "embeddedOnly": [
      "aliquot",
      "aspirate",
      "create_container",
      "deviation",
      "seal",
      "serial_dilution",
      "unseal"
    ],
    "standaloneOnly": []
  },
  "patternInputs": [
    "source",
    "target",
    "factor",
    "points",
    "replicates",
    "volumeUl",
    "ratio",
    "temperatureC",
    "sourceWells",
    "targetWells"
  ]
}
```

## 5. Verification and handoff

The following focused suites passed on integration with the Phase 1 test corrections. Run from the repository root using Bash.

```bash
node server/scripts/audit-cll-contracts.mjs --check
(
  cd server
  node node_modules/vitest/vitest.mjs run --maxWorkers=3 --minWorkers=1 \
    src/graph-query/{GraphQueryEngine,AuthorizedRetrieval,schema,ComposableTransport,GraphValidation}.test.ts \
    src/api/handlers/IntentCompileHandlers{,.roundTrip,.shapeFork}.test.ts \
    src/compiler/scientistIntent/{vocabularyMirrorDrift,scientistIntentContract}.test.ts
)
(
  cd app
  node node_modules/vitest/vitest.mjs run --maxWorkers=2 --minWorkers=1 src/agent/chatNavigation{,.matrix}.test.ts
)
```

- **Read and proposal** — 75 tests in 10 server files. The original inventory assertion pinned a stale count of 32. The revised assertion checks a nonempty, unique fixture and exact order across all mirrors. The round-trip comparison checks the whole eight-event projection of one source edit, including unchanged fields.
- **Navigation** — 983 tests in two app files. These exercise resolver decisions. The tab activation step was traced in source. Browser rendering and headless transport parity remain separate acceptance tests.
- **Phase 2 handoff** — keep a symbolic reference, typed open slot, field-level source span and stable declaration identity distinct in the authored AST. Test that formatting never expands a pattern, converts a label into a record ID or changes a reference to match the current tab. Do not route parsing or formatting through chat.
