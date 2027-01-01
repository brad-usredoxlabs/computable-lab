# Composable graph queries — Phase 7 release qualification

Status: implemented and qualified on 2026-12-03. Code: `421dc7022`. All three lanes promoted through GC admission to workflow admission.

The [implementation plan](composable-graph-query-implementation-plan-20261203.md)
now has a reproducible query campaign, independently controlled version-2
admission, and a read-only live-lane probe. This phase adds no scientist-facing
confirmation or scientific Save operation.

## Admission and rollback

[The installed policy](../config/agent/query-rollout.yaml) and its
[Ajv schema](../schema/query/query-rollout.schema.yaml) own the admitted feature,
component versions, node kinds, relations and operators. Deployment configuration
can narrow the installed policy:

```yaml
graphQueries:
  featureVersion: graph-queries-v2
  stage: gc-read-only
```

`gc-read-only` admits GC standard/sample/report source chains through HTTP, MCP,
and GC review/analysis components at versions 1.0.0 and 1.1.0. Protocol records
can be GC context; protocol native tools are not admitted at this stage.
`workflow-read-only` adds the installed protocol/sequence native components,
canonical knowledge roles/evidence and bounded paths. The installed default is
workflow admission to preserve Phase 4–6 compatibility; deployments explicitly
start with GC admission. These gates never grant source permissions.

For rollback, set `graphQueries.stage: disabled` or
`graphQueries.readerEnabled: false` in the lane's actual configuration and restart
its existing managed API service. An optional `graphQueries.operators` allowlist
can withdraw individual operators. An unknown feature version is unavailable;
invalid stage/operator/authority fields fail Ajv configuration validation.
There is no fallback to version 1, another query meaning, or a current source.

The source reader's separate `provenanceRetrieval` policy stays enabled. Rollback
preserves original request capture, private query outcomes (including failed
queries), exact citations, retained tasks, scientific records and legacy query
endpoints. Current component and operator admission is rechecked after retaining
the read, so withdrawal during a query withholds its rows. Derived indexes can be
rebuilt through their existing owners; rollback needs no scientific data rewrite,
Git-history reset or deletion of working state.

## Reproduction and scope

[The query campaign](../config/agent/query-qualification.yaml) extends the existing
source campaign rather than introducing another executor or validator:

```sh
node /path/to/tsx/dist/cli.mjs scripts/provenance/qualify.ts \
  --manifest config/agent/query-qualification.yaml \
  --output /new/private/evidence-directory \
  --baseline /previous/query-baseline-directory
```

The runner records exact commands, source revision, per-file SHA256 fingerprints,
fixture scope, logs and measured results. Source changes invalidate qualification.
Baseline comparison rejects mismatched corpora/scopes and missing or nonfinite
latencies. The original sources-v1 campaign remains compatible.

The campaign qualifies:

- A real disposable GC acquisition/integration/frozen-review/Save fixture with
  an explicit solvent-front exclusion request, one annotated standard, three
  sample integrations and a saved report. The query pins the saved report
  version; retained earlier report snapshots remain distinct history. Actual
  HTTP, SDK MCP and both native GC tools return equivalent bindings and proofs.
  An absent optional request remains null. Synthetic instrument data are test
  evidence, not biological certification.
- Exact protocol input versions and passage reopening after edits; same-item
  context-role/assertion/claim/evidence/measurement joins; chemical-only and
  negative contexts do not become positive controls. The same contextual query
  runs through HTTP, MCP, protocol and sequence native tools.
- Actor-private requests, shared results, current revocation, stale generations,
  cancellation, duplicate witnesses, distinct counts, unavailable inheritance,
  incomplete negative answers, planner fidelity and untrusted source text.
- Actual Find, contextual query, result table and evidence dialogs at 1440,
  390 and 320 pixels: keyboard use, scrolling, pagination, filtering, selection,
  optional values/units, refinement, reload, cancellation and preservation of a
  mounted parent editor's unsaved value. This is the actual component workflow
  over real readers, not an exhaustive replay of every production editor.
- Full `initializeApp` startup on isolated embedded Git with the installed actor
  resolver, HTTP query/planning routes, GC/workflow admission and v2-only rollback.
  Live scientific repositories are never used as disposable startup fixtures.

This remains recorded-relationship and admitted lexical-passage search. It does
not add embeddings, arbitrary Markdown-root indexing, invented inheritance,
wall-clock reconstruction of an entire repository, or a claim that every legacy
document has complete provenance.

## Measurements

The stable-source campaign passed **43 server suites / 295 tests**, **12 browser
unit suites / 73 tests**, and both actual browser campaigns. The exact source
fingerprint is `ff8398a652798fc28136aa9bed02c1bed1df764cfb2003afeb256a7688bda871`
across 5,035 declared input files. The [committed evidence](evidence/composable-query-phase7-20261203/qualification.json)
contains commands, scope, timings, baseline and all 14 acceptance-case mappings;
[artifact hashes](evidence/composable-query-phase7-20261203/artifacts.json) cover the
private raw logs, source manifest and screenshots.

| Measurement | Pre-admission baseline | Qualified candidate |
| --- | ---: | ---: |
| Small join, cold / warm | 661.9 / 191.1 ms | 979.9 / 248.2 ms |
| Scoped 96-branch join, cold / warm | 186.3 / 176.7 ms | 245.7 / 357.9 ms |
| Committed fixture index catch-up | 398.8 ms | 607.7 ms |
| Offline planning | 135.7 ms | 222.0 ms |
| Three-way fan-out refusal | 368.2 ms | 745.6 ms |
| RSS / heap deltas | 12.0 / 66.2 MiB | 39.0 / 81.1 MiB |

