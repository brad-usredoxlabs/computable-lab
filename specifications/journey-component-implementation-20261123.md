# Journey component implementation — JCC-01–05

Implementation baseline: `e083ffd1f`. Contract and initial projection: `044c6fc7e`; native evidence guard and historical GC inspection: `c8b24aa52`.

The shared framework is implemented through the existing capability, interaction, drafting and surface authorities. Versioned presentation declarations and a shared board manifest describe GC and genomics. Registered server readers return schema-validated facts through a bounded, actor-authorized context. Canonical mutation, revision capture, policy minting, direct repository access and storage writes are refused in that context. Permission snapshots last for one request only.

Scientific completion, execution, input freshness and current/viewed position remain separate. A declaration cannot promote position or draft state into saved scientific evidence: native verification is a mandatory gate. Unknown draft counts are null. GC retains its selected successful integration when a newer attempt fails; identities bind to that integration and peak artifact. Historical GC inspection verifies immutable input snapshots and output ownership, while new saves/runs retain strict current-source checks. Genomics retains the original task, child branches, accepted history, later unfinished fields and exact selective descendant updates.

The authenticated, no-store `/api/journey/views/:definition` endpoint supplies native boards. Task responses optionally embed the same genomics projection with `?journey=1`, and native genomic chat context consumes it. Required installations fail startup when broken; optional components remain explicitly unavailable with reasons. Installation grants neither readiness nor authorization. Client registration/anchor checks run before an app build, and browser tests verify rendered opening/focus.

GC split refusals have readable contextual recovery and expandable technical diagnostics. Removing a refused split and running again remains explicit. Other native errors retain their own messages. Existing routes and scientific record identities are preserved; no record migration or legacy route retirement is performed.

`npm run scaffold:journey-component -- --id <id> --out <new-directory>` emits 13 files: schema/lint/UI templates, adapter/drafting fragments, native/board skeletons, context and journey declarations, shared conformance bindings, a contract checklist and an initially failing acceptance test. It refuses overwrite and never installs the generated component. Qualification demonstrates initial failure and then real sequence compile/accept, duplicate acceptance and read-only native read-back in a temporary repository. Scientific domain semantics and recovery still require their native implementation and qualification.

`npm run check:journey-installation` validates required registrations. `npm run test:journey-components` runs the shared conformance suites and the native domain owners. See [the authoring manual](journey-component-authoring.md) and [the contract](journey-component-contract.md).

## Qualification

Private evidence is retained under `/home/brad/.local/state/computable-jcc-20261123/`:

- `browser-genomics.log`: the full original-task Chromium proof passed in 11.4 minutes using actual MAFFT 7.526, Primer3 2.6.1, BLAST 2.17.0 and native virtual PCR. It covers desktop/390px/320px, retained search/selection, real source/result read-backs, lost execution/save responses, restarts, historical inspection, earlier revision during later unfinished work and selective assay/specificity updates. Provider inputs and initial workspace proposal are deterministic fixtures; live public search/model planning are not certified.
- `final-genomics-projection.json`: the final guarded facts schema and optional task embedding read back the completed ten-milestone history after the browser proof. No scientific records were written by that inspection.
- `browser-gc.log`: desktop, 390px and cold 320px opening/focus passed, including an API restart. The fixture used a copy of the real archived acquisition and actual native integration. A split chosen from a measured gap produced `SPLIT_OUTSIDE_PEAK`. The successful 28-peak integration and one explicitly provisional test identity remain available alongside the failed attempt. This does not qualify the entire standard or calibrate quantities.
- GC fixture generation used the integration tree's existing, uncommitted split-capable implementation. Those scientific algorithm/schema edits were preserved and were not included in JCC commits. The shared journey behavior was browser-tested on :5192. Source copies and native artifacts remain retained with the fixture archive; original acquisition bytes were not altered.
- `release-server.log`: 37 native/controller/math checks passed with actual Primer3/BLAST/PCR, alongside the focused installation, HTTP, schema, scaffold and GC history suites. `release-app.log`: 142 sequence, Journey Map, hook and GC UI checks passed. `merged-gc-ui.log`: 18 combined integration-tree UI checks passed, preserving the newer split/name-carry behavior.
- `typecheck-comparison.json`: six existing server multipart errors and ten existing app RJSF/Ajv/test errors remain; this slice adds none.
- `cleanup-proof.json`: 943 fixture canonical records for four disposable actors were archived outside the live catalogue, and all 391 preexisting :5192 record hashes remain unchanged. The fixture tasks and threads were archived too.

The integration worktree's unrelated edits remain uncommitted. The two overlapping GC files were merged explicitly to retain their preexisting behavior plus the JCC changes; all other preexisting edits remain byte-for-byte unchanged. The existing memo became the adopted contract through the requested update. Separate coding worktrees remain available.

## Deployment and final conformance

Implementation commit `93ad877d6` is fast-forwarded into integration `main`, with the separate coding branches retained. Both `:5174` and `:5192` restarted successfully and serve the shared projection, NativeJourneyMap, guarded read hook and GC recovery UI. Component discovery reports the enrolled GC and genomics components installed. All four configured sequence engines inspected ready on both instances.

`npm run test:journey-components` passed **69 server tests** and **142 UI tests**, including real MAFFT/Primer3/BLAST/PCR when configured. `conformance-command.log` records the complete command. Installation validation also passes independently and is wired into the app prebuild check.

`deployment-proof.json` verifies unchanged hashes for **995 preexisting :5174 records** and **391 preexisting :5192 records**, all four disposable actors absent from the live catalogue, 16 non-overlapping preexisting GC files byte-for-byte preserved, and the two explicitly combined GC files unchanged through deployment. The GC changes remain uncommitted in the integration tree. The original memo is now the tracked adopted contract. Source artifacts and original acquisition bytes remain retained; there is no record migration or full-corpus certification claim. The CC-16 wording gap remains separate.
