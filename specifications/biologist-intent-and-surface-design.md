# Biologist intent and surface design

**Status:** Governing product and interaction policy, adopted from the founder's
direction on 2026-11-29. Companion to [Foundational Principles](computable-lab-principles.md),
especially principles 12 and 14. This specifies the required design; existing
runtime behavior is not evidence that the policy has already been implemented.
The [analysis implementation plan](scientist-first-analysis-implementation-plan-20261129.md)
tracks the shared policy machinery and GC adoption.

## The governing rule

**Every journey surface must present one clearly defined, coherent workflow in
the biologist's terms. Every surface, including a free-form editor, must have a
clear purpose that serves biologist intent.**

The biologist should immediately understand:

- What am I trying to accomplish here?
- What evidence or experimental context am I working with?
- What is the next meaningful action, and what will it accomplish?

The system exists to help answer “what happened in the lab?” and to let the
biologist investigate what the data means. Its layout and actions must support
that work. AI assistance and automation reduce the work of coordinating software.
They must not add a second approval process on top of the same bureaucracy.

This is a requirement for new designs and redesigns, including AI-generated
workspaces. A technically valid component graph is not sufficient evidence of a
usable workflow. The designer must first describe the biologist's purpose and
the evidence and actions that fulfill it.

## Coherent tasks define surfaces

A surface is the working view the biologist experiences, not each renderer,
record, modal or backend service used to build it. Several chromatograms, a
comparison table, selection controls and settings can all belong to one surface
whose workflow is “inspect and refine this comparison.”

A journey surface has an understandable entry, a coherent task, an obvious primary
action for the current stage, and a clear result or next step. Its main content
serves that task. Optional controls are available in context; they do not compete
as unrelated workflows or become mandatory preparation screens. Advanced features
may be extensive without dominating the initial layout.

Choose journey stages by changes in the biologist's task: select evidence,
inspect an analysis, commit its meaning. Do not turn source attachment, manifest
creation, integration preparation, collection persistence or workspace composition
into journey stages merely because they are separate software operations.
Changing six stage labels into three while retaining six compulsory stops does
not meet this policy.

Navigation, loading, partial results and errors must preserve the task. Show useful
evidence as soon as it is available, show progress for the rest, and let the
biologist recover at the affected sample or action. A failure must not erase
completed work or restart the whole journey.

## Free-form work and sidequests

One workflow per journey surface does not impose a linear wizard on every editor.
The event editor has a stable purpose: design an experiment or describe what
happened in the lab. Keep the distinction between planned and observed events
clear. Chat, plate manipulation, contextual tools and multiple editing operations
can all support that purpose in a nonlinear session.

A material search or another sidequest has a clear local goal and an obvious way
to return. Retain the originating conversation, experiment, selection and unsaved
work. If identity or scientific context is genuinely ambiguous, ask the relevant
question in that task; do not make the biologist approve the route or the page
layout. Completing the detour restores the original work and continues the
requested instruction within its authority.

This applies to library, settings and administrative surfaces too: each needs an
understandable local purpose that supports the larger task. It does not require
pretending that configuration is itself a scientific conclusion.

## Evidence comes before analytical choices

Show the actual data and useful initial results before asking the biologist to
select peaks, tune parameters, choose internal artifact types or construct a
comparison table. Start with appropriate, transparent defaults from the selected
sources and method. Keep alternatives available in the analyzer.

For tabular analysis, provide row checkboxes, select all/deselect all, row
three-dot menus and a header three-dot menu for table-wide actions. Settings,
exclusions, additional samples and re-analysis stay in the working viewer.
Primary actions such as Analyze and Save remain prominent; ordinary operation
must not depend on discovering a menu. Use clear action names and accessible
controls. The surface explains scientific consequences where the choice is made.

Keep implementation coordination behind the scenes. Make scientific uncertainty,
missing data, ambiguous identities, provisional matches, exclusions, units, normalization and
consequential assumptions understandable. Keep raw evidence and provenance
inspectable. Do not manufacture zeros, identities, concentrations or experimental
conditions to make the workflow look complete.

AI and direct manipulation use the same capabilities and scientific boundaries.
The user can revise working values through either. Requested working changes are
visible and reversible; unsolicited AI suggestions remain optional. A requested
analysis may coordinate multiple validated operations without asking the biologist
to approve each internal stage.

A trial can change the numbers without becoming a new scientific assertion.
Parameter changes and temporary peak exclusions remain exploration until the
biologist deliberately commits the resulting scientific meaning.

## Consent follows the claim or consequence

**The biologist never confirms how the software draws a surface, navigates or
coordinates its internal work.** Compilation, validation, authorization, source
checks, provenance, queueing and reliable persistence remain machine duties.
Performing one of those duties does not independently create a human approval
requirement.

| Action or consequence | Required interaction |
| --- | --- |
| Open, compose or navigate a view; sort or format its presentation | Perform the requested action through validated, authorized paths. No layout approval. |
| Retain a recoverable working analysis, sources or parameters | Persist working state automatically within the requested scope. No collection-publication prerequisite to viewing data. |
| Analyze, compare, exclude peaks experimentally or re-integrate | Run the requested exploration and show its evidence, changes and progress. No routine intermediate approval cards. |
| Commit scientific meaning, adopt a standard/method, or change a saved assertion | Use a clearly scoped, deliberate Save/Apply action. Obtain any applicable scientific review at this boundary. Working trials do not mutate adopted references or prior assertions. |
| Make a regulated assertion or release | Obtain the review, authority and signature actually required by the applicable rule for the exact claim/version. |
| Perform physical commands, destructive evidence operations or external disclosure | Apply the controls appropriate to that consequence; analytical-preview authority does not grant these powers. |

