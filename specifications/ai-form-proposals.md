# AI assistance in native forms

**Policy update 2026-11-29:** [Biologist intent and surface design](biologist-intent-and-surface-design.md)
governs confirmation. Phases 1–2 implement shared consequence policy, authoring
admission and recoverable working-analysis dispatch. GC Analysis now declares
`user-request` operations for working selections, analytical trials, cancellation
and recovery. These use the registered `performOperation` owner after server
consent/source checks; they do not create acceptance cards. Its older scientific
operations and the GC standard editor retain versioned legacy review until their
later migration. The review UI described below applies to those legacy/scientific
operations, not to ordinary presentation or unreleased trials.
Compilation, source verification and real authorization remain mandatory.

Implemented first for GC standard peak assignments and integration settings. Other components can use the same projection and review primitives with their native draft adapter; they do not need another writer or approval service.

## Component boundary

- The native owner supplies its working fields, including unsaved edits, editable schema, source identities and revisions. GC supplies the complete measured peak table and the selected reference table. Table order is explicitly distinguished from a declared elution order.
- The agent proposes an intent. A small `parameterChanges` object preserves other working settings. A bulk mapping declares the first measured peak, first reference component, count, exact source revisions and scientist instruction. The compiler expands the mapping using stable peak IDs. It never infers chemical identity from order alone.
- `FormProposal` provides shared field projection and deterministic revision of proposed values. `FormProposalProvider`, `FormProposalField` and `FormProposalActions` decorate existing controls. `ParameterForm.proposalPath` adds the same decorations to schema-driven settings forms. Proposed values remain readable and show their earlier values on demand.
- `nativeReview` in the chat policy compiles through the installed component owner. Late responses cannot overwrite newer edits. Manual changes to projected fields recompile the same draft without inference. Changing the source invalidates the pending review.
- Reject restores the original dirty working baseline, including fields that were absent before projection. Reload restores the server-owned review identity and projected values.

## Native dialogue

A pending native task uses its own discussion mode even when the surrounding editor defaults to forced event-graph drafting. Questions and observations can return prose. Requested edits use only the intent declared by the current native owner in `chat-task.yaml`; compiler fallback and unrelated execution tools are unavailable in this mode. The installed operation determines dispatch: `native-save` prepares native scientific review; consequence-based `user-request` invokes the registered working-operation owner. Both validate the declared payload. A technical write or successful engine run confers no approval.

The prompt includes the active component contract, server-owned working fields, pinned source identities and complete measured and reference tables. GC excludes unrelated protocol/execution context and projects its producing analysis run to settings, metrics, artifact references and failures instead of repeating engine logs and inline signal arrays. Saved records remain intact.

An unset agent output budget uses the configured provider’s advertised model output allowance, when available; otherwise it stays unspecified. Explicit operator limits are respected. Streaming usage is retained, and a response cut off by a provider is reported without coercing it into an event-graph draft or accepting an incomplete native proposal.

## Reviewing a proposed GC change

A pending proposal has one prominent acceptance action in the chromatogram pane. Its compact summary uses the native parameter labels and shows individual changed values, including the declared start time for regional settings. It does not repeat the whole settings document. The acceptance control stays visible while scrolling; **Edit settings** opens the full native form when needed. Receiving a proposal leaves that form collapsed, and the ordinary integration button is hidden until the proposal is accepted or rejected.

For integration proposals, **Accept and re-integrate** uses the existing reviewed-draft acceptance and explicit execution command in one scientist gesture. Preparing a review and running an accepted integration have distinct progress labels. The optional global area override is not marked as changed when both the baseline and proposed override are absent.

## Saving and running

Accept uses the existing actor-bound draft ID, revision and review hash. The existing native compiler rechecks sources, policy and the reviewed writes. Mapping source checks include the reference-library revision and producing peak-artifact revision. The native method revision records the exact assignments, measured retention times, source run/artifact, actor, evidence and explicit ordering assumption. Repeated acceptance is idempotent.

The scientist can accept all peak assignments with one save. Acceptance does not automatically verify chemical identity, approve calibration or constitute a regulated signature. AI-directed mappings start as provisional. Components declared unavailable retain an explicit reason; they are never recorded as zero concentration.

The integration proposal's explicit action is **Integrate with these settings**. That action accepts the reviewed settings and then invokes the existing native execution command. Proposing, inspecting, editing, rejecting and reloading never run an engine. Previous saved integrations and their identities remain available. Proposed names carry their source integration and cannot be displayed against another integration with coincident peak numbers.

## Extending another component

Keep its current schema, compiler adapter, writer, permissions and execution command. Declare the intent-to-field paths, publish its working values and source context, project compiled values into its native controls, and use the shared review identity for acceptance. Add a component-specific deterministic expansion only when the scientific operation requires it. Cross-field validity remains the native compiler's responsibility.

The two explicitly named Restek C20:3 isomers now have distinct reference IDs. The historical shared ID remains resolvable as isomer-unspecified; saved assignments are not rewritten to choose an isomer.

## Validation

Tests cover the real 37-component Restek reference mapped onto 35 synthetic measured peaks; explicit unavailable components; source changes and range errors; native batch acceptance and duplicate submission; manual edits and exact rejection recovery; late AI responses; preservation of integration settings; and no execution during proposal or acceptance of queued settings. Browser fixtures exercise the actual native assignment and parameter controls at desktop and phone widths without writing scientific records or creating chat messages.

Native dialogue regression tests cover the shipped forced-draft default, full measured-table context, ordinary prose and answer-tool responses, scoped native edit proposals, undeclared intents/tools, provider output allowances, streaming usage and truncation without compiler fallback. A read-only replay against the configured provider exercises an actual GC observation and a settings proposal without accepting either or writing chat messages.

## Recoverable working analysis (Phase 2)

The shared controller exposes `POST /agent/interactions/:id/operations` and
`GET /agent/interactions/:id/working-analysis`. The authenticated task/action,
stable request ID and expected working version bind mutations. Payloads cannot
supply their own actor, consent classification or policy. Read-only inspection
tools never dispatch computation.

GC Analysis accepts a versioned annotated standard and original folders or saved
measurements directly. Its owner retains an unreleased private session, prepares
source manifests/integration trials with existing GC compilers and transactions,
and invokes the existing runner. Selection, parameters, masks, provisional
matches, source fingerprints, jobs and selected results survive reopening.
Reopening reads saved state. A new explicit Analyze verifies original acquisition
bytes before cache reuse; explicit re-integration creates a new trial. Cancel and
resume are explicit requests. Unknown running attempts require reconciliation or
a new trial, rather than an implicit second execution.

Source edits invalidate only affected results. Desired job identities prevent
older completions from replacing a newer trial, even with identical parameters.
Frozen review views remain unchanged. These retained records do not publish an
annotated standard, adopt a comparison, approve calibration or record a signature.
The complete multi-sample viewer and final adoption flow are later phases.
