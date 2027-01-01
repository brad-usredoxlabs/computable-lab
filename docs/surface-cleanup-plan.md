# Simplifying navigation and component registration

Based on the [retirement audit](surface-retirement-audit.md), [Pi navigation audit](pi-navigation-audit.md) and [principle 29](../specifications/computable-lab-principles.md). This is an implementation plan. The baseline is the 5223 integration checkout on 1 January 2027.

## Outcome

A scientist can ask Pi to open an object, follow a bookmark or click in the application and arrive at the same authorized selection. The scientist can inspect it, discuss it or request a change. CL preserves the evidence, validates the request and obtains any required human decision. Adding a capability should not require adding a page.

Keep three responsibilities in the existing registries and component bundles.

| Responsibility | Owner | Example |
| --- | --- | --- |
| Capability | Component declaration, compiler and service | Create an equipment record |
| Surface | Browser route and typed selection | Record editor, equipment selected |
| Action | Existing operation or navigation request, with context and review requirements | Prepare a draft for review in that editor |

Reuse IDs, contracts, CLL and Pi tools. Avoid a second action registry, a new orchestration engine or model-specific prompt rules. The web client owns URLs. CLI callers can discover and use authorized capabilities without a browser. Keep Control, Stewardship and Scientific Authority independent throughout.

## 0. Capture the baseline before changing behavior

- Extend [the audit script](../app/scripts/audit-pi-navigation.mjs) to exercise the Pi resolver with representative selections alongside the existing browser matrix. Record actual final destinations after redirects and distinguish direct links, review requests, missing context, access denial and compatibility aliases.
- Save test fixtures for the 29 existing IDs, 17 adapter associations, representative old URLs, active tasks, review receipts and document pins. Use synthetic records. Compare capabilities and denial reasons before and after each migration.
- Add regression cases for ambiguous ingestion, bare paper intake versus a pinned evidence link, protocol draft restoration, a handoff without a task and a stale document version.

**Exit gate** — Reproduce today's failures. Verify that an unauthorized actor cannot open restricted content or reuse another actor's review.

## 1. Fix discovery and routing first

Deliver this independently on 5223. Keep existing registrations intact.

- Add direct Library shelf and Gather destinations in [surfaces.yaml](../schema/registry/surfaces/surfaces.yaml). Keep document-viewer for saved selections. Preserve search terms, batch IDs, project scope and existing document links where supported.
- Extract one ID-based resolver for Pi and native navigation from [piNavigation.ts](../app/src/agent/piNavigation.ts) and [chatNavigation.ts](../app/src/agent/chatNavigation.ts). Match human phrases only at the language boundary. An exact ID must never turn into an English command for a second lookup.
- Return canonical IDs from [Pi discovery](../pi-lab/client.js). Accept legacy IDs on input. Resolve bare knowledge to Library, bare ingestion and bare paper intake to Gather. Route saved review, draft and task state to its existing owner before applying defaults.
- Use declared selection types for protocol review, oligo intake and record creation. Validate record, alignment and allowed node type respectively. Expose a review request for gated surfaces when supported. If a prerequisite is absent, explain what is missing and preserve the current page.

**Exit gate** — From Library, Pi can open Gather without disambiguation, return to the shelf and open a pinned figure. Each listed destination either opens or returns an explicit prerequisite. No unresolved spinner, arbitrary URL, automatic save or bypassed review.

## 2. Separate component admission from presentation

This phase precedes removal of any adapter-bound entry.

- Trace the surface requirement through [InteractionAdapters](../server/src/agent-runtime/InteractionAdapters.ts), [ComponentCatalogue](../server/src/agent-runtime/ComponentCatalogue.ts), [TaskProjection](../server/src/agent-runtime/TaskProjection.ts), component declarations and generated bindings. Change source declarations and regenerate derived files.
- Report capability installation separately from available presentation and review paths. A capability can use a shared editor, a dedicated viewer or no browser UI. Existing declarations keep their current behavior until explicitly migrated.
- Preserve schema, handler, policy, provenance, consent and review checks. A missing required reviewer or editor blocks that operation with an explanation. It must never enable automatic acceptance. Keep the exact saved task and revision when resuming.
- Pilot equipment creation in the generic record editor. Compare field validation, physical existence attestation, actor, revision and receipt with the existing flow. Exercise both Pi and manual entry before migrating another component.

