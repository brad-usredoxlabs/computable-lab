# Working associations

A scientist can use a readable library source in a run before adopting a controlled record. See §17 of computable-lab-principles.md.

## Existing responsibilities

UniversalController owns destination context and clarification turns. SourceReadService and record authorization govern discovery and access. RecordRevisionService identifies the document revision. The personal scientific workspace persists private choices and runs discovery jobs. Protocol Workbench retains its authoring checkpoint, edits and reviewed snapshots. The workstate compiler and governed draft adapters retain authority over permanent changes. Schema lifecycle definitions and QMS guards continue to govern controlled records.

## Contract

Resolve the requested role, saved document and run. Ask for ambiguous choices. Store the actor, run identity, role and source revision in the personal workspace. Recheck access and source freshness when reading. A run can change during planning. A source revision change requires renewed selection. Never silently replace a different source or edits. Removing a working link leaves records and authoring history intact.

Show evidence immediately when available. Background preparation can enrich evidence for the exact same actor and revision. It cannot revise an authored procedure, select a branch, publish a recipe, or generate events. Show one procedure at a time, preferring the selected attached revision. Keep provenance distinct from readiness. An explicit governed operation goes through the existing editor and QMS.

## Current scope

The role registry lives in `server/src/workspace/associationRoles.ts`. A protocol reuses the run's source workbench checkpoint. A formulation is a document association, with no inventory writes. Each person can hold one source per role on a run. Use the workbench for procedure edits and the existing review path for permanent attachment.

Discovery records source outlines by actor and revision. Numbered lists retain their heading and page. Separate headings are displayed as sections without inferring a parent step. The immediate outline covers up to 120,000 characters and 300 rows per role. The run pane can also show a completed, matching protocol extraction for unstructured sources. A read never starts model inference. Automatic discovery continues to respect reference-only intake and the existing job size limits.

## Regression checks

- Submit the same request from a run, project and workbench. Where a run is missing, select an offered destination.
- Confirm that a repeated request leaves run content and authoring choices unchanged. Confirm that revoked access and changed source revisions suppress old evidence.
- Open a reviewed run and check the selected revision, step focus, source on hover or keyboard focus, expandable sections and the readiness disclosure.
- Resolve a formulation by its indexed heading, then remove the link. The procedure and saved records remain available.
