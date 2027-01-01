# CLL and scientist intent in chat

Reviewed the integration working tree serving port 5223 at base `0bd670419`, including local conversation changes. This audit covers code paths and the supplied Qwen trace. It does not estimate usage across sessions or providers.

## Decision

Give the assistant access to CLL reads first. Keep the scientist-intent compiler and existing draft compatibility. Treat YAML as one serialization of typed actions. Let ordinary conversation stand on its own under [principle 23](computable-lab-principles.md#23-the-conversation-belongs-to-the-scientist-and-the-ai).

## What happened in the trace

Both captured turns used `agent_intent` with `event_shorthand`. In the follow-up, the user asked about an existing material. The proposed YAML changed the material reference and the remaining volume question triggered a loop diagnostic. No CLL query or independent lookup appears in that trace. The reference alone cannot establish where the model found it. The trace predates local changes and does not establish that the same diagnostic still fires.

The application explicitly teaches YAML for event drafts, including how to omit future measurements. The general tool also advertises CLL for incomplete plans. The specialized design path excludes attached protocols and held drafts, so it would miss this run. This explains why a model can follow instructions and still use YAML while planning.

See [tool descriptions and routing](../server/src/ai/AgentOrchestrator.ts#L1018), especially lines 1408, 2701, 2752–2763, 2805, 4026 and 4297, [surface configuration](../config/drafting/shorthand-drafting.yaml#L27) and [CLL intent definitions](../server/src/cll/intent.ts).

## Capability audit

| Capability | Reachable behavior | Limit |
| --- | --- | --- |
| Look up records or inspect plans | [Discovery tools](../server/src/ai/discoveryReads.ts) accept search text when offered | These tools have specific purposes. I found no general CLL SELECT tool in the assistant runtime. |
| Query a snapshot | [readCll](../server/src/cll/read.ts) evaluates scoped data. [readGraphCll](../server/src/cll/graphRead.ts) connects to the graph executor. [DesignRecordView](../server/src/security/DesignRecordView.ts#L198) has a scoped query method. | Graph bridge callers found in tests only. The [CLL API](../server/src/api/routes/cll.ts) offers authoring, catalogs and review. |
| Design with unknowns | [Chat proposals](../server/src/cll/chat.ts#L246) accept one DESIGN or INSERT. Design supports subsequent bindings and review. | A design review is distinct from an editable event preview. [ObjectiveLoop](../server/src/agent-runtime/ObjectiveLoop.ts#L111) tracks these separately. |
| Create records | [Installed creation catalog](../schema/language/catalog.yaml) publishes material and equipment. | INSERT starts a proposal. Review and authorization stay with the native service. |
| Draft events | Scientist intent accepts an ordered actions array. The orchestrator sends drafts through the deterministic compiler. | Vocabulary membership alone does not guarantee a given action will compile in context. |
| Compile a CLL design | [Bridge](../server/src/cll/bridge.ts#L125) lowers one ready objective to one scientist-intent action, checks revisions, compiles and verifies the result. | The only non-test caller found was the [offline fixture command](../server/scripts/cll-preview.mjs). No live chat handoff found. |

## Measured coverage

Compared the names in [scientist-intent vocabulary](../schema/scientist-intent/scientist-intent-vocabulary.yaml) with the operation map from [installedContext(false)](../server/src/cll/author.ts#L25). Counted entries with a non-null preview contract. The [loader](../server/src/cll/source.ts#L221) derives operation arguments from the same vocabulary and adds CLL constraints.

- 34 scientist-intent verbs. CLL publishes 33 for design. Only `move_labware` is absent.
- Two of the 33 have event preview contracts, `read` and `serial_dilution`. Both restrict supported fields and values. The operation named `read` describes a lab event. SELECT is a separate query feature.
- The other 31 include `add_material`. [Resolution](../server/src/cll/resolve.ts#L968) records `CLL_NO_IMPLEMENTATION` when a mapping is absent. Changing the prompt to require DESIGN would strand the reported draft.
- The public [catalog projection](../server/src/cll/author.ts#L43) reports fields and parameters without preview support. A caller cannot infer live preview availability from this list.

## Smallest useful changes, in order

1. **Separate questions from edits.** Keep direct answers and existing simple lookups available during drafts. Test that a lookup leaves draft contents, outstanding questions and repeat counters intact. A later explicit edit should resume the same draft.
2. **Expose one read-only CLL tool for richer questions.** Reuse the checked reader with host-selected, actor-authorized tables and fields. Publish the available scope and return bounded results with source revisions and completeness. Test denied fields, mixed snapshots, unsupported statements and resource limits. Record tool calls in the existing debug trace.
3. **Advertise capabilities accurately.** Derive design support, verified mapping and live host availability from the installed contracts and current session. Remove conflicting tool guidance. Keep the model free to choose prose, a read or a proposal.
4. **Require parity before retiring YAML as a model output.** Start with a single supported objective in a live preview host. Compare typed actions, events, pending inputs, provenance and rejection behavior across both paths. Extend to missing mappings and ordered multi-action drafts, including resume after reload. Keep saved YAML readable. Preserve explicit review before any write.

Avoid adding another intent classifier, a second compiler or a provider-specific prompt. Measure actual tool availability and calls separately so an unavailable tool cannot be mistaken for model preference.

## Verification

From `server/`, 108 checks passed across the following runs.

- `node_modules/.bin/vitest run src/cll --maxWorkers=2` — 74 tests.
- `node_modules/.bin/vitest run src/graph-query/ComposableEngine.test.ts --maxWorkers=2` — 25 tests.
- `node --test --test-name-pattern='round-trip|snapshot|join|SELECT|graph read|unknown|authorized' scripts/cll.test.mjs` — 9 selected tests.

Direct probes with `SELECT s.id FROM samples(@study) AS s;` returned “Expected one DESIGN or INSERT statement in cll.” from modelProposal and a validation failure from cllChat with /cll source. Neither returned data. These were local handler probes without live inference. No production writes or model comparisons were performed.

## Implementation update

The shared chat discovery path now offers `query_cll` alongside the existing lookups. The audit above describes the previous state. The [chat reader](../server/src/cll/chatRead.ts) accepts one statement per call. The model supplies just the query string. The authenticated task supplies the readable metadata and checks revisions before returning results.

| Statement | Scope |
| --- | --- |
| `SHOW TYPES;` or `DESCRIBE TYPE records;` | Chat tables, field names, result limit and example syntax |
| `SHOW COMPONENTS;` | Declared native, reserved and preview components with operation acceptance and revision |
| `SHOW OPERATIONS;` or `DESCRIBE OPERATION transfer;` | Installed design names and argument contracts |
| `SELECT r.title FROM records AS r WHERE r.kind = "study" ORDER BY r.title ASC;` | Authorized index metadata across readable records, with record ID and revision for each returned row |

Chat accepts an omitted final semicolon. Current discovery limits are 256 characters per query, three result rows, two read rounds and an 8,000-byte response budget. A partial result cannot establish absence. Narrow the filter when needed. Joins, history, record payloads and mutations remain outside this reader.

The existing stream reports query calls and their success. The task capture keeps operation metadata. Compare tool availability, actual calls, errors and answer accuracy before retiring an existing tool. The local LFM3 smoke test with synthetic data exposed a missing semicolon and an unnecessary second lookup. After the delimiter change, a run with lookup guidance returned the two requested titles in order. Qwen usage and parity for editable event drafts remain open.
