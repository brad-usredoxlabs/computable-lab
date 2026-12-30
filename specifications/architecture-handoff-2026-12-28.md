# Computable Lab architecture handoff

**28 December 2026 · For engineers and agents continuing work on CL**

Code baseline `9b39a8099` on `main`, including the conversation and component changes in `e2ce16639`.

**The scientist owns the goal. The agent chooses how to help. Computable Lab determines what an operation means, whether it is allowed and what actually happened.**

Start with a question we used to test this design. A scientist says “add clofibrate.” They should be able to say that from a terminal or a browser, ask a follow-up, change their mind or inspect a proposal before saving. We should be able to change the model without changing the meaning of “material,” the review policy or the saved record.

## 1. What changed in journeys

Journeys originally did two jobs. They guided an agent through an expected sequence of screens and preserved the state required to complete work safely. We removed the first job from ordinary conversation. We kept the second wherever order, provenance or approval matters.

| Area | What changed | What remains |
|---|---|---|
| Conversation | Ordinary chat no longer runs the route classifier or builds a composition after each reply. We removed the parser that turned closing questions into structured requests. | Plain prose can complete a turn. The agent can explicitly request a tool, a clarification or validated navigation. The scientist can reply in their own words. |
| Planning | A request to discuss a plan can end in discussion. A count of pending actions no longer triggers an automatic plan. | Web chat supports `/compose` for an explicit plan. The composition service separates compilation, review and start. Starting requires the reviewed hash. Protocol order and real dependencies still apply. |
| Discovery and presentation | An agent can discover capability contracts independently of a journey map. Components opt into map presentation. | Required native reviews, registered destinations and startup checks remain. A client missing a required viewer must hand off to a capable surface. |
| Continuity | An ordinary exchange needs no prescribed sequence of pages. | The task runtime preserves source revisions, pending edits, checkpoints and review identity across navigation and reload. Existing creation paths, saved plan readers, progress writes and the public dispatch endpoint remain. |

**Do not delete the journey subsystem wholesale.** A checkpoint can protect an unfinished edit. A procedure can require ordered operations. Neither requires the application to predict the scientist’s next sentence. See the [journey audit and implementation follow-up](journey-retirement-audit.md), [task runtime](../server/src/agent-runtime/AgentTaskRuntime.ts) and [composition service](../server/src/agent-runtime/CompositionService.ts). The audit’s original findings describe the earlier system.

## 2. Two audiences, two documents

| Document | Who reads it | What belongs there |
|---|---|---|
| [Engineering principles](computable-lab-principles.md) | Developers and coding agents at startup | The 25 numbered principles, compiler boundaries, component ownership, conversation policy, examples and acceptance checks. Existing links retain their numbers. |
| [Scientific principles](../config/agent/scientific-principles.md) | The scientific AI in CL and Pi-Lab | How context gives an observation meaning, how identity travels across labs, why provenance matters and how to preserve uncertainty. |

The [server prompt](../server/src/ai/universalPrompt.ts) reads the scientific file for interactive sessions and auxiliary jobs. The [Pi extension](../pi-lab/index.js) adds the same text to Pi’s system prompt. The launcher supplies [Pi-specific instructions](../pi-lab/profile/SYSTEM.md). Published Pi packages carry a snapshot taken at pack time.

Edit the shared file once. Requalify the server prompt with [the local measurement script](../server/scripts/qualify-prompt.mjs), update the [digest and measured budget](../server/src/ai/promptBudget.test.ts), restart the API and reload Pi. Repack standalone distributions. Version 5 measured 424 tokens on the configured Qwen provider, including framing and the probe. That measurement covers the permanent server prompt only.

## 3. Give the agent the tools and get out of its way

When an agent struggles, inspect what it could see before adding another instruction. Did the schema explain the distinction? Was the tool available? Did it return an actionable error? Could the agent verify the outcome? Preserve the tool trace and authorized local diagnostics for debugging. Keep routine diagnostics out of the scientist’s conversation.

The ontology search illustrated why this matters. An empty list once meant either “no match” or “a provider failed.” Qwen could not tell which. The shared resolver now reports provider status, partial results and truncation. That lets any agent decide whether to retry, narrow the search, use an alternate name or explain uncertainty.

Keep deterministic guarantees in the compiler and authorized services. They can check required fields, references, revisions and permissions. Scientific judgment still matters when deciding whether a particular ontology term identifies the intended substance. A successful compilation alone establishes neither scientific truth nor a completed action.

For new capabilities, start with the [component packaging guide](../components/README.md). A native owner declares its contract in `native.yaml` and binds an implemented handler via `handler.yaml`. A package can also expose a calculation preview in `component.yaml`. Keep reusable logic in the component and rendering in each client. Discovery, preview, authorization and execution are separate capabilities.

