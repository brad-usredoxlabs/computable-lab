# Protocol workbench — extraction and native drafting receipt

Date: 2026-11-18. Branch: `journey/creation-recovery`. Builds on slice 1
(`113ba095e51aea23c206bff2de3a6be383214560`).

## Implemented boundary

The run-scoped source workbench continues into explicit source extraction,
source-backed questions, a complete family of the extracted steps, and an editable
native protocol draft for the selected procedure. Candidate and extraction-draft
records are staging artifacts. No canonical protocol, protocol revision, run
attachment or event-graph write is performed by this slice.

Source quotation/page checks and ordinary registered Ajv schemas guard extraction.
The extraction recipe can correct invalid output within its declared three-attempt
budget. Both extraction and semantic drafting use the existing configured model;
streaming retains the client's existing idle timeout. Native intent schemas are
included in the semantic prompt. Invalid or truncated output is refused before
the relevant derived-record write.

Overlapping branch axes filter steps conjunctively. Questions for an excluded
procedure disappear; unanswered relevant choices never acquire biological defaults.
Changing choices reprojects the saved family without inference. The native editor
displays that new projection rather than retaining the preceding branch's content.
Native edits validate and save in the checkpoint, survive reload, and do not alter
the source family. Changing procedure choices clearly explains that saved edits
will be replaced by a fresh family projection.

## Live browser exercise

App: `http://127.0.0.1:5396`, API port 3296, viewport 1600 × 1200.
Run: `RUN-2026-11-18-run-k1ci`. Graph: `EVG-mwm5ffi7-3tnq`.

Source: the existing four-page APExBIO K2169 Red Fluorometric Lipid Droplet
Assay Kit PDF, `VPDF-7C6C7F032B59`, downloaded in slice 1 from
<https://www.apexbt.com/downloader/document/K2169/Protocol.pdf>.

Active staged extraction: `CAN-source-72b4e9e30fc6d9a6566248e0`.
Full staged family: `XDR-workbench-c1325aba22faf2d4f8f6ae17`.
The family retains 22 extracted steps and six source question axes.

The browser selected adherent cells, skipped positive control and fixation,
selected fluorescence microscopy and the source's green FITC filter option.
Five applicable questions remain; the suspension-only detection question is hidden.
The selected native draft contains seven steps:

1. Prepare staining solution.
2. Seed adherent cells and treat with the chosen drug.
3. Stain adherent cells.
4. Wash adherent cells.
5. Detect by fluorescence microscopy.
6. Read Nile Red with the FITC filter.
7. Read Hoechst 33342 with the DAPI filter.

The source-derived resource lists omit fixation reagent, optional oleic acid,
centrifugation and flow-cytometry equipment for this branch. Source quotations and
page buttons remain inspectable.

Switching fixation on produced eight visible native steps, including the source
fixation instruction; switching it off restored seven. The three browser requests
were all `choose` operations. The full family remained unchanged. The title was
edited in the actual native editor to “Lipid droplet assay — adherent live
microscopy”, saved, and verified after a full reload. Reload only reads saved
state and does not invoke extraction or semantic drafting.

The extraction did not turn the PDF's introductory conditional harvest paragraph
into an executable step. The new general quotation-coverage view surfaces that
paragraph on page 2, alongside other unrepresented source context. There are 16
review passages for this document. This is visible review work, not a claim that
every PDF condition has been compiled. Acceptance and additional procedure
variants must account for that context.

## Preserved state and validation

Before/after run and graph payloads compare structurally equal. The graph retains
all 87 events. There is still one physical vendor PDF and the same two canonical
protocols. Two candidate/family generations remain as staged extraction history;
the earlier generation was retained rather than silently deleted.

- Focused server checks: 55 passing across extraction, projection, checkpoint
  recovery, HTTP authorization/schema/stale guards, semantic family, branch
  resolution and protocol branch compilation.
- Workbench UI checks: 14 passing, including source acquisition continuation,
  native editing, evidence anchors, stale state and a later edit arriving before
  an earlier save response.
- Shared journey contract suites: 257 passing (242 + 15).
- Typechecking: the same six existing server and ten existing app diagnostics as
  the Prompt 4 baseline, with no new diagnostics after normalizing line numbers.
- Live checks: native title save/reload, visible fixed/live branch switching,
  saved family reuse, source context retention, and unchanged run/graph payloads.

Evidence is stored outside the repository at
`/home/brad/.local/state/computable-prompt1b-eqrimdk1/evidence/protocol-drafting-slice-2/`.
It includes API snapshots, invariants, branch-switch operations, native editor
text, screenshots and test/typecheck logs.

## Next slice

Implement explicit protocol acceptance and revision capture, then attach the
accepted revision to the originating run through the established reviewed write
boundary. This slice intentionally ends at the editable draft.
