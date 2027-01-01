# CC-11d — native primer/probe design and assay review

Baseline: `ef79296f63a043399df98b04e1116acc99c3e77f` (CC-11c).

The original conversation now owns qualified Primer3 design from its exact saved
region decision. A scientist chooses the target reference, region, configured
engine, design/check mode and supported constraints. Example starting settings
require explicit adoption. One native **Run design** prepares and executes the
existing AnalysisRunner; the task stays open for candidate review. Selecting an
eligible pair and readout enables one native **Save assay**. AI changes remain
proposals subject to review.

The local engine is unmodified upstream Primer3 2.6.1, source commit
`7f9f17d6012f404e83bbf0f931a4d06eb4af465b`. It was built with GCC using
`CFLAGS='-O2 -std=gnu11'`; this selects the upstream-compatible language mode
without patching the source. The full upstream `make -C src test` suite reports
`Passed all tests - [OK]`. The release example also ran. The endpoint pins the
binary SHA-256 and recursively hashed thermodynamic parameter files. Execution
uses `--default_version=2 --strict_tags -D`, retaining the reviewed input,
effective versioned defaults and raw output. Primary references:
[Primer3 manual](https://primer3.org/manual.html) and
[2.6.1 release](https://github.com/primer3-org/primer3/releases/tag/v2.6.1).

`primer3-regions-v1` supports explicit within-region or reviewed flank placement,
optional internal probe, length/Tm/GC, homopolymer, GC clamp/end stability,
self/hairpin/pair thermodynamic limits, pair Tm difference, product range,
source exclusions and reaction concentrations. The saved candidate records
evaluated, failed and unresolved criteria. Required failed/unresolved criteria
prevent acceptance. Unsupported degenerate/modified-base thermodynamics and
whole-template/off-target specificity remain explicit limits.

The adapter independently checks returned bases against the pinned reference,
reverse complements, binding windows/exclusions, GC, product endpoints and
length, internal probe placement and every original source/alignment coordinate.
Reverse-primer positions descend in the original source coordinate space.
Homologous binding-site comparisons retain exact, mismatched and unresolved
counts for supplied target/outgroup rows; they do not establish off-target
specificity. Checked supplied oligos remain `authored`; generated pairs are
`algorithm-designed`. A zero-candidate result is bounded negative evidence.

Saving pins the region set, interval, reference, run, artifact and artifact-data
revisions in an append-only candidate. Native sequences and oligos derive from
that candidate; the assay retains contextual forward/reverse/probe roles, probe
chemistry and pinned readouts. An append-only decision pins the assay, oligos
and exact supplied comparator collection. Read-back revalidates scientific
evidence and lineage. Specificity inputs are prepared pinned references;
no specificity run, wet-lab performance or universal specificity is inferred.

Server-owned source/execution receipts cannot be edited. Normal UI updates may
echo their unchanged values. Interrupted accepted preparation/save receipts
reconcile without duplicate runs. A queued run requires explicit Resume;
uncertain execution refuses a blind retry. Saved inspection neither accepts a
draft nor executes an engine. Explicit revision appends a superseding decision
under the original task, preserving previous evidence and manual work.
Annotation/chemistry-only changes reuse the design; changed scientific inputs
require explicit computation.

Verification artifacts are private under
`/home/brad/.local/state/computable-cc11d-20261122`:

- Upstream regression and example logs qualify the actual engine build.
- The selected nine-suite server regression passes 82 tests; the final design
  suites pass 19 tests after an additional negative modeled-temperature case.
  Native tests run real Primer3 and verify generated/supplied origins, exact maps,
  refusal of forged output/source scope, native chemistry/readout persistence,
  scoped original-task state, interrupted saves, queued-run recovery and revision.
- Eighteen selected app tests pass across five suites, covering page, dirty-field
  flushing, Journey Map and existing DNA alignment/tab behavior.
- The complete browser workflow passes in `browser-d223.log`. A cold 390px
  device restores the explicit reference, region, constraints, notes and readout
  after an API restart. Losing the accepted real Run response recovers the same
  succeeded run while candidate choice remains open. Independent browser checks
  verify returned source bases, reverse complements, GC, full maps, target
  comparisons and product endpoints. Losing the accepted native assay Save
  response still completes the original task with `PrimerDesignReference`.
  Desktop saved inspection shows only the chosen pair; a cold 320px device
  reopens it after another restart and saves an explicit annotation revision by
  keyboard. Old decision, chemistry, exact backbone and design-run reference
  remain unchanged. Screenshots and `scientific-readback.json` retain proof.
- Fourteen audit/coverage tests pass. The full-workflow gate still requires
  receipts from CC-11e/f; partial design evidence cannot certify the full corpus.
- Final typechecks report exactly the six existing server Fastify multipart
  errors and ten existing app RJSF/Ajv/test errors, with unchanged diagnostic
  lines and no new error.
- Cleanup archived 294 canonical disposable record versions across three actors,
  including failed preliminary fixtures, outside the indexed tree. All 375
  pre-existing scientist records remain byte-for-byte unchanged. Actor task,
  transcript and session metadata were archived; shared provider blobs remain.
- Code commit `ed7b338cc` is fast-forward integrated on main while the separate
  CC coding tree remains available. Both :5192 and :5174 APIs and frontend
  modules pass deployment checks. `primer-design` is installed and the broader
  `genomics-design` component remains uninstalled.
- Each instance has its own native `SEQEP-primer3-2-6-1-local` endpoint configured
  through the existing native endpoint operation. Live version, binary digest
  and parameter-bundle digest checks pass. This adds an endpoint to each dataset;
  no scientist dataset is copied between instances. Private
  `deployment-proof.json` verifies all 375 protected original records and all 18
  unrelated modified/untracked integration files byte-for-byte, plus 404 for
  all three disposable fixture actors after index rebuild.

The disposable browser fixture supplies synthetic source sequences and a
deterministic workspace proposal, runs actual MAFFT for the backbone, and uses
actual Primer3 for candidate computation. It does not qualify live search or
model planning. The first browser attempt caught the unchanged-receipt echo
guard mismatch before any design ran; the corrected controller regression uses
the actual shared provider update shape.

GG-07 is implemented. GG-08 and GS-09 retain the design/assay portion while
CC-11e owns actual bounded specificity adoption. Full continuous workflow and
descendant revision proof remain CC-11f. `genomics-design` stays uninstalled;
neither full CC-11 nor the full corpus is certified.
