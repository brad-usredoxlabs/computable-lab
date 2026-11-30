# Scientist-first analysis Phase 2 — implementation and validation

Implemented 2026-11-29 on `cc/conversation-controller`, starting at `cc6b699e4`.
The implementation plan is [here](scientist-first-analysis-implementation-plan-20261129.md).
This qualifies shared admission, source integrity and operational recovery. The
integration fixtures are synthetic; this is not chromatographic method validation
or qualification of the future graphical analyzer.

## Delivered boundary

Pure workspace entry compiles registered targets, verifies source access and
projects tabs without an acceptance draft. The controller buffers streamed
workspace proposals until it knows their consequence: ordinary presentation opens
directly; scientific protocol bindings retain their existing review path.
Opening another native owner retains unsaved values and pending review. The client
applies a projection once, retains existing tab state and respects saved-source
inspection.

GC Analysis has separately declared working update, Analyze, cancel and resume
operations. Native chat and HTTP use the same registered admission and current
server-owned consent decision. The HTTP client provides matching operation and
recovery transports. Payloads cannot supply their own actor or approval.

The recoverable session retains source fingerprints, the exact annotated standard,
sample membership, parameters, exclusions, provisional matches, selected results,
job/request identities and frozen review views. Input versions are separate from
background checkpoints. Original folder intake and integration use existing GC
helpers, transaction preparation and the existing runner. No saved collection or
accepted workspace is required. Existing scientific inputs remain read-only;
working copies are unreleased and excluded from ordinary saved-source pickers.
Legacy scientific operations reject working evidence, including nested sample
references. Creator ownership uses the existing ACL service.

Requested analysis reuses valid successful results, checks original bytes before
cache reuse and invalidates only affected selections. Explicit fresh trials keep
prior useful results until success. Desired job identities prevent older results
from replacing newer trials, including trials with identical parameters. Frozen
review values remain unchanged. Configured concurrency bounds work per server
process. Cancellation reaches the runner's child process and cancels queued runs.

A retry retains its request identity and input. Preparation and completion units
recover without a second engine execution, including an uncertain/lost completion
acknowledgement. An unresolved running attempt remains interrupted and requires
reconciliation or an explicit new trial; it is never blindly re-executed. Merely
opening/restoring a session does not start computation.

The old GC form UI remains a legacy path. The complete select → visual analyzer →
scientific Save workflow is still Phases 3–6. Exceptional named pre-run policy
rules refuse direct execution with their actual reason and decision; these
operations cannot treat a browser flag or an ordinary receipt as their signoff.

## Targeted verification

| Area | Evidence |
| --- | --- |
| Working-analysis HTTP, native chat, source checks and recovery | All 13 cases in `server/src/agent-runtime/WorkingAnalysis.test.ts` passed across the full campaign and focused reruns after final changes. Original-folder tests run the real decoder/Python integration. |
| Shared consequence policy and native dispatch contracts | 32 `OperationConsent` cases and 3 `NativeProposal` cases passed. |
| Existing controller and GC task/collection compatibility | 35 cases passed across `AgentTaskRuntime`, `InteractionContract`, `GcTaskService`, `GcAnalysisTaskService` and `GcSampleCollectionTask`. |
| Native observations, source inspection, saved-standard continuation and orchestrator | 49 cases passed across `ChatTaskService`, `GcModernComponent`, `NativeGcInspection` and `AgentOrchestrator.nativeDialogue`. |
| Existing workspace compiler and runner | 21 `workstateCompile` cases and 5 `analysisRunner` integration cases passed. |
| Client recovery and session tabs | 21 `AgentTaskProvider` cases plus `gcAnalysisTab` passed. |
| Writer audit | New session/wrapper writers have explicit reviewed boundaries; the transaction inventory was regenerated and checked. |

The recovery tests cover concurrent requests, duplicate/lost responses, version
changes before queueing, late results, immutable frozen views, bounded concurrency,
cancellation, source-record changes, revoked ACLs, changed acquisition bytes and
reopening through a fresh controller. They also check that no scientific draft,
collection, comparison or source mutation is created by exploratory analysis.
An older scratch-study test now checks the run's actual payload/content revision;
creating an unrelated study legitimately advances the repository generation.

## Existing failures and limits

Server typecheck retains the six existing multipart declaration errors
(`FastifyRequest.parts/file`). App typecheck retains existing RJSF/React typing,
reference-widget fixture and missing Ajv test-import errors. Comparison against
compiler inputs from `cc6b699e4` found no new production diagnostics; the added
client fixture's pane-mode type was corrected before final verification.

Broader checks found the existing `ProtocolHandoffTask` fixture failing during
`ProtocolWorkbenchDrafting.run`, before workspace entry, and the
`workstateComposeRules` assertion forbidding `run-design` while the shipped prompt
already contains it. Both failures were reproduced in a separate, clean worktree
at `cc6b699e4`; that disposable worktree was removed. These checks are not reported
as passing. Scientific binding requests still bypass automatic presentation;
this phase does not claim to repair or qualify the broken source-authoring fixture.

No active lab policy selection, live records or deployed application lane was
changed during implementation.
