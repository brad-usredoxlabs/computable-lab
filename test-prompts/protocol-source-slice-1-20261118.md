# Protocol source workbench — slice 1 acceptance

Verified 2026-11-18 on `journey/creation-recovery`, app
`http://127.0.0.1:5396`, API `3296`, with the actual `USR-BRAD` actor.
The implementation builds on `708efd36a`. Final served revision and browser
evidence are recorded under:

`/home/brad/.local/state/computable-prompt1b-eqrimdk1/evidence/protocol-source-slice-1/`

## Delivered boundary

Run chat proposes a registered protocol workbench. The workspace-action
compiler binds an omitted target to the current run through registry data,
then resolves and authorizes that record. The shared workstate compiler
projects a native Accept/Reject proposal containing the original run and its
workbench. The browser stays on the run until Accept. Immediate navigation
cannot bypass the declared review requirement.

The workbench retains the original run, offers search and upload as alternative
source choices, previews the stored document and text, and keeps the shared AI
pane alongside the source. Continue to extraction opens the existing review
surface with the original run in its route and durable tab identity.

Acquisition stores an actor/run-scoped checkpoint, a source request and a
content-addressed document reference. Reload only reads that checkpoint.
Concurrent retries join one operation; completed requests replay their saved
result. A retry after interruption checks for an already stored document before
downloading. Upload checkpoints retain a hash rather than another copy of the
uploaded bytes. Blocked downloads retain their provenance for browser download
and upload. Source acquisition does not run protocol-candidate extraction.

## Browser evidence

- Original run: `RUN-2026-11-18-run-k1ci`; graph: `EVG-mwm5ffi7-3tnq`.
- Chat produced a compiled, accept-able proposal. Accept opened the workbench
  alongside the original run.
- The exact Prompt 5 entry, **“Take us to protocol ingestion”**, also produced
  the workbench proposal. The registry scoped the generic ingestion door to
  the current run; accepting it restored the already saved source.
- Searched `Nile Red Neutral Lipids Mammalian Adherent Cells` and selected the
  actual APExBIO **Red Fluorometric Lipid Droplet Assay Kit**, Cat. K2169.
  The corpus spells the domain `abexbt.com`; the returned source is
  [the vendor PDF](https://www.apexbt.com/downloader/document/K2169/Protocol.pdf).
- Saved source: `VPDF-7C6C7F032B59`, a four-page PDF. The browser displayed the
  stored PDF and its extracted source text.
- Held the acquisition response after the server saved it, then reloaded
  before the browser received that response. The same source reappeared with
  **one acquisition POST** and **one vendor-document record**.
- The workbench AI correctly identified the selected source and original run
  from the posted source context. It performed no extraction or edits.
- Continue opened the existing extraction review. Returning to the workbench,
  reloading the workspace strip and reopening the review retained the original
  run parameter. Return to run and reopening the workbench also succeeded.
- Run and graph payload hashes are unchanged from the initial snapshot. The
  graph still has **87 saved events**. Candidate and extraction-draft record
  counts remain **zero**; the protocol record count and the two pre-existing
  protocol IDs are unchanged.

See `interruption-reload.json`, `record-counts.json`, `run-preservation.json`,
`review-context-reload.json`, `workbench-chat.txt` and `workbench-final.png` in
the evidence directory.

## Automated verification

- **180 server tests passed** across 13 relevant suites: scoped navigation,
  compilation/acceptance, source acquisition, HTTP authorization, source-only
  download, upload identity, retries, restart recovery and registry admission.
- **118 app tests passed** across 10 suites: shared review flow, source UI,
  upload and blocked-source recovery, reload, URL/session codecs, extraction
  handoff and existing ingestion behavior.
- **257 shared journey checks passed** (`node scripts/test-journey-contracts.mjs`).
- Type checking still reports the **same six server and ten app diagnostics**
  as the Prompt 4 baseline; normalized diagnostic lists match exactly. No new
  type errors remain. Full logs are in the evidence directory.
- `git diff --check` passes.

New behavior was exercised with failing tests before its implementation,
including implicit scope binding, distinct run/workbench tabs, ambiguous active
targets and URL restoration. Recovery tests use the real schema, lint and record
store harness; HTTP tests exercise the existing authorization service.

## Remaining slices

This completes source acquisition. It does **not** complete Prompt 5.
Continue currently opens the existing extraction review; the redesigned
extraction/branch-choice flow and native protocol draft are slice 2. Protocol
acceptance/recovery and attachment to the original run remain later work.

Live verification used the vendor PDF path. Local upload and blocked-download
recovery were verified in automated tests. A process restart before any durable
document exists can require another download; recovery never invents a missing
document or treats a source preview as an accepted protocol.
