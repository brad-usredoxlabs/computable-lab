# Journey Map

Date: 2026-11-22. Shared navigation and revision contract, agreed alongside the
CC-11 rollout update. Reference: `gc-fid-workflow-simplification.md`.

Status: shared component/controller projection and GC navigation implemented.
The shared map replaces the unused GC-only rail. Native owner-level revisions
remain explicit: GC assignments support re-saving and clearing a mistaken match;
the common map itself cannot rewrite arbitrary scientific records.

CC-11b also projects native oligo comparison and child intake milestones. Saved
comparison milestones open the exact historical action with `agentInspect`, so
task refresh does not navigate away from an inspected result. The separate
Revise saved comparison action appends a native comparison decision under the
original task. Prior results remain inspectable. This does not provide universal
invalidation or recomputation of downstream scientific work.

## Purpose

Show the scientist the expected scientific milestones, completed decisions,
current work and dependent subquests. Start with GC standard review and material
or stock creation; use one shared component for subsequent domains.

## Interaction

- A horizontal labelled milestone line shows completed, current, waiting,
  attention and expected steps. Expected routes are provisional, not promises
  that every step will occur. Use scientific names, not compiler stages.
- A subquest appears on a second line beginning beneath its parent milestone.
  Keep the active branch visible; completed branches can collapse. Deeper paths
  retain their ancestry without requiring an unbounded canvas.
- Selecting a milestone inspects it. The selected/viewed step and actual current
  step are independent. Return to current remains available while inspecting.
  Show concise tooltips on hover/focus, and persistent details on click/tap.
- Opening a saved board is navigation, not a new scientific decision. Navigation,
  reload and inspection never commit a record or invoke an engine. Restore dirty
  parent work before entering or returning from a subquest.
- Milestones come from saved native facts and controller state. Do not maintain
  a separate local completion counter. Persist the viewed position in navigation
  state without changing the controller's current action.
- Native boards keep their artifact visible, one primary action per meaningful
  decision, visible progress, a receipt and the next useful action. AI proposals
  remain reviewed. Native validation and source/version checks remain in force.
- Support keyboard, touch and 320px/390px layouts. Labels and essential actions
  cannot depend on hover. Notifications and details cannot cover Save/Run.

## Revision semantics

Working drafts are editable and recoverable. Explicit scientific saves create
append-only checkpoints/revisions. Navigating or typing does not create a new
scientific revision for every interaction. Save and continue saves a decision
and changes the viewed board; it does not permanently finalize that decision.

Completed steps and completed journeys remain revisable through their native
owners. Revisions preserve accepted history and exact source pins. A result
records which revision it used. An upstream change marks precisely affected
descendants for review/recomputation; it does not erase later results, annotations
or unrelated work. Keep actual current work distinct from attention markers.

For example, standard identification v1 produces a sample comparison pinned to
v1. Inspecting that comparison can lead to identification v2. Preserve v1 and its
comparison; show the dependency change and explicitly update affected results.
Keep unchanged chromatogram/integration inputs and later manual work where valid.
Conflicting annotations need individual review. The UI never silently combines
results from incompatible input revisions.

Keep uncertain assignments, unmatched compounds, unidentified measured peaks and
known absences distinct. A 37-component reference with two known absences and 34
clear measured peaks does not justify manufacturing a complete mapping or a zero.

## Delivery and proof

1. Reconcile the GC and CC code without replacing either implementation or runtime
   data. Keep two independently usable coding worktrees on the common base.
2. Deliver shared milestone/branch projection and accessible inspection/navigation
   in existing GC and controller-owned acquisition/preparation surfaces. Adapt
   existing native review/return commands rather than adding another task store.
3. Deliver native revisiting where the domain owner supports it; expose unsupported
   revision operations honestly. No generic widget may claim it can rewrite all
   scientific outputs. Record remaining owner-level gaps in the rollout plan.
4. Test browsing independently of current action; child completion/return; reload
   and dirty edits; saved revision inspection; changed input/dependent-result
   attention; completion without losing navigation; and no writes/runs on view.
5. Exercise both a sequential GC workflow and a branching material/stock workflow
   in the browser, including narrow layouts. Verify saved outputs independently
   of the display. Do not claim full CC-11 completion from this shared UI slice.

## Implementation boundaries

The app shell shows the controller's actual composition, native interactions,
ingredient branches, typed saved results and current action. A view-only URL
position survives reload and never changes task ownership. Completed results
remain inspectable. Opening the current native action uses its existing route.

GC supplies its measured acquisition/integration/assignment milestones to the
same component. Opening integration settings or peak identification focuses that
board while keeping the chromatogram and sample comparison mounted. Unsaved peak
names and explicit cleared-name decisions use controller working values. The
scientist's Save uses the native task compiler/acceptance; Integrate additionally
uses the controller's durable execution operation. AI proposals retain review.

Revised standard inputs mark an existing sample preview as needing review and
preserve its previous results/sample choice until explicit comparison. A preview
is not a saved calibrated analysis. The existing saved GC analysis owners retain
their input pins and stale-source checks; this UI slice does not add a universal
cross-domain recomputation scheduler or reopen arbitrary consumed interactions.
CC-11c–f must implement and verify their own revision/dependency semantics under
the shared contract before claiming those operations work through the map.

