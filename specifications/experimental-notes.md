# Shared experimental notes

Stage 2 of the [genomics and experimental notes plan](genomics-and-experimental-notes-plan.md) adds optional narrative to projects (`study`) and runs. These notes are independent of the scientific components and can be used before their later migrations.

## Record contract

Both schemas reference `schema/studies/datatypes/experimental-notes.schema.yaml` at `experimentalNotes`. The optional string fields are:

| Field | Label |
| --- | --- |
| `design` | Experimental Design |
| `conclusion` | Experimental Conclusion |
| `deviations` | Deviations |
| `openQuestions` | Open Questions |

An absent object, an absent field and an empty string are all permitted. No note is required to plan, execute or complete a run. Existing project descriptions, general run notes and structured execution deviations remain separate. Project notes never populate a run automatically.

The shared multiline editor accepts Markdown text and ordinary record links, consistent with the existing Markdown widget. It appears in the project home, under **Run controls → Experimental notes**, and in both ordinary record editors. Collapsing a workspace notes panel retains its local draft.

Narrative can reference an observation, result, material or structured deviation. Saving it does not execute work, create a claim, or qualify an assay. Editing current notes does not mutate immutable record revisions already used by reports or evidence.

## Native writes and history

Workspace saves use the existing `record-drafting` compile/review/accept lifecycle with `operation: edit-record-fields`. The schema-specific guards in `config/drafting/record-edit-guards.yaml` declare an object path and a field schema. The compiler merges only submitted, validated fields; omitted fields and the rest of the record survive. The prior compound-assignment `edit-record` operation retains its append semantics.

A workspace save carries the displayed record's `expectedSha`. Compile and accept verify source freshness, permissions, schema validity and the reviewed draft hash. A conflict keeps the local text and shows the newer saved notes. The scientist can discard the draft or explicitly rebase only changed fields, then save again. A lost save response can retry the same native draft rather than create another edit.

Ordinary record-editor saves also carry the loaded source revision. They retain unsaved text on failure. Record history uses `RecordRevisionService`, including the current and superseded snapshots for projects and runs. History labels the time and actor who recorded each snapshot; it does not invent the author of pre-existing text. Existing extraction-draft history keeps its prior snapshot policy.

## AI context and review

`config/agent/record-context-facets.yaml` declares the record kinds, source context fields, schema and narrative meaning. `RecordContextFacets` reads authorized current records on the server and replaces client-supplied facet data. Only the active record advertises editing; other project/run sources provide independent reading context.

Current notes and source revisions enter the volatile prompt context. Historical snapshots load only when history is opened and do not enter each prompt. No new analysis owner or notes-specific intent router is required.

AI field-edit proposals use the same native draft guard and accept/reject controls. Proposal events and streamed prose wait for source-freshness checks. The event carries the authoritative record ID and revision through both chat transports into draft compilation, so a later change also blocks compilation or acceptance. AI cannot save by merely returning prose or a proposal frame.

## Verification

The Stage 2 contract and UI suites cover both record types, saving and clearing all four sections, old records, independent notes, preserved unrelated fields, authorization, source conflicts, immutable source pins, author-attributed history, lost-response recovery, and proposal acceptance/rejection. Browser checks exercise the project workspace, run workspace and ordinary record editor against the native APIs.

Whole-repository type checking still reports the existing Fastify multipart declarations and app form/fixture type errors. The older run/chat surface fixture failure also reproduces at the Stage 1 commit; it is outside this stage.
