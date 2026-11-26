# Alignment and Region Analysis components

Stage 4 of the genomics plan, implemented 2026-11-26. Both existing owners,
`dna-alignment` and `sequence-regions`, enroll in `native-ai-v1` and leave the
baseline legacy-admission list. Their scientific writer, MAFFT runner, region
calculations, source validation and receipt authorities remain the existing native
services. No component-specific AI intent or central discussion branch is added.

## Entry and scientific sources

The Library opens an exact collection revision at the existing
`/ingestion/dna[/<project>]?collection=REV-…` route. **Start alignment review**
creates an actor-bound review of those saved members. A successful saved alignment
can also be reopened there and reviewed independently. Original intake routes,
workspace proposals, saved task identities and history remain supported.

Alignment entry accepts `collectionRef` or the declared `library` handoff.
Region entry accepts `alignmentRef` or the declared `alignmentHandoff`. Native
admission verifies referenced kinds, authorization and scientific relationships;
a correctly shaped handoff is not execution permission. Project filing remains
optional and independent of source filing. The declared alternate unfiled route
avoids inventing a project identifier.

A completed Library offers **Align reviewed collection** through the existing
journey continuation. Completed MSA similarly offers **Review alignment regions**.
Those transitions retain the original task and exact source versions. Independent
entry at `/sequences/regions/<alignmentRunId>` first displays read-only source
evidence; **Start region review** then captures the native source pins. Opening,
inspecting and reloading never submit an engine or accept an unstarted review.

## Review, execution and inspection

Alignment settings may be edited manually or proposed through
`review_alignment_settings`. Native acceptance retains the reviewed endpoint and
parameters; **Run MAFFT** is a separate action. `use_saved_alignment` explicitly
selects the displayed successful result without rerunning it. Failed/uncertain
attempts remain distinct from the selected earlier alignment.

The producing method, endpoint version/checksum and saved parameters are exposed
separately from current working settings. The native wrapper passes `strategy`
as `--auto`, `--globalpair` or `--localpair`. `maxIterations` is a maximum
refinement count passed as `--maxiterate` only for global/local pair strategies;
under automatic strategy MAFFT chooses its own algorithm/refinement and the
working iteration value is ignored. Threads and timeout belong to the configured
endpoint. Native execution rechecks its identity and preserves input residues.

Both boards offer explicit row/column inspection. Columns and source positions
are 1-based inclusive, gaps map to null, and each row retains its strand and exact
source revision. An empty row selection includes all rows. Selection highlights
and inspection windows do not trim inputs or alter a saved alignment. Native
completion verifies residues and maps against the frozen input collection.

`inspect_sequence_alignment` and `inspect_sequence_regions` bind to the displayed
sources, selection, current working values and proposal basis. They recheck source
access and freshness before and after reads. Full saved-resolution windows are
bounded at 50,000 cells per call; larger requests are explicitly refused with a
narrower-window recovery. Context projections disclose omitted residues/maps and
search response bodies and name their detail read tools. Inspection captures no
new revisions, accepts no drafts and submits no engine work.

The region owner retains explicit target/outgroup/excluded groups, exclusion
reasons, metric/denominator/weighting, gap and ambiguity policy, coverage threshold
and uncertainty definition. Native preview remains labelled working computation;
saved values and declarations retain their exact source pins. Unsupported
policies are refused. Older native alignment artifacts with an unavailable engine
contract remain usable when their coordinates can be verified; engine identity
and internal decision replay stay explicitly unknown. MAFFT's internal per-column
optimization decisions are not exposed by this wrapper and are not invented.

A shared working-edit flush registration runs before preparing an AI turn or opening a journey milestone. This
makes immediate questions use pending component edits rather than waiting for a
browser debounce timer. A failed flush blocks that turn instead of publishing an
answer about superseded settings. Historical alignment inspection stays read-only while a later native decision is pending. Queued edits also retain their original action
identity and cannot cross into a subsequent component.

## Revisions and recovery

**Revise saved alignment** starts a new native decision in the original task. An
optional exact collection revision changes its next-run inputs; the earlier
alignment remains displayed as historical evidence. Changed inputs/settings
require a new explicit run. Neither inspection selection nor a new collection
label rewrites the earlier residues, maps, regions or assay evidence.

Successful alignment revision writes a native `scientific-dependency-review`
receipt against the previous pinned run and the new run. It enumerates readable
region and downstream dependencies and retains their old evidence. The journey
can explicitly update a previous region decision using the new alignment while
preserving its manual choices for review; it does not silently remap annotations.
Existing region revisions retain their own dependency-review behavior.

If an execution result is saved but its dependency review has not finished,
read-only restoration retains that pending boundary. **Complete dependency
review** retries the same native request/receipt without another engine execution.
Restoration does not create scientific dependency receipts. Duplicate saves/runs,
lost native save acknowledgments and confirmed failures retain their existing
idempotency and explicit retry rules. Current working settings never relabel an
older producing method. Reaccepting the unchanged saved run compares its bound
scientific references and does not invalidate descendants merely because unused
working settings differed.

## Qualification

Run these component qualification commands plus the journey installation gate:

```sh
npm run qualify:component -- --id dna-alignment
npm run qualify:component -- --id sequence-regions
npm run check:journey-installation
```

The declared suites exercise generic native proposals, read-only source/coordinate
inspection, bounded windows, changed selection/settings, original-task recovery,
review rejection, duplicate acceptance and existing failure/retry behavior. The
real-engine chain is additionally gated by the configured MAFFT executable:

```sh
CL_TEST_MAFFT=/home/brad/.local/state/computable-sequence-tools/mafft-linux64/mafft.bat \
  npm --workspace server run test:run -- src/agent-runtime/SequenceAnalysisAdoption.test.ts
```

That fixture verifies Library → actual MAFFT → Regions, immutable input residues
and coordinate maps, independent typed handoff, a second explicit alignment,
preserved earlier regions, lost execution acknowledgment, read-only recovery and
explicit completion of dependency review. Deterministic pass-through and legacy
synthetic fixtures provide structural/recovery coverage, not real-engine proof.
Public database coverage, model planning, primer suitability and experimental
validation remain outside this stage. Repository typechecking retains the
pre-existing app and server diagnostics; this stage introduces no new diagnostics.

Actual Chromium qualification also covers the complete same-task Library → MSA →
Regions workflow, explicit settings review, original-task reload, independent
unfiled alignment/saved-result selection, independent region entry, and historical
board opening/focus at desktop, 390px and 320px. A second real alignment consumes
a reviewed successor collection, publishes the dependency receipt, preserves the
old run/regions and explicitly updates the dependent regions with their manual
choices retained. Scientific outputs are read back independently through the API.
The browser qualification also saves and restores a 70 KB FASTA working input.
Working-update requests retain keepalive for small metadata; larger UTF-8 bodies
use the awaited foreground transport to avoid the browser's keepalive body limit.
