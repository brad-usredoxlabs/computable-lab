# What is computable-lab?

*Product definition 1.0 · November 2026*

Computable Lab is an AI harness for biology. The scientist sets the goal. One [conversation per tab](../compiler-specs/12-conversation-ownership.md) directs the workspace as the scientist moves between tools.

It is a workspace for recording what happened in the lab and tracing what we believe back to the experiments that give us reason to believe it. A scientist can start with the question on the bench today. Months later, a colleague should be able to open the result, find the plate it came from, see what went into the wells, and understand why anyone thought the comparison mattered.

## One experiment, from setup to result

Start a new experiment. Place a plate, select the wells, choose the materials, and lay out the additions and incubations. Connect the instrument result run to that plate. A well address now gives the reader a way back from a measurement to the history of the sample that was measured. The record distinguishes what the scientist planned, what someone recorded doing, and what the instrument observed.

The scientist can work directly on the plate or describe the task to the AI. Suppose they select a group of wells and ask to add a medium the lab has never recorded. The AI can open the material form and fill in what the sources establish. A supplier’s catalogue identifies a product. An ontology term identifies the medium even when all the scientist has is a handwritten bottle label. The supplier of that bottle can stay unknown.

This is what a **journey** is for. Once the scientist resolves the material, the application brings them back to the same plate, wells, and requested addition. They can see exactly what would change. A deterministic compiler checks the proposal against the lab’s declared rules, and the scientist can accept, revise, or reject it in the ordinary editor. Saving the material completes that part of the work. Applying the addition is a separate decision. [Journey architecture and worked examples](ai-component-journey-surface-runtime.md)

## Why do we believe what we believe?

Imagine opening an old plate and finding a group marked “positive control.” Three things are worth recovering. What was this group meant to check? Why did we expect that response under these conditions? What did the readout actually show? If the control failed, the first two answers still matter. They may explain why the experiment could not settle the question.

The knowledge layer gives those answers a durable form. A claim can recur across experiments. An assertion says what a scientist expects or concludes about that claim in a particular context. Evidence cites the result and records how it bears on the assertion, including a contrary or inconclusive finding. Someone revisiting the work can examine the basis for the judgment and reach their own. [Worked knowledge-layer example](../docs/knowledge-layer-canonical-example.md)

## Principles we carry forward

- **Start with what the scientist knows.** A generic plate is a legitimate starting point. When a scientist specifies a particular product, lot, formulation, or aliquot, preserve that identity. Ask for more detail when it changes a decision.
- **Keep the context that gives a result its meaning.** For a material made in the lab, its ingredients and preparation history are part of its identity. For a control, preserve the readout, comparison, and expected response.
- **Give the lab custody of its work.** Use shared ontology terms and explicit local terms. Keep records and the rules for interpreting them in open, readable YAML so a lab can use them beyond one vendor, instrument, or AI model.
- **Make scientific decisions visible.** The same experiment can be exploratory or governed by a quality system. In either setting, record the source of a fact and who made a decision. Where policy requires independent review or a signature, that decision belongs to the authorized person. [Foundational principles](computable-lab-principles.md)

The first milestone connects an experiment to its result. The next is to make reasoning across many experiments and papers as natural as working on one plate. That means building a literature-backed knowledge base and making it possible to ask, “Where else did we see this, under what conditions, and where did it fail?”
