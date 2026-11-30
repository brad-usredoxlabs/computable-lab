# Phase 3: multi-sample GC visual analyzer

The active GC Analysis path is **choose standard and samples → Analyze → inspect
one overlaid chromatogram and its tables**. Every sample has a distinct color;
the standard has a dark dashed trace. This implements the user's overlay
refinement to the accepted scientist-first plan.

Selection accepts reviewed standards, saved acquisitions and original acquisition
folders. An unannotated original standard can be inspected as a provisional
reference. Analyze opens the viewer without an AI round trip, workspace approval,
collection-save card or peak checklist. Available original signals are displayed
while missing integrations run.

The plot has a shared retention-time axis, linked zoom, measured peak selection,
legend visibility/isolation and optional display-only height normalization and
shifts. Raw pA is the default. The measured compound-by-sample table shares sample
colors and links values to actual peaks. Missing and ambiguous correspondences
stay unknown, suggested matches stay provisional, and co-eluting groups retain
combined-area semantics. Display changes never modify measured retention times,
areas or matching windows. Metric choices, labels, units and the working default
come from the existing comparison policy; the saved view retains that descriptor
alongside its numbers.

Row checkboxes, all/none controls and row/header three-dot menus expose optional
settings, exclusions and re-integration after the data is visible. Adding files
runs only the additions in the same workspace. Parameter changes preserve earlier
useful results with an explicit previous-result label; undo retains the previous
working configuration. Changing a source clears incompatible previous evidence.

## Save boundary

The viewer's Save freezes a numerical **working view** in the actor's
private unreleased session. The server verifies the displayed evidence hash and
current input version, and retains the matrix, provisional matches, exclusions,
configuration and artifact provenance. It never writes a scientific report,
calibration or signature. Saving this view is not scientific adoption or evidence
of human review. The exact-value scientific Save/signoff path remains Phase 5;
GC Standard Review is still Phase 4. Historical scientific records keep their
existing readers and explicit inspection routes.

## Real execution and reliability

The new evidence endpoint reads original acquisition files and the existing
runner's actual `peak_table` and `signal_plus_baseline` manifests. Its min/max
display envelope retains extrema and measured peak apices; rendering samples
never feed integration or numeric calculations. Zoom requests account for each
trace's display shift without changing its measured RT.

The ten-sample campaign exposed repository-head collisions between preparation
and background checkpoints. Preparation now queues independently of the bounded
engine pool, without holding a Git lock or record transaction during acquisition
reads. Short checkpoints retry only a definitely rolled-back conflict, retaining
their stable operation identity and repeating source/version checks. Engine
execution and committed/uncertain outcomes are never blindly retried.

Profiling also found repeated YAML parsing in the ordinary record-list read path.
`RecordParser` now has a bounded cache of decoded content keyed by exact source
bytes and path. Each caller receives an independent clone. It caches no record
existence, ACL decision, validation decision or repository revision, so current
reads and source/permission checks retain their authority.

## Qualification

The reproducible native campaign is `server/src/analysis/GcVisualAnalysis.test.ts`.
It uses twelve synthetic binary acquisitions, real storage/Git/native routes,
the actual decoder and Python runner, and exact output-manifest identities. It
checks ten integrations, two additions without replacing earlier results,
exclusions without computation/evidence deletion, one selective rerun, saved
numeric evidence and absence of new scientific drafts/collections/reports. The saved reference in this campaign is an explicitly synthetic mathematical
fixture. A separate case integrates an original unannotated reference through the
real decoder and runner.

Run the browser campaign with:

```sh
npx tsx scripts/gc/qualify-visual.ts --output /new/evidence/directory
```

It opens the production analyzer and AgentTaskProvider through a disposable Vite
harness and real native/storage routes. It selects ten original folders, displays
raw data before completion, adds two files, checks one plot and twelve unique
sample colors, excludes a compound, changes one sample's settings, re-integrates,
normalizes the display, saves the working view and reloads without changing the
selected integrations. Its output includes a screenshot and JSON report. This
qualifies the analyzer/controller boundary, not the complete production AppShell,
chromatographic method performance or the later regulated scientific Save.

Targeted verification passed across these suites and the focused reruns after
final changes:

| Area | Passed cases |
| --- | --- |
| Real GC visual campaign and consequence policy | 3 + 32 |
| Working owner, source/ACL drift, cancellation and recovery | 13 |
| Existing runner, checkpoint decisions, comparison math and journey installation | 5 + 13 + 8 + 4 |
| Parser cache, record store, real-Git transactions, parser identity and evidence round trips | 2 + 49 + 25 + 1 + 1 |
| Reviewed transaction writer inventory | 5 |
| Active analyzer/overlay, folder picker, task provider and historical page/routing protection | 45 client cases |

The default browser campaign passed with ten initial samples, two additions,
thirteen engine jobs including the selective rerun, one plot, twelve distinct
sample colors, working Save, reload and no page errors. Raw sample traces were
visible before completion (7.6 seconds in this disposable campaign; not a production
latency benchmark). A follow-up after layout refinement passed with four samples,
including desktop and 390/320px checks without whole-page horizontal overflow.
Reports/screenshots are in `/tmp/gc-phase3-browser-5` and
`/tmp/gc-phase3-browser-final`. The script defaults to ten initial samples;
`--samples 2` is the shorter layout qualification.

Two test assertions were corrected: an existing comparison test hashed repository
head metadata after saving unrelated drafts/comparisons instead of the unchanged
scientific run payloads (the failure was reproduced at clean baseline `b154b5f8e`);
the new selective-rerun test assumed completion order put sample zero first. Both
now compare the actual scientific identities/payloads and exclude the rerun sample
by ID. Earlier failed campaigns are not reported as passing.

Server typecheck still reports the six baseline multipart declaration errors.
App typecheck still reports the ten baseline RJSF/React, reference-widget fixture
and missing Ajv import diagnostics. No new diagnostics were observed. The parser
cache does not weaken source/version or authorization checks; changed bytes,
caller isolation and existing transaction/permission behavior are covered above.
The transaction writer inventory is regenerated and checked after the final code.

No live laboratory records, active lab policy or deployed
application lane are changed by the disposable campaigns.
