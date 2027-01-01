# DNA journey slice 2 — primers and probes on a fixed alignment

From a saved, successful MAFFT alignment, the scientist selects readable oligo
specifications or project DNA sequences and explicitly assigns primer/probe roles.
Missing sequences can be imported from FASTA within this focused view. Chemical
modifications remain on the original oligo; a primer/probe role belongs to this
comparison, not to the globally reusable DNA sequence.

The existing FormDraftService compiles the selection, endpoint and frozen source
alignment into a queued analysis run. Compilation executes no engine and makes no
canonical writes. The native review shows actual names, bases, roles, both
orientations, and scoring policy. Reject restores the previous selection. Accept
rechecks permissions, source versions and policy, saves the reviewed run, and
executes it through the existing AnalysisRunner. Retried acceptance and execution
reuse the same identities; reload never executes a run.

The existing MAFFT endpoint runs `--auto --addfragments --keeplength --mapout` on
the saved backbone, with each oligo supplied both as written (5′→3′) and as its
reverse complement. Every reference row and gap column must remain identical
(case-insensitive engine comparison); the displayed backbone is the original
saved value. The map output accounts for every query base, including insertions
removed to maintain alignment length. An incomplete map, altered backbone or
unknown output row fails visibly. Lost bases are reported and penalized, never
silently discarded from the score.

The scoring and limits are declared in `config/sequence-analysis/oligo-placement.yaml`
and frozen into the run. Scores distinguish exact bases, IUPAC compatibility,
mismatches, reference gaps, query gaps and unmapped query bases. Ambiguity follows
the existing conservative template-subset-of-query rule. Both scores and explicit
ties are shown per reference and across the selected reference set. No placement
and low scoring placements remain visible; the result is a computational
comparison and makes no claim of experimental binding or amplification.

Coordinates are 1-based inclusive. Results retain original oligo base positions
for both orientations, reference positions, fixed alignment columns and 5′/3′
orientation. The overlay uses the same horizontal alignment columns as the
backbone. Mismatches and gaps are inspectable alongside the bases, with summaries
that fit a phone.

The source alignment, selected oligo revisions, endpoint, algorithm hash, roles,
scores, map output and comparison results are saved using the existing analysis
revision/run/artifact chain. Inline and storage-backed JSON artifacts are read
with authorization and content-hash verification. A comparison URL restores the
same backbone and saved selection, even after the live oligo record changes.
Saved comparisons are discoverable from their backbone. The app-owned conversation
and unfinished composer remain available throughout import, review and results.

Acceptance evidence includes real MAFFT fragment execution; original backbone
bytes unchanged; reverse-orientation wins, palindromic ties, ambiguous bases,
indels and unmapped bases; no writes at compile or reload; stale/forbidden sources;
retry without duplicate runs; storage-backed reload; phone approval and chat.
