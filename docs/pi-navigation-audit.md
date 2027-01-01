# Pi navigation audit · 2027-01-01

Principle 29 requires shared navigation under the scientist's permissions. This audit compares the 5223 API registry, the Pi web client's discovery list and the React router. Reproduce the inventory from the integration checkout with `node app/scripts/audit-pi-navigation.mjs http://127.0.0.1:5223/api`. The script reads the registry without a lab session. It matches route patterns and does not test access to individual objects.

## Results

| Registry category | Count | Finding |
| --- | ---: | --- |
| Listed by Pi | 18 | 17 produced a path from the Library with sample IDs and a test authorizer. Ingestion did not. |
| Required review | 8 | GC analysis, GC review, protocol workbench, oligo comparison, sequence alignment, sequence regions, primer design and sequence specificity. Pi filters these out before listing. |
| Unsupported parameters | 3 | Protocol review needs a record ID, oligo intake needs an alignment run ID, and record creation needs a node type. |
| Total | 29 | All registered entry paths match a browser route. |

The router contains 71 explicit path patterns excluding the catch-all. Registered entries cover 25 distinct patterns because several run modes share one route and multiple creators use the generic record route. The remaining 46 include redirects, aliases, developer screens and special flows such as Pi analysis. Counting these as 46 missing components would overstate the gap.

## Verified viewer path

The new `document-viewer` entry advertises a document selection and PDF or text display. Pi resolves a page, figure or table through CLL. Figure and table numbers are reading-order ordinals. Use an exact part ID and page for a particular caption. The browser rechecks the record, version, page and part through the existing authenticated selection endpoint before routing. The Library reader shows available text for documents without an archived PDF.

A Qwen web worker using a test catalog resolved the first figure to a pinned page and part. Separately, Chromium used the deployed registry, a test authorization callback and the real Library data to open the first figure of the Sahlgren paper on page 3. An authenticated end-to-end user turn remains unverified.

## Recommended order

1. Fix direct Gather discovery. The Pi resolver reinterprets a registered ID as English. “Open ingestion” matches both the ingestion surface and a paper-intake alias. Prefer the canonical Gather route and resolve registered IDs directly. Keep the scientist's project scope.
2. Register collection views for projects, runs, claims, lab entities and governance. Add explicit object bindings for claim, record, artifact and lab entity detail. Library and Gather access through legacy redirects obscures what the agent can actually open.
3. Extend the shared parameter contracts to the three unsupported cases. Validate object access and allowlisted node types through their existing owners. Expose the eight gated destinations as requests to start review, preserving confirmation and return paths.
4. Classify remaining utility screens, redirects and special actions before adding entries. Exercise discovery and the Pi resolver together for every listed destination. The existing browser matrix covers registered names but uses a disambiguated ingestion command, so it misses the failing Pi ID.

Opening a destination is distinct from permission to act there. No additional write, signing or approval privileges are needed for this work.
