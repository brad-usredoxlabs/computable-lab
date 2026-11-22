# CC-11c — native conservation and discriminatory regions

CC-11c adopts region review under the original conversation task. The full
CC-11 design/specificity workflow remains open; CC-11d is the next domain slice.
Baseline: `3ace915de28e93fbf653f8c82cc70432bafff1d3` (CC-11b).

The scientist opens an accepted `sequence-regions` workspace proposal, sees the
pinned alignment, supplies the biological question, target/outgroup/excluded
rows, supported calculation and minimum coverage, then chooses integer alignment
columns. One Save commits reviewed native records. Advanced policies stay
collapsed; AI changes are inspectable/rejectable. The shared Journey Map shows
question/groups, selected regions, saved regions and retained search branches.
Unfinished choices and notes restore from server task state across devices.

`SequenceService` now dispatches `save_conservation_intervals` through the
existing native FormDraft/revision/authorization owners. Declaration, interval,
region-set, retained-search and dependency-review kinds use the shared append-only
store policy. Native results pin producing run, alignment artifact revision/hash,
source row revisions, declaration/group identity and complete per-base source
maps. Each nucleotide is verified against the pinned source; null gaps, reverse
orientation and discontinuous source segments remain explicit. Read-back
recomputes the evidence rather than trusting a UI success flag.

The registered `conservation-regions-v1` implementation distinguishes exact
identical-column fraction, pooled modal weighted base mass and
`max_b p_target(b)*(1-p_outgroup(b))` separation. IUPAC partial matching distributes
uniform mass over each possibility set. Unique-taxon weighting requires explicit
NCBITaxon assignments. Gap, denominator and coverage policies are enforced.
Missing outgroup observations, all-gap spans and below-threshold regions remain
unresolved. `column_standard_error_v1` describes observed scorable column
variation; fewer than two columns is unresolved. No jackknife, biological
replication, experimental performance or primer suitability is implied. Arbitrary
metric/denominator labels, unsupported imputation and coordinate relabelling are
refused. See `specifications/cc11-genomics-contract.md` for exact scope.

Saved inspection performs no write. Explicit revision appends a region decision
under the same task, retaining previous results and manual notes. Exact readable
structured revision dependencies produce an append-only needs-review record;
no downstream design/chemistry is overwritten or recomputed. Display-name-only
changes reuse scientific intervals. Dependency discovery has a declared bounded
source-list capability, applies ordinary read authorization, tracks exact reads
for native acceptance re-evaluation and refuses a partial scan.

Source acquisition reuses the existing nucleotide search tool. Native search
review freezes query/filters, raw provider response/hash, accession versions,
reported or unknown total and truncation. The objective retains selected,
rejected-with-reason and unreviewed candidates. New accessions require import
and a new alignment before selection. Search and Save recovery reconcile existing
accepted scoped receipts; reads never accept an unfinished draft.

Both historical architecture-map objects (`eaeb112d09a790ad80e15c905b8e55ded7646c16`
and `7453abef4a8a4beb836da2191d5ec42695ea86b5`) were checked and unavailable in
all-ref history. Earlier service RED acceptance tests were recovered from
`6c975ffaf`; current declaration/compute/snapshot/planner helpers were reused
and corrected. No unavailable implementation was assumed or cherry-picked.

Verification artifacts are private under
`/home/brad/.local/state/computable-cc11c-20261122`:

- 110 selected server tests pass across twelve native science, policy and recovery suites, covering independent numeric
  fixtures, unsupported policies/maps, actual native persistence/read-back,
  append-only protection, source drift/actor checks, precise dependency review,
  native task Save/search interruption recovery, scoped staging, installed
  components and full human-reviewed policy re-evaluation.
- 46 selected app tests pass across seven suites, including the new page/hook/map
  and existing DNA alignment, oligo task/comparison and URL-session behavior.
- The final native region suite passes nine tests, including three additional
  source-base/bounds/reverse tests beyond the earlier six, plus duplicate
  dependency merging and canonical-source authority/revocation checks.
- Fourteen audit/coverage tests pass. Full-workflow certification requires
  adoption receipts from every remaining CC-11d–f owner; closing metadata alone
  cannot certify it.
- Typechecks retain the six baseline server Fastify multipart errors and ten
  baseline app errors; no new error remains.
- `browser-c224.log` and final `browser-c226.log` each report a complete passing real-backbone workflow
  (about three minutes). It restores unfinished choices on a cold 390px device after an
  API restart, loses an accepted retained-search response, reviews candidate
  selection/rejection, loses an accepted region Save response, verifies native
  statistics/maps/search decisions and opens a read-only desktop result. A cold
  320px device then inspects the saved checkpoint, explicitly revises the range
  and saves by keyboard after another API restart. Exact descendant review
  includes the linked native oligo, excludes unrelated work, and preserves
  original results, modified chemistry, notes and backbone bytes. Screenshots
  and durable `scientific-readback.json` retain the evidence.
- Earlier browser attempts caught accessible select labels, a helper working
  directory error and mismatched canonical/revision read authority. These were
  corrected; the source-authority regression also proves revoked parent access
  is refused. The NCBI tool now retains its returned accession version alongside
  its existing accession field; task snapshots use the observed version and
  correct taxon field. These fixes have native/tool regression coverage.
- `browser-c225.log` timed out at the test's 45-second response wait during a
  valid native save. The app completed it; independent
  `c225-after-slow-response-readback.json` verifies both saved checkpoints and
  exactly two affected revisions. The test wait was raised to 120 seconds,
  accumulated fixtures were archived, and the complete C226 rerun passed.
  This timeout is not counted as a passing browser run.

Browser source navigation and nucleotide search responses are explicit
synthetic fixtures. The search helper calls the actual scoped native search
owner and FormDraft review; it does not qualify live NCBI availability or model
planning. The backbone runs real MAFFT. A manually authored synthetic descendant
supplies an explicit native region reference solely to test precise dependency
review; it is not an algorithm-designed oligo. CC-11d still needs a qualified
actual design algorithm and CC-11e still needs bounded specificity adoption.

GG-03–06 and GS-04–07 are verified for the bounded CC-11c contract.
Disposable actors, task/session metadata and 438 canonical fixture record versions
across six actors are archived outside the indexed data tree. Cleanup
passes verified all 375 pre-existing scientist records byte-for-byte;
shared provider content is retained. Delivery is installed on :5192 and :5174 while preserving separate coding trees
and existing datasets. The private `deployment-proof.json` verifies healthy APIs,
loaded frontend modules, `sequence-regions` installed and `genomics-design`
uninstalled on both instances. All six fixture actors return 404 after index
rebuild. Integration’s 18 unrelated modified/untracked files are preserved
byte-for-byte. No scientist dataset is copied between instances.
GG-08/10/13 retain bounded region/search evidence but remain open for the full
candidate/assay/specificity chain. `genomics-design` stays uninstalled. Neither
full CC-11 nor the full corpus is certified.
