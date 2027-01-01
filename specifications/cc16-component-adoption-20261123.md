# CC-16 — adoption of available controller components

Implementation baseline: `604b44bb2`. This delivery completes the available
registered intake/preparation/source-review adoption pass. CC-16 and full-corpus
certification remain open. See [the adoption audit](cc16-component-adoption-audit.yaml)
and [the rollout plan](../.hermes/plans/2026-11-20-conversation-controller-corpus-rollout.md).

## Delivered behavior

Material acquisition, labware creation, formulation/preparation, local records,
local equipment, protocol source review and protocol handoff use the shared
server projection and registered native boards. Their existing schemas, lint,
reviews, writers, acceptance and source checks retain authority.

The controller reader re-verifies accepted form-draft ownership, review identity,
adapter and status, then reuses the native result binder to check actual output
kinds, schemas, revisions and relationships. Selection uses that same native
binding authority. Browser flags, a completed plan entry without native action
evidence, or empty/wrong bindings cannot certify completion. Changed/missing
outputs remain unverified; changed consumed inputs require review. Authorization
is checked for each request and direct record reads share the configured bound.
Inspection writes no scientific records or controller working values.

The projection retains the original objective, planned composition, accepted
siblings, parent forms and child lanes. Unknown draft counts remain null. Native
step completion is separate from the original event Apply. Review labels do not
claim optional products, local methods or physical preparation were completed.

Task metadata declares the installed journey definition without loading evidence.
Native tools, optional task embedding and interaction chat context consume the
same verified projection. Open uses the current native owner and its original
prefilled context; historical inspection cannot accidentally focus a different
revision of an already-mounted board. Focus waits for the requested board until
it renders or navigation/unmount cancels the request, with no fixed deadline.
Returning to the app or receiving a record-change event refreshes source facts
without requiring a controller revision or remounting unfinished fields.
Saved references remain inspectable without reopening an old creation as a new
save. Existing standalone and legacy routes remain available.

## Qualification

Evidence is retained under `/home/brad/.local/state/computable-cc16-20261123/`.

- `final-conformance.log`: the expanded component command passed **128 server**
  and **254 UI** checks with actual MAFFT, Primer3 and BLAST executables configured
  and native virtual PCR. No engine checks were skipped in this run.
- `final-review-server.log` and `final-review-ui.log`: **11 server** and **11 UI**
  checks passed after final route/label/focus review. The UI set includes the added
  test that renders a board after 12 seconds and still receives focus.
- `focus-freshness.log`: the focused map/hook checks pass for changed or revoked
  evidence on focus/record changes while retaining local edits.
- `native-ui.log`: **107** intake, formulation, labware and protocol UI checks
  passed and are included in the expanded component command.
- `browser-final.log`: **9 Chromium scenarios** passed across desktop, 390px and
  320px, including every new board, native save/Apply, cold reload, ingredient
  detours, retained manual fields, lost save responses and actual API restart.
  These cover labware, vendor intake, equipment, source procedure/handoff,
  prepared stock, mixture, counted cell suspension, local concept, local product
  and physical sample. Equipment and source/handoff share one scenario.
- `browser-focused.log`: the planned formulation scenario also passed, including
  child intake and the separate original plate Apply. Its repeated intake and
  owner scenarios are not additional coverage claims.
- `browser-reopen.log`: one additional scenario reopens current equipment and
  protocol boards from the original conversation at desktop/320px, verifies exact
  prefilled context and asserts that inspection submits no scientific mutation.
  Together these represent **11 distinct browser scenarios**.
- `final-contract.log`: schema, installation, adoption inventory and coverage
  guards pass. The audit inventories every registered adapter and prevents a
  completion claim while required adoption or recorded gaps remain unresolved.

Starting intents/clarifiers, vendor discovery/extraction and the stored protocol
source extraction are explicit fixtures. Native validation, compile/accept,
scientific writes, deterministic instruction continuation, read-back, placement
and recovery use their actual owners. This does not qualify live public vendor
availability, unrestricted model planning, experimental observations or the
complete original prompt corpus. The material phone check caught an anchor-wrapper
layout regression; anchors now sit on the existing native panels and the rerun
passed. The preparation driver explicitly requests native dependency detours
because an exact saved identity can legitimately be reused without a sidequest.

Typechecks retain the existing six server multipart and ten app RJSF/Ajv/test
errors recorded by the JCC baseline; the implementation adds no new errors.

## Data preservation and remaining work

Private fixture cleanup validates original record hashes, actor ownership and
absence of foreign references before archiving. Browser-owned fixtures that can
be removed through ordinary APIs are removed before their test actor. The guarded
archive retains the remaining **108 records** and associated state for five
disposable actors outside the live catalogue. All **391 preexisting :5192 record
hashes** are unchanged. The integration tree's **18 existing GC edits** are retained.
No scientist record migration or legacy return-path retirement is performed.

The audit keeps `adoption_complete: false`; the coverage ledger keeps
`corpus_complete: false`. Remaining work includes CC-14 image inputs and agreed
operation, CC-15 native readout/control adoption with a representative two-readout
fixture, remaining protocol graph/publication/execution and continuous PS-13
proof, the original DNA wording, the exact easy1 aliquot, complete GC scientific
qualification and conditional legacy-path retirement. Images are not inherently
required for CC-15. CC-11a–f and their existing JCC adoption are not reopened.

## Integration and local deployment

Implementation commit `dd589fd353f23fdbe3f7921ddc347095e84087e4` was
fast-forwarded from `cc/conversation-controller` into the integration tree's
`main`. Both API services were restarted; :5192 and :5174 returned healthy and
their discovery endpoints reported 18 registered / 15 installed components,
including all seven adopted families, with no discovery diagnostics. Both
frontends serve the updated projection, navigation and source-refresh modules.

After startup, all 391 preexisting :5192 records and 995 preexisting :5174
records matched their original hashes. The five archived disposable actors
returned 404 after cache reload. All 18 preexisting integration GC edits remained
byte-for-byte unchanged. Deployment evidence is retained as
`deployment-final.json` and `deployment-frontend.json` beside the qualification
logs. This verifies the local instances; the broader release/corpus gates remain
open as recorded in the audit.
