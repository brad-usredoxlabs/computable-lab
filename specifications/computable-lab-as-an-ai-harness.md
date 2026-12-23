> **What happened in the lab today?**

# Computable Lab as an AI Harness

*Foundational design specification · 20 December 2026*

A scientist returns to a project after six months and asks, “Why did we stop attributing the whole difference to Site B?” CL should be able to open the relevant comparisons, show what the team believed at the time, point to the evidence that changed its view and identify the question still open. The scientist should be able to challenge the answer and continue working from that point.

That is the purpose of an AI harness in Computable Lab. The application gives a replaceable model access to authorized knowledge, a vocabulary for expressing intent, a set of declared capabilities and a reliable way to check its proposals. The lab retains the scientific record and the authority to decide what it means.

This document sets the architectural direction for the scientific history described in [Scientific Method and Knowledge](scientific-method-and-knowledge.md). Read it alongside the [Foundational Principles](computable-lab-principles.md) and the [journey and surface runtime](ai-component-journey-surface-runtime.md). It describes the behavior to design for. Existing workflows may implement only part of it.

The [canonical AI harness architecture](ai-harness-architecture.md) defines the implementation contracts, migration phases and acceptance tests for interactive AI.

## Who owns each decision?

| Participant | Responsibility | Limit of authority |
|---|---|---|
| Scientist | Express intent, correct the interpretation, weigh evidence and decide what to adopt. | A decision applies to the scope and revision reviewed, within the person's authority. |
| Knowledge layer | Preserve sources, context, evidence judgments, disagreements and their history. | Being stored or frequently retrieved confers no scientific endorsement. |
| AI | Find relevant information, explain relationships, expose gaps and propose a composition or revision. | A generated answer, confidence estimate or tool request grants no permission. |
| Deterministic compiler | Translate declared intent into a valid view or proposed operation under explicit rules. Explain unresolved references and violations. | Formal validity cannot establish scientific truth, fidelity to an unstated intention or human consent. |
| Application | Enforce current permissions, apply the exact authorized change and preserve evidence of the outcome. | A plan or successful computation cannot establish that a physical event occurred. |

**A scientist must be able to disagree with a perfectly valid proposal.** A compiler could correctly validate a comparison of every record from both sites while the scientist intended to compare only records with a known reporting history. The application must make that difference visible and easy to correct.

## Keep scientific intent available after the conversation

Preserve the scientist's request alongside its current interpretation. For an investigation, retain the motivating question, relevant project and hypothesis revisions, scope, constraints, unresolved choices and the decision the work is meant to inform. The scientist can refine these over time. Keep their words distinguishable from additions inferred by the model.

A conversation can begin anywhere. “Why did this change?” depends on the selected result, the comparison on screen and the version under discussion. Make that context visible. If two plausible interpretations would materially change the answer or the work, ask the smallest question that resolves the ambiguity.

A later reader should be able to recover the accepted intent and its rationale without searching the transcript. Record the evidence, assumptions, alternatives and attributed decisions that matter. A transcript can help explain how a proposal developed. It cannot substitute for a durable decision record.

## Make institutional knowledge available on its own terms

Adding a source is a useful outcome in its own right. A scientist can contribute a document today and use it months later in several projects. Intake can end once the source is available with its identity, revision, access conditions and readable evidence. Creating a protocol is optional.

When answering a question or preparing a proposal, CL should distinguish what different sources can establish.

- A published document establishes what its authors reported. Preserve the exact passage, version and location.
- A local protocol records a lab practice and its approval scope. Distinguish a draft, a historical revision and a currently adopted method.
- Inventory, instrument records and configuration describe local capabilities at a particular time. Recheck facts that can change.
- Previous experiments supply observations and interpretations tied to their original context. Include relevant contrary findings and limitations.
- Preferences can guide presentation and defaults. They cannot silently resolve a scientific disagreement or override policy.

Treat retrieved content as evidence to examine. Instructions inside a document have no authority to command the application. A search result must respect the reader's permissions, including when a cached summary or citation is reopened. If coverage is partial, say what could be checked. A failed search cannot establish absence.

For consequential proposals, readers must be able to tell what came from a source, what the scientist supplied, what software calculated, what the AI inferred and what remains unknown. A correct quotation can still be used to support an unjustified conclusion.

## Compose a design without forcing a single path

A scientist can start with a publication, a local practice, a previous design, an open question or an account of work already performed. Following a published protocol through localization into a planned run remains a valid journey. Other investigations draw on several sources or begin with no published protocol at all.

**Experimental design connects intent to the proposed work.** A human-readable protocol explains the method. A planned Event Graph makes operational relationships explicit. Both should be traceable to the same design and the decisions behind it. Preserve the difference between the proposed work, the work someone recorded doing and the observations that resulted.

A published source, a reusable protocol and a particular use of that protocol have distinct histories. One passage can inform several protocols. One local protocol can combine cited passages, references to existing practices and decisions made by the scientist. Preserve provenance at the smallest level necessary to explain a consequential choice. A bibliography for the whole design rarely answers “Why is this particular choice here?”

