# CC-11a capability and scientific contract audit — 2026-11-22

Baseline: `5e851ccd13217324237104fc732f6af986c613e9`, branch
`cc/conversation-controller`. This receipt covers audit/schema/coverage work,
not an implemented controller genomics workflow or new engine qualification.
No scientist records were changed, no engines were executed, and no services
were restarted. Unit-test record harnesses use disposable repositories.

## Delivered contract

`specifications/cc11-genomics-contract.md` defines eight scientific requirements,
native owners, input/output/completion handoffs, coordinate conventions, revision
dependencies and the shared simplified UI/Journey Map contract.
`specifications/cc11-genomics-audit.yaml` inventories eight components, twelve
action declarations, thirteen open gaps and fourteen planned acceptance scenarios
assigned to CC-11b–f/CC-16. Its strict schema and conformance tests distinguish
audit completion from scientific/browser workflow completion. The corpus ledger
links this audit, preserves its original source gap and leaves both controller
cases unimplemented/unverified. The existing CC-10 and Journey Map receipts are
also reconciled into the prompt-file inventory; they are not new genomics proof.
The protocol audit's stale PG-08 anchor is reconciled to the already shipped
CC-13 Analyzed projection and its existing receipt. PG-08 remains open for the
full lifecycle evidence; this slice adds no protocol implementation or proof.

The native oligo comparison and BLASTn/virtual PCR execution paths exist and are
reusable. Conservation save is schema-declared without a native dispatch case;
its planner does not persist records. Saving supplied oligo bases/assays does
not implement primer/probe design. Both controller adapters stay uninstalled.

## Source discovery

Located the longer vignette in section 6 of
`/mnt/vast/home/brad/git/computable-lab/.hermes/plans/2026-11-16-journey-architecture-map-and-integration-next-steps.md`,
alongside `specifications/oligo-placement.md` and upstream
`specifications/project-sequence-alignment.md`. SHA-256 fingerprints are recorded
in the audit. Tracked path inventories of the six known checkouts and a bounded
NAS test-prompts inventory did not locate the separately mentioned original DNA
utterance/`journey-architect.md`. The existing corpus gap remains blocked.

The architecture map's conservation wiring commits
`eaeb112d09a790ad80e15c905b8e55ded7646c16` and
`7453abef4a8a4beb836da2191d5ec42695ea86b5` are unavailable to `git cat-file`
in the current repository; referenced lane reports are absent. GG-03 requires
reconciliation before new persistence work.

## Scientific witnesses

Synthetic calls to `computeConservationIntervals` and
`alignmentRowsFromSnapshot` demonstrate gaps; these are observations to fix,
not approved scientific behavior or tests that define desirable algorithms.
The fixture uses rows `AAAA` and `AATA`, each with map `[1,2,3,4]`, region
`1..4`, sequence-count weighting, zero coverage threshold, count-as-mismatch
gaps and partial-match ambiguity handling. Its declared numerator is “columns
where every row has the identical base”.

| Probe | Observation at baseline |
| --- | --- |
| All-identical-column fraction | Independent count is 3/4 = 0.75; helper reports pooled modal agreement 0.875 under that method name. |
| Metric denominator declaration | Source copies `metric.denominator` into the result; algorithm does not dispatch by that choice. |
| Arbitrary uncertainty method | Changing the method name still returns `sqrt(0.875 * 0.125 / 8)` = 0.11692679333668567. |
| Imputation | Schema admits `impute`; computation has no imputation branch or explicit unsupported-method refusal. |
| Coordinate convention | Requesting `zero_based` retains source start/end 1 and 4, merely changing the label. |
| Malformed snapshot | Row `AAAA` with short fractional map `[1.5]` is accepted by the snapshot reader. |
| Non-integer region | Region start 1.5 is accepted by the pure compute, returning a number and unresolved source endpoints. |

The existing conservation test fixture itself describes a jackknife method while
asserting the Bernoulli-expression result. Conservation's schema label
`taxon_discrimination` adds no target/outgroup comparison to the pooled compute.
Planner record identity excludes immutable artifact revision and coordinate maps.
GG-04–06 require supported-method enforcement, independent numeric tests, strict
source-map validation and actual group discrimination before adoption.

Local diagnostic script/output:
`/home/brad/.local/state/computable-cc11a-20261122/conservation-probes.mts` and
`conservation-probes.json`. No private/live records are inputs to these probes.

## Verification

- Native server baseline: 57 passed, 4 skipped, 3 failed across nine suites.
  The four skips are opt-in real MAFFT/BLASTn tests. All three failures are in
  `sequenceRoutes.test.ts`: its oligo-order fixture lacks the blob-storage
  dependency (`ArtifactBlobStore.resolveDevice`, `defaultDeviceId` undefined).
  Eight suites pass; the audit introduces no change to those owners or fixtures.
- Native UI baseline: 10 passed across `OligoComparison.test.tsx` and
  `nativeDraft.test.ts`.
- Audit/coverage validation: 14 passed across `GenomicsAdoptionAudit.test.ts`,
  `CorpusCoverage.test.ts` and `ProtocolLifecycleAudit.test.ts`. This includes
  negative verification-state checks, current code/schema anchors, native action
  dispatch, record layers, requirement/gap/scenario coverage, acceptance-source
  fingerprints and the full prompt-file inventory. The first run exposed three
  incorrect new source anchors and the stale PG-08 metadata anchor; all are
  corrected and the complete conformance run passes.
- Server typecheck: the same six existing Fastify multipart typing errors
  (`parts`/`file`) remain in AI handlers and `sequenceRoutes.ts`. No error is
  reported in either changed test file. No app code changed in this slice.

Commands and exact suite paths are in the audit's `checks`. Local logs are in
`/home/brad/.local/state/computable-cc11a-20261122/`. No new browser, full-workflow,
live-endpoint or wet-lab validation is claimed. The next implementation is
CC-11b, governed by GS-01–03 and GS-12/13; full CC-11 remains open.