Cold, warm and catch-up ratios are 1.48×, 1.87× and 1.52×, within the declared
10× release comparison limit. These are observed campaign timings, not isolated
admission-overhead estimates. Small/scoped output sizes remain 16,025 / 3,769
bytes. The measured binding high-water is 108. Cold+warm source-read counts remain
996 / 888, with zero numeric-artifact body reads. The unscoped 96-branch read
refused in 375.5 ms. Measured queries made zero canonical creates, updates,
deletes or scientific commits.

The transaction inventory check passes: 2,025 files scanned, with the new policy
reads and evidence-only probe writes assigned explicit owners; canonical writer
counts do not increase. Server `tsc --noEmit` still reports the same six existing
Fastify multipart declaration errors, with no new phase-7 errors. This is not a
claim of a clean repository-wide type-check.

The baseline uses the Phase 6 executor before admission changes. Small topology:
8 branches leading to one shared terminal. High fan-out: 96 branches, with an
explicit branch anchor for the complete read. The unscoped 96-branch version
exceeds the complete-evidence output budget and must return `budget-exceeded` /
`narrow-scope`; it cannot present a partial answer as an exact count. A connected
three-way fan-out also exercises bounded refusal. Both large-artifact campaigns
include 500,000-point numeric fixtures.

“Cold” is the first dataset query after building indexes, not process startup.
Warm reads use the same source generation. Query time includes private read
history; planning is measured separately with the offline compiler, without a
model call. Binding high-water measurements include projected source facts as
well as join work. Memory figures are process deltas, not sampled peak RSS.
The catch-up measurement includes one explicitly identified fixture edit and
its committed metadata/passage/graph propagation; that edit is outside the
read-only query write counters.

## Lane ownership and rollout

All three lanes passed GC admission and then workflow admission. Main and lane 2
were clean and fast-forwarded from `0277c4d84`; 5192 uses the qualified controller
checkout. Actual runtime YAML files retain their other settings, with private
0600 backups named `*.before-query-phase7-421dc7022` next to each configuration.
The [live evidence](evidence/composable-query-phase7-20261203/live.json) records
source/configuration/data owners and every admitted-stage probe. No lane remains
unpromoted.

| UI | GC stage | Workflow stage | Live Find | Scientific branch unchanged |
| --- | --- | --- | --- | --- |
| 5174 | Passed; real saved GC standard | Passed; same exact standard | Passed | `478c1fe38379a681f315efa2efa0d11e6614d6f7` |
| 5192 | Passed; selected protocol | Passed; exact protocol reopening | Passed | `30a78617a12ff66d27c9dfcfeda12f044513d19f` |
| 5193 | Passed; selected protocol | Passed; exact protocol reopening | Passed | `810a8a33817c3417dffce72af0aab7622024e725` |

Each bounded source probe returned one complete authorized binding and reopened
its exact source version. Separate actual deployed `/find` checks submitted
“Find protocols,” displayed a result table and found no query approval controls.
On 5174, broad discovery correctly displayed incomplete coverage and a lower
bound; the scoped GC source probes were complete. This does not certify complete
legacy-corpus discovery. All scientific branch heads stayed unchanged across
startup, staged promotion and live browser/API reads. No live scientific Save,
integration, model inference or recovery import was issued.

The first 5174 health probe reached the frontend while the API was rebuilding
its 2,670-record index. It was recorded as not ready, then repeated successfully
after startup completed (about 90 seconds); it is not counted as a successful
first attempt. The other lanes started sooner. This startup time is separate
from measured query latency.

Before promotion, the actual managed services were rechecked:

| UI | API | Source checkout | Actual configuration | Scientific repository |
| --- | --- | --- | --- | --- |
| 5174 | 3001 | `computable-lab-integration` / main | `~/.local/state/computable-runtime/5174.yaml` | `~/.computable-lab/repos/main.git` |
| 5192 | 3192 | `computable-lab-cc` / cc/conversation-controller | `~/.local/state/computable-runtime/5192-cc.yaml` | `~/.local/state/computable-cc-5192/data/repos/main.git` |
| 5193 | 3093 | `computable-lab-lane-2` / cl/integration-2 | `~/.local/state/computable-5193/preview.yaml` | `~/.local/state/computable-5193/preview-data/repos/main.git` |

Scientific heads are `refs/heads/main`; the bare repositories' symbolic `HEAD`
is not uniformly configured. Source checkouts must advance without merging lane
data. The stale pinned publication script and port-killing `start-app.sh` are
not deployment owners. Restart the verified `computable-PORT-api.service` /
`computable-PORT-web.service` units, preserving their actual source/config/data
settings. Do not regenerate runtime configuration from a stale checkout.

[The live probe](../scripts/queries/smoke-live.mts) accepts explicit URL, actor,
small metadata kind/identity, expected stage, source checkout, scientific Git
repository and new evidence directory. It checks actual identity, health, source
and query admission, a bounded binding, exact-version reopening and offline
planning, then compares the scientific branch before/after. Its only writes are
new private local evidence and the server's existing private read history. It
never dispatches a model, recovery import, scientific Save or integration.

Raw logs and screenshots remain in the local private evidence directory.
Committed evidence is a compact manifest/measurement record without live prompt
text, credentials or laboratory payloads.
