# Formulas and calculations

Open **Formulas and calculations** under a pinned step in the run plan or on the Results tab. A formula can be reused across runs. A calculation belongs to one run and optionally to the selected protocol revision and step.

## Author a formula

Choose **Author a formula**. Enter a name and one input per line. Each line contains a unique identifier, a unit and an example value.

```
speed m/s 2
time s 3
```

Enter one operation per line. Each operation assigns a new name using two inputs or earlier results. Supported operators are `+`, `-`, `*` and `/`. Use `1` for dimensionless quantities.

```
distance = speed * time
```

Here the output unit is `m` and the expected result is `6`. Add source references and assumptions where appropriate. The server checks the dimensions and runs the example before saving. Worked examples are compared at three significant digits. Displayed results use the same precision. Hover over a result to see its full value. Saved calculations and downstream steps retain full precision. To change a formula, select the saved version and choose **Review or revise formula**. Each version keeps its own record and a reference to its predecessor.

## Save or resume a calculation

Select a saved formula and review the source beside each input. CL suggests quantities from the pinned step, matching protocol parameter defaults, well volumes from the saved event graph, and planned reads. The calculation stores these choices so the same formula can be used in another run.

In **Plan**, leave unknown inputs on **Supply during execution**. Choose **Enter a known value** for a fixed input. Choose **Save calculation plan** even if every measurement is deferred. Use **Edit input plan** to change pending sources later. A saved plan leaves the chat quantity open until you choose a numeric result.

In **Results**, check the source label and converted value before choosing **Save calculation**. CL leaves ambiguous sources for you to select. A volume marked **partial history** reflects only the events CL could interpret. Verify it independently or leave the input pending. Choose **Typed value or pending** to enter a value yourself or leave the input blank. Example numbers never supply run values.

Choose an **Await** option to link an input to a future read. A typed read linked to this step can be preselected. Confirm the input yourself if the read lacks a unit. Saving with any unresolved inputs creates a pending plan without a numeric result.

In **Results**, choose **Resolve pending inputs** to open the editor under the saved calculation. Enter available values or select sources, then choose **Save updated calculation**. You can leave other inputs pending or choose **Cancel** to exit without changes. CL preselects a unique matching row with the same unit. When a read was linked, only measurements for that event are eligible. Saving verifies the row and units, retains previously bound values, and creates a new calculation linked to the original plan. The calculation keeps source revisions and measurement row indices. Saving leaves execution events unchanged.

## Data model

The knowledge API exposes the following routes under `/api/knowledge` with the current lab identity.

- `GET /formulas/:run` returns accessible authored formulas and calculations for the specified run.
- `GET /formulas/:run/capabilities` returns the unit vocabulary and a bounded selection of authorized formulas, run sources and measurement metadata.
- `POST /formulas/validate` checks a formula, its examples and an optional target unit without saving or invoking a model.
- `POST /formulas` validates a worksheet and saves an immutable derivation model. Supply `previous` to revise an existing version.
- `POST /formulas/bindings` returns proposed input sources for a run, saved formula and optional pinned step. A selection key identifies the reviewed source. The server reconstructs it on save.
- `POST /calculations` validates bindings, pins source records and returns the pending or completed calculation.

The request contracts live in `server/src/knowledge/Formula.ts`. Calculations reference a specific formula revision. The chat context contains a bounded selection of accessible records. Chat suggestions require review. Numeric event fields continue to require concrete values.

### Planning from chat

When CL asks about a missing quantity, reply in chat. You can describe a relationship, correct a unit or say that a measurement will come later. For a verified plan step, **Show fields and tools** opens the optional controls, including **Plan or use a calculation**. Saving a pending calculation keeps the question open. After resolving the inputs, select **Use calculated** to answer the question. This action is available for positive results linked to that step and parameter with compatible units. The card shows the converted value in the requested unit for review. The resulting event preview still requires acceptance.

When you save from an eligible chat card, CL links the original action, argument, position and unit to the calculation. For an older pending calculation, choose **Edit input plan** on the matching card and **Link planned action**. The saved link persists through calculation revisions. It requires a pinned step and a declared quantity unit.

**View planned action** shows the original draft. **Review calculated action** shows the resolved field when the result is usable. Neither view writes to the event graph. Return to the originating card to use the result and review any remaining questions.

### Agent-authored formulas

During planning, the assistant can inspect saved calculations and expected inputs. A missing quantity stays open while you discuss the draft. Open **Show fields and tools** to request a formula or review a saved calculation. A chat question alone does not launch the formula editor or generate a worksheet.

On a pinned plan step or a quantity card, choose **Have the AI design the formula for me**. This opens an existing draft immediately or asks the agent to draft from the pinned step text. You can leave the description blank on this path.

Open **Review proposed formula** to inspect the inputs, operations, assumptions, source and worked example. Edit the proposal as needed and choose **Save reviewed formula**. Check that the relationship represents the intended science. CL verifies arithmetic and units but cannot establish scientific validity from a worked example. Example numbers never populate the calculation.

For a standalone request, open **Formulas and calculations** and select **Draft a formula with AI**. Describe the quantities, units and relationship. The authenticated `POST /api/knowledge/formulas/draft` route accepts a description and an optional output unit. It has no publication or execution side effects.

With `liveModelOutput` enabled, **Model output** shows the formula request, validation feedback and any retry as they happen. Copy output before navigating away or starting another request. Chat exports and restored turns omit this temporary stream. The saved proposal retains the final validation error or explanation when drafting fails.

Set `supportsJsonObject` to `false` for providers that need plain JSON instructions. Strict schema requests retain their schema. The legacy `liveQwenOutput` setting remains a fallback when `liveModelOutput` is unset.
