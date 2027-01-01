> **What happened in the lab today?**

# Scientific Method and Knowledge

*Foundational design specification · 20 December 2026*

A scientist opens an experiment from last spring. The measurements are intact. The analysis can be repeated. One question remains. Why did the group spend the next three months pursuing a different explanation?

**Computable Lab should preserve enough of the investigation for a colleague to answer that question from the record.** What happened includes a change of mind, a prediction that failed, a disagreement left open, or a decision to stop. Sometimes the most important entry of the day is that a result everyone had been relying on can no longer settle the question.

This document defines what CL should remember, independently of the tools used to record it. It extends the [Foundational Principles](computable-lab-principles.md) and the [canonical knowledge-layer example](../docs/knowledge-layer-canonical-example.md). Its companion, [Computable Lab as an AI Harness](computable-lab-as-an-ai-harness.md), describes how people and software work with that knowledge. These are design commitments. Some will require further implementation.

## A project holds the investigation together

A project gives continuity to a question across experiments, papers, people and time. To explain why the work belongs together, preserve what the group was trying to find out, which explanations were in play and how each finding affected the direction of inquiry.

A project can contain several lines of inquiry. An experiment can inform several questions, including one nobody had thought to ask when the experiment began. A second project can cite the same observation and reach a different conclusion under different assumptions. Each interpretation belongs to its own context. Both should lead back to the same source.

The scientist may begin with a question, a surprising result, a paper, an exploratory comparison or a simple account of the day's work. Capture what is known while it is fresh. A missing rationale can remain open. Recording an observation should never require inventing a prior hypothesis or assigning it prematurely to a project.

## How an explanation changes

Consider a project comparing historical measurements from two sites. The team wants to understand why Site B reports higher values.

| Moment | What the team records | What changes in the investigation |
|---|---|---|
| Starting point | The working hypothesis is that the difference is a property of the sites. A competing explanation is that the two reporting systems represent values differently. | The team predicts that the difference will persist among comparable records. |
| Experiment A | The pooled records show higher values at Site B. | The comparison establishes a difference in the reported values. Both explanations remain plausible. |
| Experiment B | In records from the period when both sites used the same reporting system, the difference is absent. | The team qualifies its original hypothesis. The shared period is short, so a time-related explanation remains plausible. |
| Experiment C | Two exports of the same underlying observations disagree. The discrepancy accounts for part of the pooled difference. | The team accepts a reporting effect for those records. It withdraws the claim that site alone explains the full difference. |
| Next decision | Earlier records lack the information needed to establish comparability. | The next investigation asks how much of the apparent difference remains in records whose reporting history can be verified. |

Experiment A still says exactly what it said on the day it was recorded. Its significance has changed. Experiment C supplies evidence about the reporting systems, but the two exports share an origin and cannot count as two independent observations of a site effect.

The project should preserve the original hypothesis, the narrower revision, the alternative explanation, the unresolved gap and the decision that connects that gap to the next experiment. A reader should be able to follow this reasoning even if the narrative summary is lost.

## Give each part of the argument a clear meaning

These distinctions describe scientific meaning. Several can be expressed in the same record or interaction.

| Concept | What a later reader should be able to recover |
|---|---|
| Research question | What was unknown, why it mattered and the scope of the inquiry. |
| Hypothesis | An explanation under consideration, its assumptions, alternatives and revision history. It may draw on several claims. |
| Claim | A reusable proposition that different investigators can examine in different contexts. |
| Assertion | Who put a claim forward in a particular context, with what scope, expectation or conclusion. |
| Prediction | What someone expected to observe if an explanation held, and when that expectation was recorded. A prospective assertion can express it. |
| Experimental intent | Which uncertainty motivated this work, what distinction it was meant to clarify and what decision it might inform. |
| Observation | What a person or instrument recorded, under which conditions, with its source and limitations. |
| Analysis | How selected observations became a result, including exclusions, transformations and the version of the method used. |
| Evidence | How a cited observation, result or source bears on a particular assertion, with the reason and limits of that judgment. |
| Interpretation | Whose reading of the evidence connects it to an explanation, including disagreement and plausible alternatives. |
| Decision | What someone chose to pursue, revise, retain or abandon, on what basis, and what remains uncertain. |