**Exit gate** — A test component with no screen can expose an authorized read. Two creation actions can share one editor. Removing an optional link leaves capability availability unchanged. Removing a mandatory review path prevents the write. All 17 existing associations are accounted for.

## 3. Consolidate the visible workspace

- Present one Run destination. Preserve protocol planning, event design and execution as explicit modes. Preserve acquisition as a section. Keep the four old IDs as compatible links, including all return destinations and pending edits. Opening execution must never execute a step.
- Finish the equipment migration. Offer Add oligo inside its comparison, preserving alignment, draft, cancel and return. Offer protocol attachment inside the run only with the required saved revision and valid task. Keep explicit acceptance and defer.
- Retain Protocol Workbench and correct the stale restoration-only description. Both the run navigation pane and procedure draft still use it.
- Apply the same registration pattern to gaps in priority order. Begin with Dashboard, project and run collections, claims, lab entities and governance. Follow with record and artifact detail and Pi Analysis. Check existing contextual links first. Preserve sensitive settings and signing boundaries.

**Exit gate** — Native and Pi navigation round-trip to identical selections across reload, back, cancel and return. A pending review or changed active object prevents a late navigation from moving the scientist elsewhere.

## 4. Finish the paper workflow

- Gather owns search, acquisition, retries, supplements and notifications. Library owns the document, versions, pages, figures, tables and citations.
- Move evidence selection and claim review from [PaperIntake](../app/src/literature/paper/PaperIntake.tsx) into [the reader](../app/src/library/Reader.tsx) incrementally. Reuse the existing save and review operations. Start with opening an existing draft, then support new selections, edits, attribution and save.
- Preserve quoted text, document version, page or anchor, authorship and links between evidence, assertions and claims. Preserve disagreements. An abstract-only record must clearly limit what can be cited. Keep old draft links functional until every state has a tested equivalent.

**Exit gate** — In Chromium, open an older edition, select evidence, leave, resume the draft, review and save once. Confirm the receipt and exact citation. Repeat with unavailable full text, a revoked source and a changed revision. Never silently substitute the latest edition.

## 5. Retire obsolete hosts and guard against drift

- Replace internal links before deleting a host. Check task projections, saved drafts, tab restoration, bookmarks, tests, YAML references and any available route usage. Missing telemetry does not demonstrate disuse.
- Retire only the superseded entry or host once its replacement passes the gates. Keep lightweight redirects and ID mappings for durable links. Preserve the 19 retained capabilities unless separate evidence supports another change.
- Add a CI check covering component discovery, Pi destination resolution, page ownership and required review. Every new scientist-facing route needs a registered destination, a documented parent action or an explicit classification as a redirect or utility. Check role-specific access without disclosing restricted records.

**Exit gate** — No lost capability, broken supported link, inaccessible draft or weaker authorization. Publish a before-and-after inventory of canonical destinations, aliases, contextual actions and outstanding exceptions.

## Rollout and rollback

Ship each phase as a separate change. Use the 5223 integration instance first. Before restarting it, check for active work. Verify API health, discovery, authenticated Pi navigation and browser rendering after deployment. Run the app and server typechecks, registry and component admission tests, Pi web tests, navigation matrix and affected feature tests.

Keep the old route and task reader available during each migration. If a check fails, restore the previous mapping or host and rerun the failed case. Preserve all scientific records, task IDs and audit receipts. Avoid destructive data migration. Do not reintroduce the Classic chat harness for rollback.

**First deliverable** — Baseline fixtures plus canonical Library and Gather navigation. Demonstrate “Open Gather”, “Show my Library” and “Open Figure 1 of this paper” in the same authenticated browser conversation before beginning component admission changes.
