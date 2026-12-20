# Review and inspect a saved protocol

This is a UI regression guide for the protocol lifecycle contract. It covers a saved document with an existing run. The full lifecycle audit has separate evidence for acquisition and publication.

| Screen | Scientist's decision | Chat and manual controls | Authority |
| --- | --- | --- | --- |
| Review extracted steps | Does the draft accurately represent the source? | Chat proposes edits to the open draft. Applying a proposal stages it alongside manual edits. Save remains explicit. | Shared protocol edit operations, content locks, draft validation and revision check |
| Review lab method | Does the local review match what the lab intends? | The workbench provides choices, the working draft and local review to chat. Controller tasks support reviewed edit proposals. Standalone chat lacks a general setter for every field. | Native workbench projection, local method validation and deterministic review compilation |
| Inspect attached method | Do the highlighted effects match the selected step? | Select a step and compare Before and After. Expand Plate events for history or Ask AI for chat. | Current run attachment and revision, native preview and placement diagnostics |

## Routing and trust

`config/journey/protocol-review.yaml` supplies presentation labels, routes and the primary review field. The resolver checks the workbench and handoff operations against `config/journey/presentation/controller.yaml`. The server owns readiness and write authorization. These presentation settings confer no permissions and do not certify either journey capability.

A continuation requires the actor's matching source and family draft. A changed source requires resolution. An old receipt may refer to a superseded attachment. In that case, inspection requires a unique matching current attachment with the same source family and revision. A standalone extraction with no matching workbench points to Runs. No source is silently adopted.

## Browser regression

Use a disposable browser profile and an existing reviewed fixture. From the app directory run

```sh
CL_REVIEW_DOCUMENT=CellROX_Oxidative_Stress_QR.pdf PLAYWRIGHT_BASE_URL=http://127.0.0.1:5223 npx playwright test protocol-review-inspection ingestion-pdf-scroll --project=chromium --workers=1
```

The inspection test checks the visible continuation, local review, Back navigation, focused plate width, step highlighting, chat, history and return to Bench. It skips if the fixture title is absent from the environment. It does not submit credentials, request model output or change the saved method. Sign-in retry and chat staging use mocked responses in the ingestion component tests.