## 4. CLL, the Computable Lab Language

CLL gives agents and people a common way to inspect capabilities, query records and propose typed changes. The compiler resolves names and checks the proposed operation against registered contracts. Existing event drafts still use scientist-intent YAML in parts of web chat. CLL and those drafts coexist. Git-backed YAML records retain the durable history. The transcript is useful context, while a committed revision establishes what was saved.

Use one statement per `lab_query` call. Discover readable fields and writable targets separately.

```cll
SHOW KINDS;
SHOW WRITABLE;
DESCRIBE KIND material;
DESCRIBE KIND vendor_product;
SHOW COMPONENTS;
SHOW OPERATIONS;
```

For an inventory, query the typed tables. Join products to concepts using the ID in the structured material reference. Matching display names alone cannot establish the relationship.

```cll
SELECT m.id, m.name, m.status, m.class, m.ontology_links FROM material AS m LIMIT 50;
SELECT p.id, p.vendor, p.catalog_number, p.material_ref FROM vendor_product AS p LIMIT 50;
```

For a [material](../schema/lab/material.schema.yaml), `status` describes vocabulary curation. The separate `state` field tracks the governed lifecycle. A commit receipt establishes persistence. A committed material can still have `status: proposed`. Leave missing values unknown. Check partial results before claiming complete coverage.

For changes, use `lab_propose`. Related inserts can refer to earlier proposals by alias. Each approval is independent. Review the parent first. For an edit, read the current revision with `SHOW HISTORY OF @"record-id";` and supply it in `UPDATE … EXPECT REVISION …`. Re-read on a conflict. The same review path also supports publication intake. A saved citation alone does not prove that full text was retrieved.

See the [language specification](computable-lab-language.md), [insert contract](computable-lab-language-insert.md), [shared reads](../server/src/cll/chatRead.ts) and [review service](../server/src/agent-runtime/InsertReviewService.ts). Use live discovery to determine what the installed server supports.

## 5. Pi-Lab and the clofibrate test

[Pi-Lab](../pi-lab/README.md) is a Pi extension. Pi hosts the model and conversation. CL supplies scientific capabilities and review. The focused launcher selects the configured Qwen profile. From the checkout, run `./scripts/pi-lab` and use `/lab` to check connectivity and sign-in. Use `./scripts/pi-lab -c` to continue the last session.

| Tool | Purpose |
|---|---|
| `lab_query` | Discover contracts, inspect records and proposals, search materials and literature. |
| `lab_plate` | Render a plate from a file or authorized run or graph. Pin the graph revision for repeatable comparisons. |
| `lab_preview` | Inspect an operation or evaluate a calculation without committing it. |
| `lab_propose` | Compile proposed changes and queue them for human review. |

Offline mode supports local catalog discovery, file-based maps and previews. Live records and writes require an authorized connection. Ontology, vendor and literature searches may send terms outside the lab. Use public search terms and approved providers. Keep credentials out of chat and Git.

### What happened in the test

Given only “add clofibrate,” Qwen independently selected local, ontology and vendor searches. It corrected its own CLL syntax and identified the chemical as `CHEBI:3750`. These example queries illustrate that exchange. The agent chooses the order.

```cll
SEARCH materials FOR "clofibrate";
SEARCH ontology FOR "clofibrate";
SEARCH vendors FOR "clofibrate";
```

Qwen proposed a material using the ontology hit. It kept the supplier options separate. Replace the entire example handle below with the ontology result’s `anchor` from your own user session and workspace. A broader classification cannot establish exact identity. A vendor catalog entry can identify a proprietary product even if its concept has no ontology match.

```cll
INSERT INTO material(name, domain) VALUES ("clofibrate", "chemical")
  ANCHOR "hit-00000000000000000000000000000000" AS concept;
```

**The decisive moment came when the scientist typed “Approved.”** Qwen checked `SHOW PROPOSALS;` and found the proposal still pending. Only after the scientist approved it through `/lab-review` did CL return a commit receipt. Qwen then read back the saved record and verified the identity. No clofibrate-specific journey was needed.

The test workspace contained that record at handoff. Repeating the test should find it. Use a disposable workspace to test creation and verify both the pending and committed states.

## 6. Where to pick up

- **Inventory efficiency.** The follow-up used 17 individual reads and listed vendor products without checking their links. Try the two typed queries above and compare their coverage with the underlying records.
- **Regression checks.** The Pi-Lab tests, server prompt tests and type check passed at handoff. Seven [shorthand chat tests](../server/src/ai/AgentOrchestrator.shorthandChat.test.ts) failed with both the previous and current prompt. They cover library discovery, blocked graph review and formulation selection. Track these separately.
- **Acceptance test.** Give the same request to a different model or client. Compare the selected identity, source, proposed writes, review decision and saved revision. The words and order of tool calls can differ.
