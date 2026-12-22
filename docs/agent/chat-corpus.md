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

Open **Corpus** and choose **Evaluate all**, or open a saved case and choose **Evaluate example**. Evaluation uses the latest saved version. It skips cases that exceed replay limits or lack required criteria. **Stop after current case** finishes the active case and leaves partial results available.

The model receives a text simulation of the starting workspace and conversation up to the last user turn. The baseline omits examples. When a match exists, a second run includes the retrieved examples. Both runs exclude examples from the task being tested. A duplicate saved under a different task can still influence the comparison.

The same model grades the responses against the saved reference. Inspect the responses and reasons before relying on a grade. The paired totals include only cases with both responses. Evaluation cannot test navigation, tool execution, document retrieval, compilation or the resulting workspace. It makes no changes to project records.

Use **Export results** before leaving the panel. Reports include model responses and example references and may contain private information.
