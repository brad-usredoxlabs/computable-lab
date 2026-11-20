# Durable conversation task runtime

The conversation owns the work. A surface is an interaction requested by that
conversation; its result belongs to the pending task. The agent chooses steps,
the existing compiler validates invocations and scientific proposals, and the
runtime preserves their lifecycle. A page route does not own task identity.

## Slice 1: persistent lifecycle

An actor-owned conversation identity points to an existing AI thread binding.
It is independent of the page currently displayed. Attachment to the same
binding reuses the identity; supplying that identity on another page or device
loads the same state. The transcript remains in AiThreadStore. Runtime state
lives under AI_THREADS_ROOT/_tasks/{actor}/{conversationId}.json, outside the
scientific record catalog. Legacy threads/checkpoints remain readable.

The state retains the original verbatim request, structured intent, original
working context, ordered actions, pending surface/input, editable review values,
native review reference, and action results. One task and one action are active
at a time in this first slice. Completed and cancelled work remains inspectable.
Statuses and permitted transitions are declared in config/agent/task-runtime.yaml.

Each command carries an idempotency key and expected state revision. The server
serializes across processes with the existing file lock and atomically replaces
the single state document, including its command receipts. Identical retries
return the current state without reapplying; reused keys with different commands
and stale writers get 409. Missing or corrupt state never adopts another thread.
The requesting actor is resolved through the shared identity service.

Results are typed observations, not browser claims that a scientific operation
executed. A selection references readable records at verified revisions. A saved
result must reference this action's linked native review; the server verifies
the draft's actor, revision, hash and accepted status, and copies its stored
result. Rejected, merely compiled, or incomplete reviews cannot claim success.
Cancellation and failures are retained as outcomes available to the agent.

Recording a result and consuming it are separate durable transitions. A restart
after recording leaves the task ready to continue. Consumption preserves the
observation in history and advances to active. A cancellation leaves prior saved
records untouched. Runtime commands never accept drafts, mutate scientific
records, call inference, execute capabilities, or navigate the browser.
Action requests are validated against the existing capability and surface
registries as declarations; persistence does not authorize dispatch or projection.
Execution remains governed by the existing compiler and dispatch boundary.

## HTTP contract

- POST /api/agent/conversations with {binding}: attach to a stable conversation.
- GET /api/agent/conversations/:conversationId: restore the actor's state.
- POST /api/agent/conversations/:conversationId/commands: submit a versioned
  start-task, set-intent, request-action, update-action, record-result,
  consume-result, complete-task, or cancel-task command.

All structural validation uses the registered agent-task-runtime YAML schema
through the existing Ajv validator. Command responses include state and replayed.
The workspace's last-writer-wins tab snapshot is not an authority for task state.

## Delivery boundary and next slice

This slice ships the durable runtime and server API with real storage, identity,
registry and native-review checks. Slice 2 connects the chat orchestrator and
material surfaces: persist the pending action before projection, submit native
acceptance receipts, and continue the original task. Until then material pages
still use their existing return path. Cross-device browser attachment, automatic
agent continuation, and migration of existing in-flight tasks belong to that
integration; the storage/API recovery contract is established here.

Required checks: restart before/after result consumption, no transcript copying,
exact original context and edited values, actor isolation, traversal and corrupt
state refusal, racing updates from separate instances/processes, duplicate and
conflicting retries, unknown declarations, stale/unaccepted/wrong-review results,
and zero catalog or event-graph changes during task transitions.

## Verification — slice 1

The selected runtime, HTTP, thread/checkpoint, workspace-session, journey lifecycle,
and native draft suites pass 103 tests. The runtime tests exercise a real native
compile/accept and verify that only its accepted result can complete a linked
action. Task transitions leave the scientific record catalog unchanged.

A separate-process check races two independent Node processes against the same
state file: one update succeeds and the stale writer receives 409. Subsequent
fresh processes restore an unconsumed result and reuse its original command
receipt. Original selected wells remain intact. Private logs and receipts are
under ~/.local/state/computable-agent-runtime-20261119/.

Server type checking retains the six existing Fastify multipart typing errors;
there are no new type errors in this slice.

Deployed the API on :5174, :5192, :5193 and :5396; all four health checks pass.
An isolated live HTTP exercise on :5193 verified resolved identity, restoration
of edited working values, result recording/consumption, duplicate-result replay,
stale-device refusal, and completion. Fingerprints of the existing Bezafibrate
material/product and both scientist runs/event graphs were unchanged. No inference
or scientific acceptance was invoked. The isolated test state was archived in
the private verification directory and removed from live task storage. This is
API verification; browser integration remains slice 2.