A claim can recur without carrying a verdict from one experiment into the next. A context-specific assertion gives that claim a meaning that can be examined. An evidence judgment should explain why this source bears on **this assertion in this context**. A citation alone cannot supply that explanation.

## Two connected histories

The **Scientific Reasoning Graph** is the set of relationships through which a reader can follow a scientific argument. The **Event Graph** represents the operations and changes associated with the work. Together with observations and analyses, they let a reader travel in either direction.

```text
Question ── motivates ──► competing explanations
                              │
                       unresolved distinction
                              │
                       experimental intent
                              │
                       experimental design
                              │
                         planned events
                              │
                   compared with recorded events
                              │
                  observations and analysis
                              │
                       evidence judgment
                              │
                 interpretation and decision
                              │
                 revised or open questions
```

The connections describe relationships a reader can inspect. Real investigations branch, converge and double back. The diagram prescribes no order of data entry. Either history may be incomplete. A plan can be abandoned, a recorded event can differ from the plan, and a new interpretation can emerge from old data without any new bench work.

**Experimental intent connects the histories.** From a result, follow its sources back to the work that produced it and the question that motivated that work. From a hypothesis, follow its predictions forward to the evidence, disagreements and decisions that followed. Where a connection is missing, show the gap.

These are conceptual views over shared records. Existing claims, assertions, contexts, evidence, mechanism models and experiment narratives retain their roles. The project view connects them across investigations without duplicating the underlying facts or requiring a particular database.

## Preserve the difference between then and now

A faithful history distinguishes when something occurred, when someone recorded it, and when the group adopted or revised a judgment. A correction made today can describe an event from last month. It cannot become evidence that the team knew about the correction last month.

CL should support two readings of the same day.

- **As understood then.** Show the records available at that time, the explanations under consideration and the reasons recorded for the decision. Distinguish a source someone demonstrably used from information that merely existed.
- **As understood now.** Show the same work alongside later corrections, new sources, reinterpretations and withdrawals. Identify what changed the assessment and when.

Preserve the original observation alongside attributed corrections. Keep a prediction recorded before inspection distinguishable from an explanation formulated afterward. A retrospective account is valuable when labeled as such. Preserve the revisions of sources and analyses used in the original decision, even when a newer version is preferred.

In the two-site example, opening the day of Experiment A should recover the original comparison and the uncertainty the team recognized then. Today's view should also lead to Experiment C. Rewriting A to say the group already knew about the export discrepancy would destroy part of the scientific record.

## Keep uncertainty and disagreement usable

- **Preserve alternatives.** A revised hypothesis may narrow an earlier one, replace it or branch into several possibilities. A scientist can reopen an abandoned explanation and cite the new reason.
- **Distinguish kinds of negative results.** An interpretable observation contrary to a prediction, an inconclusive comparison, a failed measurement and a missing observation have different implications. Record which occurred and why.
- **Expose shared origins.** A paper, a summary and a reanalysis may all depend on the same observations. Make that dependence visible before anyone treats agreement as replication.
- **Preserve dissent.** Attribute interpretations and their scope. A project can adopt a working explanation while retaining a colleague's objection and the evidence behind it.
- **Allow no change.** A result can leave the group's view unchanged. A decision to pause or close a question is a legitimate outcome. No numerical tally of citations determines scientific truth.

## Institutional memory belongs to the lab

A project summary is an attributed account of the inquiry. It should lead to the underlying evidence, state which judgments the team has adopted, and distinguish them from suggestions. A colleague should be able to challenge or replace the account without losing the history it describes.

The lab must be able to retain and interpret this record outside the conversation, model or software version that helped create it. Preserve readable descriptions, stable references, source revisions, authorship and the meaning of relationships. Respect access rights when knowledge crosses projects. When a source is unavailable to a reader, communicate the limitation without revealing protected content or substituting a different source.

## The test of a useful project record

Give an authorized colleague the two-site project six months later, without its original conversation. Can they explain why the initial result was persuasive, which finding changed the team's view, why two exports count as one underlying observation, what the team still disputes and why it chose the next question?

If they can reconstruct the measurements but must find the original investigator to understand the change of direction, the record is incomplete.