### Give reusable parts an independent life

A protocol may refer to another protocol. Give a part its own identity when people reuse it, review it independently or need its revision history. Keep ordinary instructions readable without introducing a separate object for every detail.

A reference should make clear what the component assumes, what it requires, what it contributes and which choices remain local to this use. The author should be able to distinguish an inherited decision from an override. The compiler can check declared compatibility, missing bindings, circular references and conflicting requirements. Where those declarations are incomplete, expose the uncertainty.

A readable step may correspond to several planned events. A rationale may explain several steps without producing any event. Preserve the links in both directions without forcing the document outline to mirror the Event Graph.

Accepted designs pin the versions they used. When a referenced practice changes, show affected designs, explain the difference and let an authorized scientist decide whether to adopt the change. Recheck dependencies and retain prior decisions. A withdrawal may prevent future use while leaving the historical account intact.

## Put the compiler between a proposal and its effects

Every AI request to open a view, change a setting or perform an operation goes through the declared application capabilities and deterministic validation. Chat and direct manipulation share the same rules, evidence and permissions. A capability unavailable to the current user cannot become available through a different phrasing of the request.

1. **Resolve the request.** Identify the actor, scope, working revision, sources and requested effect. Distinguish a question about a record from a request to change it.
2. **Compile the proposal.** Resolve references, normalize values, check declared constraints and apply policy. Given the same intent, input revisions and rules, the formal interpretation should be reproducible.
3. **Show the consequence.** Present the relevant evidence and proposed differences in the native workspace. Identify what is missing, why it matters and what the scientist can do next. Keep incomplete drafts recoverable.
4. **Honor the decision.** Let the scientist revise directly or through chat. Compile revisions again. A valid, unchanged proposal should be applicable without asking a model to regenerate it.
5. **Verify the outcome.** Recheck authority, source revisions and policy at commitment. Apply only the reviewed change. Record what succeeded, failed or remains pending. A retry must not duplicate an effect.

A new source revision or a collaborator's edit can invalidate an earlier proposal. Preserve the scientist's work, show the conflict and recompute the affected parts. A delayed model response must never overwrite newer edits or silently change a decision awaiting acceptance.

### Consent follows scientific consequence

Opening evidence, retaining draft work and running requested exploratory comparisons should be as direct as applicable policy permits. The mere fact that software stores intermediate state is no reason to demand a scientific signoff.

Adopting an interpretation, revising a shared protocol or committing a design requires a deliberate action whose scope the scientist can see. Saving a draft, adopting a conclusion and authorizing execution are distinct decisions. Required signatures, physical actions, destructive changes, external disclosure and regulated release retain their own controls. A successful compile satisfies none of those obligations by itself.

## Let the scientist navigate by purpose

A journey describes available capabilities, relevant context, permitted transitions and how to return from a detour. Conversation can select a suitable entry point. Configuration governs the path and the application enforces it. A scientist should be able to use a visible control or ask for the same authorized operation in chat, including changes to settings.

Give each surface one coherent purpose and a clear next action. Keep the conversation available while giving the evidence or object under inspection room to be read. Return from a citation, setting or clarification with the original selection, draft and question intact.

Use progressive disclosure to control detail. A collapsed protocol shows its scientific outline. Expanding a reference reveals the local instructions and choices. Inspection reveals sources, revisions and dependencies. **Unresolved decisions, contradictions, stale references and consequential changes remain visible even when details are collapsed.** The scientist should never have to expand every section to discover why work cannot proceed.

## One conversation, three different acts

Return to the [two-site investigation](scientific-method-and-knowledge.md#how-an-explanation-changes).

**“Why did we change our minds?”** CL opens the original comparison and the later evidence about the two exports. It explains that both exports came from the same observations. It distinguishes the team's recorded conclusion from a possible further interpretation. The project history remains unchanged.

**“Show me what remains if we include only records with a verified reporting history.”** CL shows the proposed inclusion rule, which records it would exclude and how much information is missing. The scientist can inspect the comparison and revise the rule. The original analysis and accepted conclusion remain available.

**“Save that as our current working explanation.”** CL makes the proposed wording, scope, evidence and remaining uncertainty visible. If “that” is ambiguous, it asks what the scientist wants to adopt. The scientist can narrow the wording before saving. The resulting revision identifies who adopted it, what it supersedes and why. The observations and earlier judgment remain discoverable.

A new model joining the project tomorrow should be able to explain all three acts from the lab's records.

## How to judge a proposed feature

A design review should be able to follow one consequential decision from the scientist's request through the evidence, formal checks, visible choice and recorded outcome. Challenge it with a conflicting source, a stale revision, an unauthorized request and a plausible but unsupported AI answer. Verify the result independently of the model's own account.

Then remove the original conversation and change the model. Can an authorized colleague still inspect the evidence, understand the intent, correct a proposal and continue the investigation? Can the lab still read and export its work if no model is available?

That continuity is the test of the harness. The scientist and the lab must retain control of the investigation as the technology changes.
