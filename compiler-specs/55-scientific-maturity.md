# 55 — Scientific maturity and intended use

**Phases 1–3 implemented for project chat · 2026-12-20.** Later phases remain proposed.

The [conversation owns intended use](12-conversation-ownership.md) across page changes. The phase descriptions below record rollout scope.

## Phase 1 contract

The project composer offers an optional goal for the next message. Automatic mode lets the existing model suggest a goal on its terminal intent call. An unrelated question can remain unclassified. The seven [intended uses](../server/src/agent-runtime/scientificUses.json) describe the requested work. They do not certify a level of scientific maturity.

The task stores `scientificIntent` on the individual chat turn alongside its source revisions. It contains `intendedUse`, `source` (scientist or model), and `originMessageId`. A bound follow-up inherits the goal. A scientist's selection takes precedence until changed or a new task begins. A later turn can change the goal without rewriting older turns. Legacy turns without this field remain readable.

This phase changes no permissions, artifact lifecycle states, compiler requirements or journey decisions. A goal of validation or execution grants no authority.

## Phase 2 requirements for project previews

For a project chat shorthand preview, the compiler classifies each unresolved argument before chat creates clarification cards or journey checkpoints. The saved turn includes a requirements review with the goal, affected action and argument, reason, and whether the fact is needed now or at inventory binding. Expand **Draft requirements** to inspect those decisions. Counts refer to argument occurrences, so a shared name can affect more than one step.

The [drafting policy](../config/drafting/shorthand-drafting.yaml) allows Explore and Design to defer an unmatched material or labware name when resolution offers inventory creation. An ambiguous match, a missing design input, an unsupported argument or a policy block still requires attention. With no recognized goal, no deferral policy, another goal or a non-preview operation, the existing requirements remain in force.

When only inventory matches remain, chat retains the shorthand as a read-only draft. It creates no events, placeholder records or inventory journey. The underlying compile still requires clarification. Changing the goal affects the next submission and leaves previous reviews intact. Existing journeys are unchanged.

## Phase 3 visual preview

On the Project tab, a new Explore or Design shorthand review with eligible container references opens **Design · Draft** in the project deck beside chat. **Close draft** hides the drawing. **Show draft layout** reopens it. An active journey retains its own view. This phase does not migrate existing chat turns or change the inventory workflow.

The compiler projects container labels and their action roles into the saved turn. A slot that accepts both material and labware needs an explicit labware interpretation to appear as a container. Identical container labels share a drawing within the turn. Content labels remain separate per step. A highlighted position means the draft references that address. It carries no claim of occupancy, volume or verified identity. Unsupported, symbolic and out-of-grid selections stay visible in text.

The editor uses the label's proposed grid or recognized well count when unambiguous. Otherwise choose a grid or enter rows and columns. The schematic has no physical dimensions. Changes to labels, contents and grids are temporary. **Add corrections to chat** puts the differences in the composer for review. Send the message to request a new compilation. The server supplies the preceding draft on a same-task revision after checking its sources, up to 16,000 characters. Reload restores the last submitted review. The drawing creates no inventory record, deck, event or command.

### Review in the project deck

The goal selects advisory quality guidance. Details shows the compiler’s current and deferred requirements for the last submitted turn. A change of goal in the composer affects the next message. It cannot supply evidence, grant authorization, waive policy or mark a revision as validated.

The draft toolbar keeps a separate undo history for local edits. Protocol filters the highlighted references by step and shows only steps that mention a container. This view cannot replay or apply events. Switching right pane tools keeps chat and the draft open.

For a revision, chat can use the live container labels, grids, contents, focused container, well selection and step as untrusted context. The server checks the prior message and draft before including a bounded observation. The compiler still decides whether a proposed change is valid.

The remaining sections describe the target architecture.

## First decision

What does the scientist need to do **now**, and which missing facts could change that outcome?

A scientist who says “show me the plate” should see a layout as soon as the system can represent one honestly. A scientist who says “prepare this design for validation” should see a review of the evidence and identities still required for that specific use. Both should work from the same design.

## One design, two moments

**During exploration**, open the plate editor in draft mode. Keep project chat visible. Show the scientist's own labels on the diagram, including “plates on the shelf by the centrifuge”. Allow a correction in place. Where the layout itself is ambiguous, ask a focused question in the editor. Leave unknown positions unassigned. Never invent a placement to complete the picture.

| What the scientist sees | Facts available to the draft | Still open |
|---|---|---|
| Destination plate | 96 positions, shelf by the centrifuge | Manufacturer, catalog number, lot |
| Source rack | 8 × 12 tube positions, confirmed by the scientist | Exact rack product, individual tube IDs |
| Cayman compound library | Contents of that rack | Verified position-to-compound mapping |

The last two rows have independent identities connected by a containment relationship. A catalog search for the rack must never use its contents as the product name. A rack layout alone establishes no compound identity. If the user refers to “the first plate” in an answer about the source, retain that question's scope.

