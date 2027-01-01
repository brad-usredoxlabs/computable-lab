# Using the chat corpus

Choose **Add to corpus** on a completed project chat reply. Check the starting workspace, conversation, and evidence before you save. The review belongs to your account. Relevant examples can be sent to the configured model.

| Classification | Use in project chat | Evaluation reference |
| --- | --- | --- |
| Verified example | Request and a short sample of the response, plan, shorthand or event types | Saved result and review notes |
| Corrected example | Request and your correction | Your correction |
| Regression case | Always excluded | Your expected behavior |

Write corrections and expected behavior as explicit, testable statements. Save a new version as a regression case to withdraw an example from future retrieval. Earlier chats retain their record of which versions they used.

Project preview and planning requests can use up to three matching examples from other tasks in the same project. Matching uses shared words in the request and reviewed title. It checks the chat surface, planning mode, source permissions and available schema versions. A reply with **Corpus examples supplied** lists the examples and versions sent to the model.

## Comparing results

Open **More → Corpus** below the message box and choose **Evaluate all**, or open a saved case and choose **Evaluate example**. Evaluation uses the latest saved version. It skips cases that exceed replay limits or lack required criteria. **Stop after current case** finishes the active case and leaves partial results available.

The model receives a text simulation of the starting workspace and conversation up to the last user turn. The baseline omits examples. When a match exists, a second run includes the retrieved examples. Both runs exclude examples from the task being tested. A duplicate saved under a different task can still influence the comparison.

The same model grades the responses against the saved reference. Inspect the responses and reasons before relying on a grade. The paired totals include only cases with both responses. Evaluation cannot test navigation, tool execution, document retrieval, compilation or the resulting workspace. It makes no changes to project records.

Use **Export results** before leaving the panel. Reports include model responses and example references and may contain private information.

## Testing direct event graphs

Select **Direct event graph** under **Evaluation mode** to try the configured model on one saved case or the whole corpus. This mode makes one JSON request per eligible case. It supplies a schema excerpt and the same starting workspace and conversation as text replay. It withholds the final reply, reference events, review notes and corpus examples.

The server checks the current event graph schema, nonempty events, unique event and labware IDs and explicit labware ID references. It skips a case when the saved schema hash differs. Open the result to inspect the model response, timings and up to 20 differing event positions.

- **Pass** means the graph passed those checks and matched a verified sequence in order by event type, details, time offset and phase. Generated event IDs and provenance are ignored. IDs inside details are compared literally.
- **Fail** includes invalid or truncated output, structural errors and mismatched payloads.
- **Uncertain** means the model asked for clarification or the structure passed without verified reference events.

The saved sequence is the comparison baseline. The shorthand compiler is not rerun. Graphs stay in the report. The checks do not establish physical feasibility, validate every detail or compare the entire deck. Export before switching modes.

## Recovering a rejected draft

Chat can try two corrections after the initial submission, within the turn limit. Each correction receives the rejected document, validation paths and available field shapes. Repeated diagnostics stop the loop. For localized action errors, CL checks that unrelated action fields keep their original values.

The optional server variable `CL_SHORTHAND_REPAIR_MODEL` names a different model available on the same inference endpoint. It enables one final attempt if the first three submissions produce distinct diagnostics. It is unset by default.

Expand **Rejected drafts** to inspect each failed submission. **Retry draft** resubmits the latest failed draft request with its paired answers. Rejected submissions cannot be applied.

For a terminal validation failure in a saved project chat, CL attempts to save a private regression case with the conversation history, rejected drafts and diagnostics. Regression cases are excluded from chat retrieval. Add the expected behavior in review notes before using a case for evaluation.
