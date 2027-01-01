# Protocol workbench — extraction and branch drafting (slice 2)

CC-07 adds conversation ownership without changing source intent into execution.
Both literal and source-intent steps permit the existing `descriptionRichText`
presentation field when editing a description. Intent steps still exclude literal
execution parameters and preserve their source provenance. AI revisions use the
existing protocol edit applier and a read-only native schema preview; explicit
native acceptance persists only the working branch. Pending field edits restored
on hydration require validation before another native write.

The run-scoped workbench continues from its saved source without opening the
legacy ingestion hub. Explicit extraction creates a reviewable whole-document
candidate. Source quotations, page anchors, sections, resources, optional steps
and branch alternatives survive extraction. Questions are source annotations,
validated against the stored pages and source step IDs before they can appear.
The normal Ajv schema registry is the structural authority.

Extraction uses the configured inference profile and its streaming idle timeout.
The declarative recipe supplies registered schema fragments and a bounded
correction budget. Schema or quotation failures are returned to the model before
any candidate write. Truncated or persistently invalid answers fail explicitly.
The recipe version participates in candidate identity and checkpoint freshness.
The semantic family pass also receives registered native intent schemas and
must produce a native-valid step for every extracted source step before writing.

The source candidate may carry `branchAxes` using the existing decision-tree
axis contract. Condition predicates are bound deterministically to independent
axis choice keys. Source annotations supply the family axes; the semantic model
cannot replace them. Independent axes filter overlapping steps conjunctively:
a fixation step in the suspension section requires both those choices.

The semantic pass reads the entire candidate and preserves its whole step set.
The workbench stores a full family draft separately from the selected branch
preview. Selecting options projects source steps, resources and semantic steps
without another model call or deleting alternatives from the family. The native
protocol editor edits the selected preview only. Direct edits are validated and
checkpointed as draft state, never written to a canonical protocol.
Manual steps receive derived ordinals and may be edited or removed; identities
cannot be duplicated or used to smuggle an excluded source step into a branch.
Changing choices creates a fresh projection and is explained beside saved edits.
The native editor resets to that projection when the branch changes, while a
pending save response cannot overwrite a newer local edit.

Quoted evidence, resource anchors and step anchors are available beside the
draft. A deterministic quotation-coverage view surfaces substantial source
paragraphs not fully represented by extraction anchors. This includes conditional
introductory instructions and background prose. These passages remain reviewable
source context; they are not silently converted into executable instructions.
Quotation coverage is not a proof of semantic completeness. Source evidence and
resource lists are collapsible so that the choices and native editor stay usable.

The checkpoint retains source/candidate versions, choices, family-draft identity
and the branch draft. Requests join in-flight work and reuse completed outputs.
Reload reads saved state; it never starts inference. Source replacement clears
the old authoring checkpoint. Stale input, failed inference and invalid evidence
are explicit diagnostics. The requesting actor must read the run, source and
derived records, and owns the checkpoint.

Slice 2 ends with a native, editable branch draft, source references and clear
draft status. It does not accept a protocol, capture a protocol revision, attach
anything to the run or change its event graph. Those remain later slices.
The implemented save and attachment lifecycle is specified separately in
`protocol-workbench-acceptance.md`.
