# CC-09: continuous planned experiment through Prompt 7

The main experiment and independent Prompt 1b branch passed on 2026-11-21.
The separate `easy1` gate remains **blocked by its missing named aliquot**;
CC-09's entire campaign and the full corpus are not certified complete.
Implementation commit: `a8c7f4397b4aaa75787adbc0bb384834f5ed614e`.

## Native browser evidence

Actual prompts 1 → 2 → 2a → 3 → 3a → 4 → 5 → 6 → 7 ran in one private run,
`RUN-cc09-PROBE2`, graph `EVG-cc09-PROBE2`, thread `cc09-PROBE2`, under actor
`USR-CC09-PROBE2`. Conversation identity remained
`CNV-895b023f1a5b1b3553533bd62f52d1307679f726fdc35a6dfedc80c37d3f4f75`.
New objectives had new controller roots in that conversation; ingredient reviews
returned to their original parent. No context reset supplied a completed graph.
Prompt 1b used its independent private run and graph.

The fixture helper installed only private users and empty runs/graphs. Source
acquisition, definitions/products, formulations, protocol reviews/attachments and
event acceptance used the ordinary native UI. Scientific records were never
repaired by a script. The saved-record audit and numerical replay are read-only.

| Stage | Persisted result |
| --- | --- |
| 1 | Existing generic 96-well definition, one backed placement; 1 event |
| 2 | Sigma D6429-500ML, NCIT:C185409; 32 × 100 uL DMEM; prefix through event 33 |
| 2a | Reviewed planned 1 mM clofibrate/DMSO formulation; 16 × 1 uL in E2:H5; 49 events |
| 3 | Named scientist-entered source density, native carrier acquisitions and 32 cell additions; 81 events |
| 3a | Saved EQP-INCUBATOR, 24 h, 37 °C, 5% CO2; 82 events |
| 4 | One aspiration and two distinct drained PBS washes in A2:H5; 85 events |
| 5–6 | Actual K2169 PDF, source/local review and attachment; graph remains at 85 events |
| 7 | One reservoir placement, premix fill and eight-channel transfer; 88 events |
| 1b | Separate A58941 product and LWO:0000132 definition, 16 × 24 addressing, one backed placement |

Prompt 3's **483 cells/uL** is an explicit synthetic operator result, not an AI
measurement or default. The saved recipe records actor, time, original run,
parameter `source_cell_density` and the attached Cell Seeding revision. Its 4 mL
batch has 2 mL trypsin/EDTA, 1.8 mL DMEM, 0.2 mL FBS and 1,932,000 calculated
cells. Each well receives 10,000/483 = 20.703933747412 uL. The acceptance manifest's
old carrier percentages were corrected to the source's 50/45/5; the canonical
prompt document was not changed.

After the planned incubation, the explicitly declared 30 h doubling assumption
yields 17,411.011265922483 adherent cells per targeted well. Aspiration and both
drained washes leave zero liquid and preserve the derived counts and provenance.
These are planned states, not executed or observed biological results.

## Sources, local method and final mixture

