# Specifications

[What is computable-lab?](what-is-computable-lab.md) introduces the product. [Scientific Method and Knowledge](scientific-method-and-knowledge.md) and [Computable Lab as an AI Harness](computable-lab-as-an-ai-harness.md) describe how project reasoning, evidence, deterministic compilation and human review work together.

Read the [architecture handoff](architecture-handoff-2026-12-28.md) for the journey changes, CLL, Pi-Lab and the split between engineering and scientific guidance.

Start with [Engineering principles](computable-lab-principles.md), [Scientific principles](../config/agent/scientific-principles.md) and
[Biologist intent and surface design](biologist-intent-and-surface-design.md) for
the governing product rules: one coherent workflow per journey surface, evidence
before analytical choices, and consent tied to scientific consequence. The latter
records the 2026-11-29 policy revision; existing runtime behavior may await migration.

For new AI work, follow the [canonical AI harness architecture](ai-harness-architecture.md). It defines the universal prompt, isolated inference jobs, task state, discovery, compiler feedback and qualification for phases 5–10.

Then read [How the AI works with components, journeys and surfaces](ai-component-journey-surface-runtime.md) for the current end-to-end architecture: discovery, task ownership, navigation, journey progression, evidence, native review and execution.

| Document | Use it for |
|---|---|
| [Project reasoning and scientific memory](project-reasoning-implementation.md) | Follow a question through reviewed design, outcome, interpretation and hypothesis revision |
| [Observable-bound controls and empirical QMS](controls-and-empirical-qms.md) | Scientific evidence and review boundaries for controls |
| [Foundational Principles](computable-lab-principles.md) | Canonical philosophy and requirements for every workflow and page |
| [Biologist intent and surface design](biologist-intent-and-surface-design.md) | Governing workflow, layout, exploration and scientific-signoff policy |
| [Scientist-first analysis implementation plan](scientist-first-analysis-implementation-plan-20261129.md) | Planned shared policy/runtime migration and GC adoption |
| [Document intelligence and extraction performance](document-intelligence-performance-plan-20261217.md) | Draft corpus collection guide and benchmark plan for faster, source-backed document interpretation |
| [AI, components, journeys and surfaces](ai-component-journey-surface-runtime.md) | The full runtime explanation and worked workflows |
| [Scientific component contract](component-contract.md) | Normative component requirements, evidence snapshots, read tools and qualification |
| [AI drafting and native projection](ai-drafting-and-ui-projection.md) | The compiler/review design and its historical adoption notes |
| [Architecture of record](architecture-of-record.md) | Broader architectural decisions |
| [Genomics and experimental notes implementation plan](genomics-and-experimental-notes-plan.md) | Planned component adoption, shared project/run notes, oligo materials and assay evidence |
| [Genomics component contracts and project scope](genomics-component-contracts.md) | Implemented Stage 1 ports, optional project filing and identity rules |

Each specification states its implementation baseline or status. Some documents record earlier rollout stages. A documentation copy in an older checkout does not install newer runtime code; check the stated baseline before assuming the referenced implementation is present.
