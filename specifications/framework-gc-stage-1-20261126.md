# Shared Component Discovery and Completion Stage 1

Stage 1 of the [Framework and GC Component Completion Plan](framework-and-gc-completion-plan.md) implements read-only discovery and readiness contracts. It introduces no controller transition, native acceptance, scientific writer or runner.

## Implemented contracts

`discovery.continuation.version: 1` declares reusable values using existing adapter output names, registered value schemas and accepted receipt paths. It binds those ports to a declared destination's existing inputs. The consumer declares required entry inputs, and a component without destinations declares its terminal boundary. Schema bounds limit a declaration to 16 output ports and eight destinations. Installation validates port/schema compatibility and native inspection methods without reading scientific records or constructing native owners.

The source native owner implements `verifyReusableOutput`; the consumer implements `inspectEntry`. Both return observed source revisions through existing native readers. Typed readiness failures distinguish missing, stale, forbidden, incompatible and unavailable inputs. Native compatibility is checked after structural port compatibility. Unavailable destinations remain visible, and a failed latest receipt does not silently select an older output.

Permission checks share one ACL snapshot within an inspection and rebuild it for later verification. This avoids per-source policy scans while retaining revocation checks; no authorization snapshot is persisted or cached across requests.

The controller's `lifecycle` snapshot separates pending review, verified accepted outputs and receipts, reusable completion availability, execution and workflow position. A saved output can be available while the producer remains pending for further edits. Consumed actions do not retain a pending-review claim. An explicit `continuationContext(conversationId, {taskId, actionId})` read can inspect a consumed producer without reopening it or changing the current owner. Historical viewed position remains null rather than being inferred from the active task.

The shared model projection retains authoritative lifecycle facts even when an owner-defined projection omits them. Native dialogue receives the current component plus compact metadata for declared adjacent components. Detailed destination contracts and completion/readiness evidence are available through `inspect_component_continuation`. The runtime rechecks sources, access, declarations and lifecycle state before returning inspection details or accepting an answer as current. Existing native proposal checks still distinguish scientific edits from presentation-only selections.

Continuation declarations and their input/value schemas have a deterministic lifecycle contract hash. This read-only facet does not invalidate existing scientific composition plans. Shared component qualification includes the generic continuation tests, prompt-grounding tests and the GC confirmation/completion fixture.

## GC adoption in this stage

GC Standard Review declares its annotated-standard reference as a reusable output and GC Analysis as the multi-sample destination. The two accepted native shapes, `annotatedStandardRef` and `completion.annotatedStandardRef`, resolve to the same port. Only matching actor/task-bound accepted native receipts and verified annotated-standard lineage establish availability; copied working results do not.

GC's native readiness inspection reads the accepted standard, frozen source metadata, ordinary ACLs and recorded revisions. Mutable method labels do not replace the frozen standard. The inspection does not hash all acquisition/artifact bytes; existing native selection and use retain those checks. This limit is included in AI evidence. Readiness is not an identity-confidence promotion, calibration or execution authorization.

Both readiness and discovery report `executionAuthorized: false`. `transitionSupported: false` explicitly records the Stage 2 boundary. The scientist's saved standard can now be represented correctly without claiming the multi-sample surface has been opened. GC Standard Review remains a legacy admission exception until Stage 3.

## Verification scope

- The generic producer/consumer fixture uses real accepted receipt records, registered schemas, source ACL/revision checks and native verification hooks. It covers combined/standalone results, an open producer with no pending review, forged working results, malformed/cross-task receipts, all failure states, native incompatibility and unavailable consumers. Inspection leaves records and task data unchanged.
- Prompt tests retain saved completion through an incomplete owner projection, expose only declared neighbors, preserve unavailable diagnostics, and compare warm/ordinary system prompts byte for byte. No model-driven writer or execution bridge is invoked.
- The GC fixture saves 36 confirmations through native acceptance, reads their published standard from an open review, inspects destination readiness, revokes source access, explicitly finishes through the standalone operation, and reads the consumed producer's exact output. Readiness/inspection cause no scientific writes or integration attempts.
- Existing native GC inspection, stale-proposal, rejected-review and presentation-only update tests cover interaction with the new shared verifier. Catalogue, installation, native proposal, qualification and composition suites retain their existing boundaries.

These are deterministic contract, native-owner and model-stub tests. They do not certify real-instrument integration quality, a live-model transition, a new browser workflow or the complete standard-to-report journey. Controller navigation, complete component adoption and whole-journey/scaffold enforcement remain Stages 2–5.

The server type check retains six existing Fastify multipart declaration errors in unrelated HTTP handlers/routes. This stage introduces no additional type errors. No app code or integration engine algorithm changes are part of Stage 1.