Acquisition used actual vendor documents and the configured inference provider.
The K2169 protocol came from
[APExBIO's PDF](https://www.apexbt.com/downloader/document/K2169/Protocol.pdf).
Fresh extraction retained 23 family steps; explicit operator choices selected
seven adherent/live-cell steps, no positive control, microscopy, the red channel
and filter sets. The Cell Seeding attachment stays first and retains its original
revision. The reviewed original assay attachment also remains pinned.

The final local method is `LPR-ef68e1cba611d89acd005855`, pinned at
`REV-7219C78A4BF8F59A2BACDE911A7D9B62`. Native review explicitly substitutes
Invitrogen A59688DJ for `mat-003-assay-buffer`, with 9.98 mL and a compatibility
assumption labelled as reviewed test planning, without claiming experimental
validation. The global source pin remains unchanged.

Native ingredient reviews saved these distinct products:

| Ingredient | Product | Contribution to final batch |
| --- | --- | --- |
| Nile Red (1000x), B8209S1 | VPR-30C80B3F84937E04 | 10 uL, 0.1% v/v |
| Hoechst 33342 (1000x), A3472S2 | VPR-EF4C2A2C1FE6FF88 | 10 uL, 0.1% v/v |
| Live Cell Imaging Solution, A59688DJ | VPR-6CCE0D6D77B07DF7 | 9980 uL, 99.8% v/v |

The two dye component catalogue numbers were checked against and ingested with
[APExBIO's official component table](https://www.apexbio.cn/red-fluorometric-lipid-droplet-assay-kit.html)
and the PDF. The reviewed values remain distinguished from extracted quotations.
Original PDF/HTML bytes, hashes and data-reference links were stored on the
configured lab storage device. Absolute dye concentrations and stock solvents
were not inferred. DMEM and trypsin used real supplier pages; blocked Sigma FBS
requests required an accessible Krackeler source and explicit native field review.
Failed grounding attempts and HTTP failures remain in the private evidence.

Specification `MSP-8241B07BAC6623985C37A49F314DF52A` and recipe
`RCP-8241B07BAC6623985C37A49F314DF52A` describe a final **10 mL** planned batch.
No physical stock preparation was attested. The reservoir definition is a clearly
labelled synthetic test design, `LW-E7C6119F61C6486CAF0FC4FA68883D58`: one well,
25,000 uL capacity and declared 72 × 18 × 25 mm interior. These are fixture
declarations, not invented manufacturer measurements. The long interior spans
the required 63 mm head width.

Prompt 7 required explicit controller-bound localization and source-selection
follow-ups; this is not a claim of autonomous one-turn LLM planning. The final
review used the saved specification and actual reservoir definition/well `1`.
A reviewed typed intent was accompanied by natural-language quantity confirmations.
The provider also produced an output-limit failure during an earlier revision;
that failure is retained, not counted as a pass.

A real acceptance exposed a defect where later events still pointed at the
reservoir definition. The app's **Run controls → Undo** restored the original
85-event prefix. After the shared binding fix, native compilation and acceptance
were repeated. There was no direct event/source edit or method-variant repair.
The final graph contains one reservoir placement and one transfer, with no orphan
well-state key. Historical failed fixture allocations are retained in the private
archive rather than passed off as successful recovery.

The final review was interrupted after composition save and before acceptance:
API restart → fresh 390 × 844 phone browser → identical task and run state →
visible Apply → native acceptance → reload with no second Apply. The controller
completed `TASK-c071ed1b-839b-4ea1-8dec-77edbe545b4d`. All 32 destinations contain
100 uL of the premix and their preserved cells; the visible reservoir has 6.8 mL.
The actual well and reservoir tooltips show the same 99.8/0.1/0.1 composition.
Every earlier event and untargeted well remains unchanged.

## Shared repairs and validation

The implementation fixes durable intake mapping restoration, separate catalogue
identities on a shared supplier page, HTML script removal while retaining product
JSON metadata, pinned local-protocol density parameters and result provenance,
count-based volume requirements, native ingredient returns inside compositions,
Apply/next-turn acknowledgement ordering and retry, conversation hydration,
saved incubation equipment identities, chat-driven native protocol attachment,
and new-vessel binding/recovery for a placement/fill/transfer batch. The vocabulary,
field paths and policies remain declarative; no prompt-specific biology was added
to production TypeScript.

Final regressions: **214 server tests in 20 files**, **46 app tests in 9 files**.
An additional 27 vocabulary contract checks pass. Their stale 32-verb assertions were updated to the already-existing 33-verb inventory; baseline and current verb names/order are identical. The actual-run Playwright read-back passed and independently replays the persisted
science, source pins, recipe, instance chains, prefix, all 32 wells and the 384-well
branch. The numerical unit replay is labelled separately from native browser proof.
Type checks retain the previously established six server multipart and ten app
RJSF/Ajv/test errors; no new type errors remain.

Private evidence is under `~/.local/state/computable-cc09-20261121/`, including
`release-server.log`, `release-app.log`, `live-readback2.log`, native SSE/write logs,
source/recipe/task snapshots, actual HTML budget checks and desktop/phone screenshots.
`app/e2e/continuous-experiment-readback.spec.ts` documents the guarded read-only
recheck. This test does not manufacture a run or automate the preceding operator
journey.

## Deployment and remaining gate

All four worktrees were fast-forwarded to the implementation commit. Web/API
health passed on :5174/:3001, :5192/:3092, :5193/:3093 and :5396/:3296.
A separate private :5193 phone smoke checked actual prompt → backed generic plate
placement → completed controller → reload without another Apply. The complete
experiment was qualified on :5174; it was not copied into user data on :5193.
Deployment and cleanup proofs are retained in the private evidence directory. The guarded archive moved 241 main-run records, nine easy1 records, eleven release-smoke records and one initial probe user, together with their private task/thread metadata. All six protected user records retain their original SHA-256 hashes. Original stored vendor document bytes were retained. The archive helper uses the application's YAML 1.2 reader so vendor HTML text cannot break its ownership/foreign-reference scan.

The read-only audit runs before archive, or against a separately restored isolated preview containing the original private snapshots. An archived fixture is not automatically reinstalled into user data.

The original `easy1.md` was also attempted in a separate empty private run.
Both requested labware records are available, but `ALQ-PR9-TEST-CLO-001` returns
404. The UI stopped at clarification; its graph still has zero events and zero
labware. This case remains `blocked_source`, and needs its original aliquot record
recovered followed by a complete native retest. No substitute aliquot or claimed
physical stock was fabricated. The original DNA wording gap and later corpus
slices remain open as before.
