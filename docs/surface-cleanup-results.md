# Navigation and review inventory

1 January 2027 · [Plan](surface-cleanup-plan.md) · [Original inventory](surface-retirement-audit.md)

The registry describes destinations, aliases and contextual actions. Its size does not measure how many pages a scientist has to navigate. The main menu stays at Dashboard, Projects, Gather, Library and Analyze.

| Measure | Baseline | Current |
| --- | ---: | ---: |
| Browser route patterns, excluding the catch-all | 71 | 72 |
| Distinct patterns covered by registered paths and entry paths | 25 | 39 |
| Registered IDs | 29 | 45 |
| Adapter associations | 17 | 17 |
| Direct Pi destinations | 18 advertised, 17 resolved | 28 resolved |
| Pi entries explaining a prerequisite | 0 | 9 |
| Browser patterns outside the registry with no explicit audit classification | 46 | 0 |

The extra route restores the original `/knowledge` bookmark. The 33 routes outside the registry consist of five redirects, seven utilities and 21 child or compatibility routes. The [audit](../app/scripts/audit-pi-navigation.mjs) lists each owner. Utility classification grants no access.

## What changed

- **Gather** owns source acquisition. Bare ingestion and paper intake go there. Search terms, batches and project context survive compatible links.
- **Library** owns the shelf, pinned documents, paper drafts and evidence review. Select evidence carries the edition, page and selected part. Switching pages clears a stale part. Claims continue through the existing reviewed operations and publication receipts. Missing or revoked pins never select a newer edition.
- **Run** is one Pi destination. The modes planning, design, execute and acquisition preserve the former IDs run-plan, run-design, run-execute and results. Opening a mode performs no experiment.
- **Record creation** exposes equipment as an editor preset. The native task retains its reviewer, attestation, revision and receipt. A manually opened form also requires confirmation. The standalone form remains a manual record write with its existing provenance.
- **Other direct destinations** include the dashboard, collections, governance, personal access, Pi Analysis, authorized record and artifact detail, protocol review and the existing search and authoring screens.

The eight compatible Pi IDs are the four Run modes, knowledge, ingestion, paper-intake and equipment-create. The nine contextual entries are gc-analysis, gc-review, oligo-comparison, oligo-intake, sequence-alignment, protocol-handoff, sequence-regions, primer-design and sequence-specificity. Protocol Workbench remains a native run review. Pi can explain a required review without launching or accepting it. Existing tasks and handoffs retain their owners.

## Limits and verification

Keep legacy readers for unpinned tasks, partial sources and specialized intake state. Keep the 19 capabilities identified for retention. There is no usage evidence justifying removal of their implementations. No scientific data migration is required. Roll back a mapping by restoring its previous entry path and the corresponding client discovery behavior together.

Run `node app/scripts/audit-pi-navigation.mjs --check` against the checkout and `node app/scripts/audit-pi-navigation.mjs http://127.0.0.1:5223/api` against the service. The inventory checks declared routes and adapter contracts. The [CI workflow](../.github/workflows/pi-lab-web.yml) separately exercises Pi discovery through the web resolver, denial paths, the navigation matrix, component admission and Chromium workflows. The authenticated Pi test uses a scripted provider in a temporary lab. The paper browser test uses a synthetic PDF. Chromium also simulates a newer edition, a missing pin and revoked access. Separate component tests cover stale responses and abstract-only records.
