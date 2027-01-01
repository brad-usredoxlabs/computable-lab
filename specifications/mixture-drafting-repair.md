# Recover an omitted mixture composition before asking the scientist

An AI shorthand document can be structurally valid yet omit a scientifically
stated composition. For example, an addition naming a concentration of a solute
in a solvent may arrive with just a scalar material label. The existing compiler
correctly bars an unresolved mixture, but sending that whole phrase to material
creation asks the scientist to repair the model's extraction.

On shorthand drafting surfaces, compiler facts declaring an unrealized mixture
trigger one extraction-only model correction before a clarification is returned.
The correction includes the original request, rejected shorthand, and compiler
facts. The model must preserve the requested volume, labware and selected wells,
and supply individual component labels, roles and explicitly stated quantities.
The corrected shorthand passes the ordinary parser and deterministic compiler.
The harness never splits arbitrary chemistry prose or invents concentrations,
fractions, identities, preparation quantities or scientific defaults.

Guidance, triggering reasons and failure wording live in drafting policy YAML.
A repeated unresolved mixture after this one correction returns an actionable
failure with no material-creation door and no events. Other legitimate noun or
scientific clarifications still follow their existing paths. A successfully bound
saved preparation is not re-extracted. Resolving component identities continues
to fold deterministically without another model call. Compilation and correction
write no scientific records and do not apply events.

The same bounded correction applies when the compiler reports a missing target
well slot but the editor has supplied a nonempty well selection. This uses the
declared context paths and preserves explicit user targets. No selection means
the usual wells clarification remains necessary. Unknown and ambiguous material
identities both carry the declared acquisition journey, with candidates preserved
and no automatic identity choice. Lookup failures never offer a creation journey.

Verify the user's exact six-well scalar shorthand followed by a corrected
composition, both components resolved, one component already known, repeated bad
extraction, ordinary unknown material, and an existing saved formulation. Verify
the live inference path on 5193 with disposable conversation state.