**During standardization**, the scientist chooses **Review for standardization**. Re-evaluate the same revision under the applicable policy. Present known facts, reusable records, and remaining requirements together. Offer a journey for the work the scientist chooses to undertake. Show which records would be created, which evidence supports each suggestion, and what will remain open. Preserve all previous answers, including local descriptions, when linking a verified identity.

## Separate four decisions

| Decision | Owner | Example |
|---|---|---|
| What outcome is requested? | Scientist, with a visible and correctable AI interpretation | Preview a layout, record an observation, prepare for validation |
| What has been established? | Evidence and accepted decisions scoped to an artifact revision | A known grid, an unresolved product, a verified lot |
| What is required for this operation? | Compiler and applicable policy | A preview may show a grid while a device command requires verified geometry |
| What work would help? | Journey planner using compiler-approved candidates | Cross-workspace scientific work or a focused inventory review |

A project can contain exploratory work using a validated protocol. Executing an exploratory experiment still requires all applicable execution checks. Recording what already happened must not generate a command to repeat it. Asking for validation starts a readiness assessment. Only the appropriate approval process can establish validated status.

Maturity is evidenced for a particular artifact revision and intended use. Avoid a single project-wide level that silently grants permissions or forces all drafts through the same sequence. Keep lifecycle status and diagnostic outcomes under [50](50-protocol-lifecycle.md) and [60](60-compiler.md).

## Compiler contract

1. Carry the requested operation and intended use with the task and draft revision. The AI may suggest an interpretation. Resolve actual write, release, and command boundaries from the invoked operation on the server. If ambiguous, offer a reversible preview and clarify before commitment.
2. Keep each reference scoped to the draft, with a stable ID, role, original wording, asserted facts, provenance, and optional verified binding. Use independent references for containers, contents and inventory instances. A local description cannot satisfy a verified record requirement.
3. Evaluate each gap against the current operation. Record the affected output, the rule requiring the fact and the earliest operation that depends on it. Preserve partial results where allowed. A missing fact needed only later stays visible in details and generates no mandatory clarification now. Never suppress an actual policy or execution block.
4. Before creating checkpoints or proposing a journey, distinguish requested scientific work from optional enrichment. A multi-workspace scientific objective can warrant a journey during exploration. A missing inventory match alone does not authorize one. For explicit enrichment, reuse existing bindings and group related decisions by scientist-facing outcome.
5. Recompute on changes to intent, evidence, policy or revision. Retain answers by scoped reference and question ID. Flag conflicts and invalidate dependent conclusions. Never silently upgrade a reference, backdate evidence or transfer approval to a changed revision.

## Journey behavior

Use one agreed list of objectives for both chat and the journey map. Searching, selecting and reviewing a product are interactions inside one objective. If newly discovered work changes the plan, explain the dependency and request acceptance of the revised scope before adding stops. Keep mandatory blockers visible if the user declines. Back and resume restore the same draft and current objective.

## Next implementation slice

Start with a regression fixture derived from the six-stop project conversation. Use synthetic IDs and two independent missing product references. Run the same draft through preview and readiness review before changing other workflows.

- Classify gaps before clarification and checkpoint generation. Pass only eligible work into the automatic planning call in `server/src/agent-runtime/ChatTaskService.ts`. Filtering the visible map alone leaves the underlying task blocked.
- Add a draft-only layout projection to the existing editor. Keep it outside accepted event, inventory and device-command paths. Persist it only where draft policy permits. A policy that forbids persisted placeholders still applies.
- Retain the existing named-product path in `config/agent/labware-creation.yaml` for a request that genuinely requires a vendor product. A preview must not invoke its definition-to-product transition.
- Preserve existing active journeys. Offer an explicit return to the draft that retains completed records and unresolved questions. Do not mark abandoned work complete or delete records.

## Acceptance checks

| Given the same design | Expected result |
|---|---|
| “Show me the layout” with a known grid | Editor opens, zero required inventory stops, zero catalog searches or inventory writes, no execution authority |
| “Use the ones on the shelf” | Local description survives reload and remains unresolved as a catalog identity |
| Two possible source layouts | Ask only about the layout if needed for the requested view. Preserve the destination and prior answers |
| “Record what we tried today” | Preserve the account and its gaps under applicable record policy. No execution request |
| “Help me register these products” | Offer the inventory journey even in an exploratory project. Show the same progress in both views |
| “Prepare this for validation” | Reuse the draft and verified references. Present applicable outstanding evidence and approvals without claiming validation |
| A scientific objective spanning workspaces | Offer the scientific journey immediately, without requiring unrelated inventory enrollment |
| A command or release request labelled “exploratory” | Enforce the actual operation's requirements. Missing mandatory evidence still blocks it |
| Existing six-stop journey | Returning to design preserves completed work, avoids duplicate records and leaves unconfirmed products open |

**First milestone:** a bench scientist can see and correct the design before a single supplier lookup. Later, a reviewer can identify precisely which facts are still missing and why they matter.
