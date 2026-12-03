# Find and contextual query results — Phase 6

The biological task is: find relevant lab information, inspect why it matches,
and refine or use the result without leaving the current work unnecessarily.

## Implementation contract

- One question form and prominent Find action. Ready plans execute immediately
  through Phase 5. Catalog examples, scope choices and evidence labels are data.
- Typed joined columns show identities, source versions, scalar units and honest
  missing values. Row/header menus, checkboxes, visible-page select/deselect,
  explicit selection column, pagination and displayed-row filters stay together.
- Counts retain authorized coverage, exact/lower-bound/unknown distinctions and
  metric context. Display filters never become global absence or exact totals.
- Why this result opens the actual row proofs and exact cited source in a modal
  over the mounted workspace. Source passages reuse History and sources;
  structured versions reuse the same exact query reader, with no head fallback.
- Refinement retains visibly labeled previous results while work runs. Cancel,
  request generation and unmount guards prevent stale responses. An access,
  permission or source-generation failure invalidates actionable prior results.
- Recover question, compiled query, scope, displayed-row filter, explicit column,
  selected row keys and scroll through actor-scoped session state. Results and
  proof bodies are never persisted in browser storage; reopening reauthorizes.
- The same viewer opens within native discussion workspaces. Recorded native
  query interpretations can be reopened through actor-private working history;
  source inspection and closing preserve the parent editor and its unsaved work.
- Structured queries and legacy wells/measurement searches remain optional
  inspection modes. No query or rendering approval card is introduced. Existing
  native owners still control any subsequent scientific Save or execution.

## Implementation

`GraphSearchPage` now uses `GraphQueryWorkspace`, which calls the same Phase 5
planner and shared query service as MCP/native tools. Global/splash URL questions
enter this workflow; subsequent questions update that URL without duplicate
planning. Examples, scope types and proof-meaning labels are validated additions
to the installed capability catalog. Find is now advertised as an implemented
client. The existing transport, actor and source-admission owners are unchanged.

The initial interface contains a question and Find button. Scope, structured JSON
and strict legacy wells/measurement searches are optional controls. Typed columns,
metric/denominator context, versions, per-row evidence and page controls appear
with results. The detailed deterministic explanation/query is collapsed; it is
not a model-authored narrative or a confirmation prerequisite.

Selection explicitly names its entity column. Missing cells are skipped, duplicate
references are deduplicated, and actual source/version/projected-path information
accompanies the selected entity. A projected entry retains its canonical owning
record reference separately from its projected identity. Follow-up questions use
the registered current conversation, through its ordinary native capabilities;
an unavailable or busy conversation retains the selection and says so. Nothing
is automatically integrated, saved or released by inspecting or selecting rows.

`QueryEvidence` selects only the chosen row's proof IDs. Actual passage locators
reopen through `HistoryAndSources`. Structured source inspection submits an exact
source selector to the existing query reader and reads only declared scalar
fields. Unsupported source adapters and unavailable versions remain explicit
gaps. There is no current-head fallback or invented passage locator.

`ContextualGraphQuery` is available in the existing harness conversation controls,
including GC, protocol and sequence discussions. It opens the same viewer above
the mounted workspace. Actor changes close the contextual dialog and discard its cached private history.
Actor-private working history supplies earlier queries
and their original request wording when retained. Reopening executes their actual
AST with current access checks. Nested read captures now attach to every owning
ancestor action, so a question planned under a native discussion is discoverable
from that discussion, rather than only from the intermediate planner action.

Browser storage retains working inputs and selection keys under the selected
actor's session key. It contains no cached result rows or proof bodies. Restoration
reexecutes through the authorized service. New actor identity remounts the reader.
Generation checks, AbortController, StrictMode replay and unmount cleanup prevent
earlier reads from replacing newer questions. Permission/source-generation
failures remove actionable old rows; unsupported refinements label old results
explicitly and disable their follow-up actions.

The browser campaign exposed a cursor issue: a query without an explicit page
object could not continue with the required explicit default size. Compiler
identity now normalizes the effective page size. Nondefault sizes, actor, scope,
parameters and source generations still distinguish/invalidate cursors. The
failing-before regression and real next/previous-page checks cover that change.

## Qualification

`scripts/queries/qualify-ui.mts --output NEW_DIRECTORY` creates batched disposable
protocol/integration records, actual immutable protocol input pins and a native
discussion query. It starts private ephemeral HTTP/Vite servers, mounts the real
Find/contextual/evidence components over shared readers and cleans up its own
handles. It never starts or modifies a live lane.

The browser campaign passed with Chromium at **1440, 390 and 320 px**. Evidence is
exported under `/tmp/composable-phase6-browser-complete/`, including screenshots
and its JSON report. Observations include:

- Actual joined protocol/integration/passage results and next/previous pages.
- Keyboard submission, row menus, scrollable evidence, no document-width overflow,
  focus return and preservation of the mounted parent's unsaved title.
- Reopening a real native-tool query through its actor-private history.
- Reauthorized reload and scroll recovery, displayed-row filtering, explicit entity-column
  selection, and honest unavailable-conversation feedback in the isolated fixture.
- Slow-response cancellation with late delivery withheld; unsupported refinement
  leaves clearly labeled prior results.
- Optional missing requests, declared seconds, a genuinely empty accessible scope
  and an actual missing-inheritance coverage gap.
- Zero page errors, zero approval cards, no unexpected mutation endpoints and
  **no canonical Git commit changes** during measured browser reads.

Tests also cover column-specific selection through the registered chat seam,
row-only proofs, exact-version failure without fallback, partial/lower-bound
coverage, cross-actor remounting, scope forwarding, route questions, StrictMode,
retained input recovery and the default-size cursor/ancestor-history regressions.

Validation completed:

- Server graph-query/retrieval/provenance, native discussions, HTTP handlers,
  JSON-LD and portable/provenance contracts: **37 suites, 285 tests passed**.
- Find, contextual source/history, API identity/error and existing harness/chat
  continuity regressions: **12 suites, 73 tests passed**.
- Default-size cursor identity, nested native-history visibility and scroll
  retention have failing-before/passing-after behavioral regressions.
- The inventory records 2,022 production files and five additional filesystem
  output operations in the disposable browser qualifier; canonical record/Git
  writer-site counts are unchanged. Installed-snapshot/source owners are reused.
- Type checking reports the existing six server multipart declaration errors and
  ten browser form/widget/dependency declaration errors. No Phase 6 file has a
  type error. A repository-wide green build is not claimed.

## Scope and limits

This phase supplies the UI for the existing composable grammar; it does not make
the qualified natural-language vocabulary unrestricted. All structured release
queries can use the optional structured editor; unsupported language and missing
native relationships retain the Phase 5/3 limitations. Text filters and selection
apply to the displayed page, not to the entire repository or all cursor pages.
The reference column must be chosen explicitly for follow-up work. Source inspection
shows admitted scalar metadata and actual text passages, not full numeric artifacts.

The browser campaign exercises the real viewer components and native/HTTP source
owners over synthetic disposable records. It is not a live-lane deployment,
live-provider semantic benchmark or a full release-corpus campaign. Route/global
entry and existing harness integration also have component regressions. Phase 7
still owns full release-question corpus/performance staging, production startup
and checks/promotion for :5174, :5192 and :5193. No live configuration was changed.
