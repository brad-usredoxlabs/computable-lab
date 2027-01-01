# Prompt 6 — protocol handoff receipt

Date: 2026-11-18. Branch: `journey/creation-recovery`.
Starting commit: `4d39d1d0671bae25218c392ccb43236529334fdd`.

## Delivered behavior

“Attach the protocol to the run and return us to the event editor” now produces
the existing native workstate review. Accept attaches the accepted procedure if
needed and opens the existing run tab with that procedure selected in the left
pane. Reject leaves the run and workspace unchanged. Native Return to run and
method-selection controls use the same persistent selection. The source tab stays
open, and reload retains the selected procedure.

The typed intent accepts an attached protocol ID or a saved source-review ID.
The server derives the saved procedure and immutable revision from that review.
The workbench also publishes its accepted scope through a configuration-declared
context binding captured with the requesting turn. The compiler resolves an
omitted selection only for that run and registered run surfaces. Missing or stale
acceptance, conflicting pins, unavailable records and permissions block the plan.

Attachment uses the ordinary ordered-ref helper through governed staged updates
in FormDraftService. Compilation has no backing writes. Accept rechecks the
review hash, dependencies, policy and permissions, then uses optimistic store
updates. Interrupted saves retain their reviewed identity and offer Retry save;
only the exact reviewed before/after payloads permit a retry. Other adapters
remain create-only unless explicitly configured otherwise.

The run protocol view checks attachment membership, source access and revision
integrity. A pinned procedure loads its frozen steps and resources instead of a
newer head. Pinned navigation is read-only. Switching methods clears stale
selection state, and obsolete responses cannot overwrite the new selection.
Selection does not reorder methods, bind materials or generate events.

## Live browser verification

App: `http://127.0.0.1:5396`, API port 3296. Actor: `USR-BRAD`.
Run: `RUN-2026-11-18-run-k1ci`. Chrome viewport: 1600 × 1200.

Verified native Return to run and the exact Prompt 6 chat request through compile,
native review and Accept. Also verified Reject, switching to Cell Seeding and
back, retained source tab, and browser reload. The selected procedure is
`PRT-procedure-e08678413113874e9992ccc8`, “Lipid droplet assay — adherent live
microscopy”, with seven steps pinned to
`REV-D20B50BEFE45AAE56D669C9CAF8B8D55`. The Accept request contains only the draft
ID, revision and review hash; acceptance makes no inference call.

This live run already carried the saved procedure from slice 3. The entire run
payload compares equal before/after this idempotent handoff. Cell Seeding remains
the lead method, followed by the pinned lipid procedure. Event graph
`EVG-mwm5ffi7-3tnq` also compares structurally equal and retains 87 events. The
store still has four canonical protocols, two immutable revisions, two promotion
receipts and one physical vendor PDF. Fresh attachment and interrupted attachment
recovery are exercised separately against the real store in integration tests.

The active inference profile `1017` had no explicit output budget and hit the
legacy 4,096-token fallback during the first live attempt. Its budget is now
65,536, matching the other configured profiles. The provider, model
`deepseek/deepseek-v4.1-flash-1017` and credentials are unchanged. This is a local
runtime configuration change, outside the repository.

## Checks and evidence

- Server: 89 passing across 11 relevant files, including actual-store attachment,
  replay/concurrency, rejection, stale source/run, permissions, interrupted-save
  retry, frozen revisions, context binding and default staging restrictions.
- UI: 143 passing across 12 relevant files; the final loader/navigation check also
  passes all 19 tests after the final loader adjustment.
- Shared journey contracts: 257 passing (242 server + 15 app).
- Typechecks retain the six existing server and ten existing app diagnostics;
  normalized comparison with the Prompt 4 baseline adds none.
- `git diff --check` passes.

Local evidence directory:
`/home/brad/.local/state/computable-prompt1b-eqrimdk1/evidence/prompt6-protocol-handoff/`.
It includes the screenshot, captured compile/Accept requests, rejection and reload
proofs, before/after payloads, verified protocol view, invariant summary and test
logs. No credentials are included.

The next journey is Prompt 7: review the staining mixture and buffer substitution,
resolve actual stocks/vendor products, prepare the reservoir and review the
eight-channel transfers. Prompt 6 does not create those materials or events.