In ordinary use, the deliberate Save can itself express the scientific decision.
Do not add an Accept card merely because a Save creates several records. In
normal regulated analysis, exploration stays available and the required review
and signoff occur when the biologist commits or releases scientific meaning.
A stricter analytical pre-run gate is permitted only when an explicitly
configured rule requires it for that operation. Show its actual scientific or
regulatory reason; “this runs an engine” is not sufficient.

Distinguish a necessary factual clarification from a signoff. Asking which of two
genuinely competing material identities the biologist means is a scientific
question. Asking whether to accept the software's chosen workspace is not.

Where review is required, show the exact scientific scope and values: samples,
results, units, metric and denominator, references, inclusions/exclusions and
consequential assumptions or unresolved evidence. Name the action for its meaning,
such as Save analysis or Approve method. Draft identifiers, write counts and
technical plans can be inspected but do not define what the biologist approves.
Avoid a Save → generic Accept → another Save chain for the same decision.

Freeze the version under review. Changed results invalidate the affected review;
background computation cannot silently replace the numbers being saved. Record
the actual user decision and any required signoff separately from internal
acceptance receipts. Retaining a working session or successfully running an
engine never implies confirmation of a chemical identity, scientific assertion
or regulatory signature.

## Requests, history and source lookup

Retain the submitted requests that cause actions and their relevant corrections
automatically within the authorized task. Keep the live conversation available.
Direct controls retain their actual origin and structured intent; do not invent
a chat prompt for a click. Capture and source lookup add no approval card or
journey stop. When useful, offer **Why this setting?** or **History and sources**
in the existing working view.

Distinguish a request, proposal, execution, scientific Save, human confirmation
and regulated signature. None implies the others. A retrieved request explains
past intent; it does not authorize new work or establish a biological claim.
Answers must cite the actual source version and observed passage and identify
missing links without inventing a request, author or historical connection.

Sharing an analysis does not share its private source conversation. Source
opening, excerpts and graph connections obey current access, including when a
source was previously accessible. Explicit sharing uses the existing ownership
and sharing controls. Redaction remains visible; a redacted capture cannot
claim to reproduce the original wording verbatim.

The [provenance and retrieval plan](prompt-action-provenance-and-document-retrieval-plan-20261202.md)
and [Phase 1 contracts](prompt-action-provenance-contracts-phase1-20261202.md)
track implementation. Their policy declarations do not establish runtime
coverage or enable capture and retrieval before the admission gates pass.

## GC example: select, inspect, commit

1. **Choose a standard and sample files.** Show the standard selector, usable
   acquisition browsing and a large, obvious **Analyze** button. Saved acquisitions
   and integrations are reuse options, not prerequisites for new files. Do not ask
   for peak inclusion decisions before showing the evidence.
2. **Inspect and refine the comparison.** The next view shows the standard and
   samples as aligned chromatograms alongside useful tables. Display available
   traces while other results compute. Let the biologist add Tuesday's files,
   change settings, exclude peaks or re-integrate in this same analyzer through
   contextual and bulk controls. Preserve earlier useful results and show what
   changed. Keep an obvious **Save** action.
3. **Commit the intended analysis.** If required, show one final review of the
   actual numbers and scientific meaning, with **Save analysis** as the primary
   action and the applicable signoff. Otherwise Save in the viewer completes the
   decision. No extra screen exists merely to satisfy a journey diagram.

The standard-review workflow follows the same principle: look at the actual
chromatogram and table, try integrations and annotations in place, then deliberately
save the intended standard meaning with the applicable review. Moving from that
saved standard to sample analysis requires no workspace-layout acceptance.

## What designers and implementers must demonstrate

Before implementation, a design must answer these questions in ordinary language:

- What does the biologist want to accomplish on each surface, in one sentence?
- Does the initial layout show the relevant evidence and an obvious next action?
- Does every compulsory screen represent a meaningful change in the biologist's
  task, and can optional work happen in context?
- For every confirmation, what scientific claim or protected consequence is being
  authorized, and which policy requires any additional signoff?
- Can a sidequest, retry, added sample or reload preserve the user's place and work?

These are engineering design criteria, not another approval task for biologists.
Carry them into specifications, UI definitions, component authoring templates,
AI instructions, shared runtime policy and qualification. Internal state machines
can have many stages; they must not dictate the number of human stops.

Qualify the actual journey with representative data. Measure time and required
actions to first useful evidence and to a saved scientific result; count human
confirmations by their scientific purpose. Verify ordinary and normal regulated
exploration have no software-mechanics approval cards, and test any explicit
strict pre-run rule separately. A successful receipt chain or a screenshot of
three stage names does not demonstrate this policy.

## Authority and adoption

This policy and the revised foundational principles supersede older requirements
to obtain Accept/Reject for every page invocation, ordinary state write or
analytical run. They retain deterministic compilation, real authorization,
scientific integrity and applicable regulatory controls. They do not authorize
silently auto-accepting existing scientific mutators as if those were harmless
working previews.

Existing runtime contracts, configured policies and historical receipts must be
migrated explicitly through the implementation plan. Document what is shipped
versus required, preserve existing evidence and signatures, and do not infer a
past human signoff from a programmatic accept. No runtime or regulatory setting
is changed by adopting this document.
