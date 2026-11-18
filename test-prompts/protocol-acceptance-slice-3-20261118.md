# Protocol workbench — save and attach receipt

Date: 2026-11-18. Branch: `journey/creation-recovery`.
Starting commit: `84739f3bc88319ef5da0ee84ac0cd226ed884987` (slice 2).

## Delivered boundary

The native workbench now offers Review save, Accept and save, Reject save,
immutable revision links, and a separate Attach to run action. A registered
FormDraftService adapter compiles the saved workbench through the existing YAML
pipeline and CompilerKernel. Registered Ajv schemas, lint, actor permissions,
source versions, policy, review hash and the existing incomplete-save retry loop
govern persistence. Acceptance and attachment invoke no inference.

The save plan preserves the complete extracted family and the selected native
procedure as separate reusable protocols. Both are born draft through the
existing CandidatePromoter. The procedure references an immutable derivation
snapshot of the family. A reviewed extraction snapshot and two promotion receipts
preserve the accepted values; both protocols have immutable derivation revisions.
The family retains the full four-page source text, including conditions not
compiled into executable steps. Source context review is explicit. Editor
acceptance does not grant controlled-document approval or execute a procedure.

Rejected reviews remain rejected in draft history and cannot be accepted. Rejection
preserves native working values. An incomplete save is visible and retryable;
source replacement, native edits, new reviews and attachment are blocked until it
finishes. Concurrent duplicate acceptance creates one set of records. A new edited
procedure can reuse the accepted family without changing it. Promotion timestamps
use the existing accept-time hook; controlled clock tests verify that boundary.

Attachment sends the accepted draft tuple and the reviewed run version. The server
checks write permission, revision integrity and current workbench context, then
uses the ordinary ordered protocol-list helper and governed store update. It
appends the immutable procedure ref without changing existing refs, bindings,
graph selection, deck lock or events. Duplicate attachment is idempotent. A stale
run requires explicit reload; a conflicting existing revision pin is refused.

The run method list now displays protocols carried directly on run records as
well as legacy planned-run wrappers. Saved/attached IDs also reach the shared AI
context. Return to run activates the existing run tab and keeps the source tab.

## Live browser verification

App `http://127.0.0.1:5396`, API port 3296, Chrome viewport 1600 × 1200.
Actor `USR-BRAD`. Run `RUN-2026-11-18-run-k1ci`.
Source `VPDF-7C6C7F032B59`, the existing APExBIO K2169 vendor PDF.

The browser exercised compile → reject → compile → reload → Accept and save →
Attach to run → reload → Return to run. Review and rejection left the run, event
graph and canonical protocol set unchanged. Reload recovered the compiled review
without a POST. Saving left the run unchanged until the separate attachment action.

Saved outputs:

| Output | Record |
| --- | --- |
| Reusable family, 22 extracted steps | `PRT-family-fd67361542ccf0de28ebe4ee` |
| Family derivation revision | `REV-8E35AB8E9AE53172D10336FC96F7F56A` |
| Native edited procedure, seven steps | `PRT-procedure-e08678413113874e9992ccc8` |
| Procedure derivation revision | `REV-D20B50BEFE45AAE56D669C9CAF8B8D55` |
| Reviewed extraction snapshot | `XDR-reviewed-fe19720cf84cac27d06d571d` |

The saved procedure retains the native title “Lipid droplet assay — adherent live
microscopy”, source choices and exact seven-step draft. The source family retains
all 22 extracted steps, six question axes and the complete original text. Both
revision snapshots compare equal to their canonical protocol payloads.

The run now has two ordered protocol refs: the original Cell Seeding Protocol
remains first, followed by the new procedure with its immutable revision ref.
The run UI visibly lists both methods. The only run payload change is this appended
reference. Event graph `EVG-mwm5ffi7-3tnq` compares structurally equal before/after
and retains 87 events. There are four canonical protocols (the original two plus
family and procedure), two new revisions, two promotion receipts, and still one
physical vendor PDF.

The first browser-created promotion receipts retain their historical review-time
timestamps from before the final acceptance-time stamp adjustment. They were not
rewritten. The final hook's acceptance-time stamping is verified with an injected
clock and the interrupted-save/retry tests.

## Checks

- Server: 90 passing across 11 relevant files, including save/reject/retry,
  policy recheck, controlled-state refusal, ownership/write permissions,
  native edits, family reuse, revision storage, source acquisition/drafting,
  HTTP guards, branch compilation and existing manual protocol attachment.
- UI: 35 passing across four files, including source review acknowledgement,
  separate acceptance/attachment, stale response rejection, incomplete-save
  recovery, native editing, source navigation and direct run method lists.
- Shared journey contracts: 257 passing (242 server + 15 app).
- Typechecks: six existing server and ten existing app diagnostics, unchanged
  from the Prompt 4 baseline after normalizing source line numbers.
- Live browser: review rejection/reload, exact native save, separate pinned
  attachment/reload, both methods visible on the run, unchanged graph payload.

Evidence:
`/home/brad/.local/state/computable-prompt1b-eqrimdk1/evidence/protocol-acceptance-slice-3/`.
Includes before/after payloads, canonical records and immutable snapshots, actual
browser request bodies, screenshots, compiler responses and verification logs.

## Remaining journey work

The save-and-attach slice is complete. Prompt 6 still needs the chat/navigation
handoff that makes the newly attached procedure the active protocol in the left
pane while retaining the existing lead/order. Prompt 7 then binds actual stocks,
labware and volumes and proposes reviewed execution events. This slice generates
no execution events and makes no inferred material substitutions.
