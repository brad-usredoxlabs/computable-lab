# Phase 6 validation

Phase 6 adds server-owned workflow selection and retained-contract recovery,
shared experience qualification, and scoped DNA alignment consent adoption.
`scientist-first-analysis-phase-6-rollout.md` documents the operational controls
and compatibility boundaries.

## Automated contracts

Validation uses the real schema corpus and native owners. The exercised contracts
cover new-action pins, rollback, authenticated read-only lookup, unversioned
sessions without rewriting, pending legacy workspace receipts crossing a default
change, rejected retired wizard operations on evidence-first owners, and current
protected-run rules on both DNA versions.

The working-analysis/finalization/standard/transaction group passed 61 tests.
The final version/recovery group passed 41 tests (one existing real-MAFFT test
requires `CL_TEST_MAFFT` and remains opt-in). Legacy native review tests passed
in their explicit compatibility configuration. An earlier broad run exposed
stale fixtures and assertions; the affected suites were corrected and rerun.
The changes retain their scientific assertions: the continuation test rereads
its source before comparing the full record, catalogue expectations include the
working-data reader, and the 36-assignment fixtures have enough time for real
native validation.

The UI suite passed 139 tests, with subsequent focused runs covering the added
workflow-availability and delayed-evidence cases. The delayed-read regression was
first observed failing, then passed after successful evidence reads stopped
clearing protected-operation errors. Other fixes verified by these campaigns are
ordinary Save without a transient review dialog, Escape dismissal through the
shared menu, and rejection of an invalid streamed workspace proposal.

Both package typechecks retain their previously identified baseline failures:
six server multipart Fastify typings and ten app RJSF/React, combobox-test and
Ajv-import errors. No new Phase 6 type errors are accepted.

## Browser and numerical evidence

Release evidence is generated against a frozen `gc-evidence-first` journey plan.
The browser campaign and its sources must have the same fingerprint at the start
and end. The ordinary, regulated, strict and standard campaigns use real decoding,
Python integration, native transactions and browser controls in disposable data.
The shared release verifier requires their actual experience observations.
A passing manifest alone is rejected.

The regulated case starts with ten files, adds two older source files, changes
settings, excludes a peak, exercises bulk selection by keyboard and undo, and
saves the frozen analysis after a dropped response. The two extra files have
actual earlier filesystem modification dates in the fixture. Their acquisition
date is not inferred from those timestamps. Raw evidence remains visible under
the named strict integration rule; that operation starts no engine until the
rule is deliberately removed in the disposable fixture.

Reports retain separate trace/table/completion/Save timings, actual confirmation
counts, exact matrix and export checks, cached reload without execution, and Git
publication counts. Retrying a lost Save response may recover the original
receipt locally or send an idempotent request. Both paths require one publication
in total and one final report.

The standard case checks one scientific confirmation, exact native metadata
readback and a continuation that carries the saved standard reference. It does
not claim a separate standard-report export. Separate Python peak-integration
truth fixtures passed 43 tests, with one optional configured-venv check skipped; these do not certify compound identity,
calibration, concentration or instrument performance. DNA coverage is policy
adoption, not a claim that real MAFFT was qualified by this change.

## Frozen campaign result

The real Chromium campaign passed all four scenarios and the release verifier
accepted 12/12 required cases and their recorded experience observations.
Contract fingerprint: `afb878c91c79bfe5983ce35dba84bb915e292019d7b83330ce205f7808aa7345`.

| Scenario | First trace | Useful sample/peak table | Initial analytical completion | Save | Confirmations |
| --- | --- | --- | --- | --- | --- |
| regulated | 10.6 s | 36.2 s | 242.3 s | 73.8 s | 1 |
| ordinary | 8.6 s | 30.6 s | 42.5 s | 30.5 s | 0 |
| strict | 7.7 s | 32.4 s | 44.6 s | 35.5 s | 1 |
| standard | 6.3 s | 24.9 s | 22.9 s | 15.8 s | 1 |

These are timings under concurrent disposable campaigns, not production latency
promises. Save includes preparing the frozen decision, native validation, the
applicable automated review gesture and receipt recovery. The ten-sample case
then adds two older files and re-integrates one sample. Its Save published once;
the idempotent retry published zero times. Ordinary and strict final Saves each
published once, with no engine run during Save, reload or export.

Retained evidence:

- `/tmp/gc-phase6-qualified-plan.json`
- `/tmp/gc-phase6-qualified-campaign/gc-evidence-first-biologist-first-GC-campaign-chromium/` (reports, observations and screenshots)
- `/tmp/gc-phase6-qualified-receipt/receipt.json` (copied, hashed browser proof)
- `/tmp/gc-phase6-qualification-result.json` (current-source and experience verification)
- `/tmp/phase6-version-release.log`, `/tmp/phase6-owner-reopen.log`, `/tmp/phase6-final-contracts.log`
- `/tmp/phase6-final-legacy.log`, `/tmp/phase6-final-compat-context.log`, `/tmp/phase6-all-app.log`, `/tmp/phase6-routing-final.log`
- `/tmp/phase6-python-science.log`

The final targeted version suite passed 41 tests, the owner-reopening checks
passed 15 tests, and the final contract checks passed 18 tests. These groups
overlap; their counts are not additive. The legacy/context reruns passed all
previously failing assertions. One real-MAFFT execution test and one optional
configured-Python-environment test remain outside this release's executed scope.

## Application rollout

Implementation commit: `9fa573f97`. The main integration checkout and lane 2
were fast-forwarded to the qualified implementation. The managed API services
for `:5174` and `:5193` were restarted; `:5192` uses the development checkout.
The main service's existing library-index rebuild made its cold startup slow.

Read-only live browser smoke checks passed on `:5174`, `:5192` and `:5193`:
all three workflow selectors return `evidence-v2`, the real application renders
the analyzer and its primary action at desktop and 390px widths, no page errors
or horizontal overflow occur, and opening the pages submits no engine or Save
request. Each lane used a readable existing run; no scientific adoption was made
in live data. Evidence: `/tmp/gc-phase6-lane-smoke/report.json` and screenshots
in that directory.

Writer inventory regeneration/check passed with 1,967 scanned files and 359
files containing recorded sites. `git diff --check` passed. The qualification
verifier independently accepted the current contract fingerprint and all 12
required browser cases with their observed experience proofs.
