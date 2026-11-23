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
