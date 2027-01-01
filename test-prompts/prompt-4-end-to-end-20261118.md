# Prompt 4: aspiration, PBS washes and projected cell growth

Implemented on `journey/creation-recovery`, continuing the existing acceptance
run after Prompt 3a. The saved graph now contains **87 events**. Its previous
84 events remain byte-identical; the additions are one aspiration followed by
two distinct PBS washes.

## Operation contract

`aspirate` is a declared scientist-intent verb, mirrored in the wire schema,
types, tool schema and registry prompt. It compiles to a native aspiration
operation. Omitting volume means removing all liquid under the declarative
operation policy. An explicit volume remains explicit. No removal volume,
waste vessel, execution timestamp or schedule offset is invented.

The shorthand wash path emits one native `wash` event per cycle, each with a
distinct identity and the resolved buffer reference. The source landing zones
include the existing material hierarchy; the declared aliquot requirement and
eligibility policy still govern binding. The old explicitly configured
robot-level wash expansion remains supported. Its fabricated 100 µL fallback
has been removed.

The shared quantity grounding data recognizes `Wash 2X with PBS` as two
repetitions. It does not treat `Wash with 2X PBS` as two repetitions. A zero
wash count fails the wire schema. Native timeline rows show the buffer, scope,
conditions and proposed/saved status. Omitted subsets mean whole labware for
aspiration and wash; explicit subsets remain explicit.

## Biological projection

Retention uses the recorded **cell role and adherent growth mode**, replacing
the old material-name substring test. A liquid whose name contains “cell” is
removed; an adherent population with an arbitrary name remains. Suspension or
unknown growth mode does not gain adherent retention from its name.

The native ledger removes the liquid, its component concentrations and mixture
fractions. A drained wash leaves no PBS volume behind. Retained cell rows carry
zero liquid volume and retain their identities/count provenance.

The optional `assumedDoublingTimeHours` intent field becomes an explicit saved
`growth_assumption` on the aspiration event. The projector reads the declared
exponential doubling model and the preceding incubations after the population
was added. It records the incubation event identities and calculation inputs
in derived state. The same incubation cannot contribute growth twice on
repeated aspiration. No cell-line-specific default is supplied.

For this case, the approved assumption is 30 hours and the earlier planned
incubation is 24 hours:

```text
10,000 × 2^(24 / 30) = 17,411.011… cells per seeded well
```

The tooltip displays approximately **17,411 cells**, labelled **derived**, with
the **assumed 30-hour doubling time** and **24-hour planned incubation**. These
are planned-state estimates. No measurement, observed attachment or physical
execution is attested. Without an assumption, the recorded count is retained.
Nonquantitative durations and mixed-age additions are explicitly labelled
“Growth not modelled” rather than receiving an invented estimate.

## Shared answer lifecycle fix

The browser exposed thread-wide clarification answers contaminating later
operations. A new instruction now starts a new answer scope while preserving
all historical messages. Partial answers within the active instruction remain
deduplicated and are re-sent; an active preview revision remains a continuation.
The server also scopes content-keyed answers to the current held questions
before folding. Legacy positional-answer handling remains available when no
current content-keyed identity is present.

The current-stock-answer regression includes an older, unrelated answer and
requires three compiled events with **zero inference calls**. The client test
requires old answers to remain in history while being absent from a new
operation's request. The previous integration expectation that every new
instruction re-sent the entire thread's answers was updated to this scope.

## Browser acceptance

The exact Prompt 4 sentence was sent through the real model and compiler. It
produced the correct two-action shorthand and initially blocked because PBS
was absent. The acceptance fixture was then added through the ordinary record
API: `MAT-P4-PBS`, `MSP-P4-PBS`, and `ALQ-P4-PBS`. The concept is anchored to
[OBI:0100046, phosphate buffered saline solution](https://www.ebi.ac.uk/ols4/api/search?q=phosphate%20buffered%20saline&rows=6).
The aliquot is tagged as an unverified planning/acceptance source. No vendor,
lot, availability, concentration, recipe or stock volume is asserted.

The successful review turn explicitly included the benchmark's 30-hour growth
assumption. One model retry decorated the material name with a record ID and
received an unresolved-source diagnostic; the accepted turn also requested the
plain symbolic PBS name. This does not establish one-shot reliability for every
model draw. Choosing the offered PBS aliquot then folded deterministically
without another model call.

Before Apply, the native timeline showed three proposed operations and the
actual H5 tooltip already showed 0 µL and the derived 17,411-cell estimate.
API read-back still contained only the original 84 events. Explicit Apply
saved exactly the reviewed three operations. Reload verification established:

- The first 84 saved events are unchanged.
- Aspiration precedes two distinct, ordered PBS washes.
- All 96 wells have zero liquid volume and the new operations in their history.
- The 32 seeded wells A2–H5 contain only their retained cell population, at the
  derived count. The other 64 wells contain no materials.
- H5's actual tooltip agrees with the saved timeline and contains no removed
  DMEM, FBS, trypsin or DMSO rows.

Run `RUN-2026-11-18-run-k1ci`; graph `EVG-mwm5ffi7-3tnq`; plate
`lbw-placed-mwm5feeu-avb5sk`. Private evidence is under
`/home/brad/.local/state/computable-prompt1b-eqrimdk1/evidence/prompt4/`, including
raw model/compiler responses, source fixture records, proposed/saved graphs,
all-well states, screenshots and the served revision receipt. This acceptance
covers run design and persistence; robot execution was not exercised.

## Validation

- `npm run test:journey-contracts`: **257 passing**, including 183 declared
  argument slots across 33 verbs, shared saved-event/UI fixtures, creation
  lifecycle cases, the media-change path and client answer scope.
- Relevant server regressions: **192 passing across 18 files**.
- Broader app regressions: **190 passing, 8 failing across 55 files**. All eight
  failure names also occur on an unchanged checkout of `6e4fe3efe`, in four
  existing hydration/applied-note test files. They are not reported as passing.
- Typechecks retain the existing **6 server / 10 app diagnostics**. No new
  diagnostics; these are not globally clean typechecks. `git diff --check`
  passed.

Prompt 5 has not been started.