CC-11c projects native region decisions through `regionJourneyMap`: scientific
question/groups, selected alignment regions and verified saved regions. Retained
source searches appear as a branch. Historical links inspect the exact saved
action; explicit revision appends a new decision under the original task.

CC-11d projects native design through `primerJourneyMap`: original question,
reference/constraints, native Run, candidate review and saved assay. Prior attempts
remain a branch with their recorded inputs/results. Historical links inspect the
exact saved action without computation; explicit Revise appends a design decision.

CC-11e projects `sequence-specificity` through `specificityJourneyMap`: original
objective, explicit comparator scope, selected native checks, evidence review and
saved findings. Attempts retain individual native run references as a branch.
Completed milestones link to precise read-only saved actions; explicit Revise
appends a decision under the original task and preserves earlier results.


CC-11f connects the located genomics stages under one original task. Saved stage links open exact native receipts; viewing them preserves the current pending form. Explicit earlier revision can pause and restore later unfinished work. Exact native dependency inspection offers selective assay/specificity updates, keeps old accepted evidence and manual chemistry, and shows completed updates. Contextual continuation and update actions change controller metadata only; scientific Save and Run remain owned by existing native tools.

## Compact default footprint and progressive disclosure (2026-12-05, revised 2026-12-06)

The default Journey Map is a compact strip, not a tall always-open card. It
shows, in one line: the journey title and exactly one current-position cue
(`Current: <step>`, `Journey complete`, `Journey cancelled`, `Steps saved ·
original request pending`, or `Saved journey` — reusing the existing status
logic in one place). The horizontal milestone rail is the visual centerpiece:
blue (`--cl-accent`) current dot, ✓/! status glyphs, and a connecting line that
is light-on-dark and contrasted-on-light via a theme-aware token. The rail
stays roughly one row tall (target 40–70px on desktop).

**Visible labels are mandatory.** A navigator of anonymous dots is not
acceptable: on fresh load — before any click, hover, focus, or expansion — the
current milestone must show a readable human label directly beneath its dot,
and nearby milestones show labels too where the available width allows. The
connecting rail runs at dot height so it never strikes through a label. Labels are
the supplied scientific step names, truncated thoughtfully with CSS ellipsis;
the full text always remains the button's accessible name (`aria-label`), so
truncation never loses information. The current step's name appears as exactly
one visible rail label; the header carries the single current-position cue
(`Current: <step>` or the status phrasing above) so the scientist can read both
their place and the journey purpose without interaction.

**The navigator is never hidden.** No caret, disclosure, `<details>`, popover,
or wrapper may hide the whole map, the rail, or the current position. The map
must render visibly on first paint and after reload; a zero-height or collapsed
map is a defect. Tooltips, popovers, and Details are reserved for secondary
content only (description, detail, attention note, pinned sources/revisions,
and the native `Open` action).

Secondary detail is disclosed on demand, never expanded by default:

- An explicit **Details** control (`aria-expanded`, `aria-controls`) toggles a
  disclosure region containing the full step heading (with the `Viewing:`
  prefix when inspecting), description, saved/freshness line, detail,
  attention note, pinned sources/revisions, and the native `Open` action.
- Clicking or tapping a milestone selects it **and** opens the same region.
- Hover and keyboard focus show a portaled, fixed-position tooltip (the
  WellTooltip pattern, portaled to the nearest `.cl-app` host so the compact
  card's `overflow:auto` can never clip it) with the step's full label, status,
  description, and detail; there is no native `title` tooltip. Closing the
  Details region leaves the title, current-position cue, rail labels, and the
  connecting line visible.
- Dismissal: Escape or the Details control closes the region; focus moves into
  the region heading on open and returns to the Details control on dismiss.
  `Return to current` remains available while inspecting a historical step and
  restores focus to the current milestone in the rail.
- Nothing is clipped: the region scrolls with the map and has no fixed height.

Branch behavior is unchanged: active branches stay visible, completed branches
collapse and expand on request, and branch ancestry anchors are retained.

**Single-step journeys (`compactSingleStep`).** The real Paper Intake task
currently projects exactly one milestone that is `current`. In that case the
map renders one dot with its visible label — never invented milestones, and
never collapsed. `TaskJourneyMap` accepts a `compactSingleStep` prop so the
Paper Intake caller can request compact single-step rendering; because the
shared component is already compact, the prop changes nothing about visibility:
the wrapper must never wrap the map in a disclosure. A standalone fixture
cannot establish page behavior — regression coverage runs through the real
`TaskJourneyMap` wrapper.

Phone layouts (≤600px) keep ≥44×44 touch targets for every actionable control,
no page-level horizontal overflow, and keep the current position visible
without any expansion (rail labels truncate inside a contained horizontal
rail; the current-position cue is always in the header line).

This is presentation only: milestone selection still changes viewed position
via navigation state only; only an explicit native `Open` action navigates;
no record, save, accept, or engine call is introduced by inspecting or
dismissing the map.
