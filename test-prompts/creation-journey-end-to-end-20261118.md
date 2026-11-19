# DMEM creation and return — browser receipt, 2026-11-18

Implemented the vendor/ontology door of `creation-journey.md`: interrupt the original chat request, search actual ontology and vendor sources, explicitly accept a concept or a concept-linked product through the existing record owner, return by saved identities, preview, and separately Apply. The original plate, 32 selected wells A2–H5, and 100 µL per well survive the detour.

This is a slice of the journey. It does not certify the entire creation-journey document or every prompt in the corpus.

## Verified in the browser

Live React app: <http://127.0.0.1:5396>. API: `127.0.0.1:3296`. Both use the journey worktree and independent disposable records, copied from the pre-DMEM test snapshot. Main application data was not changed.

The two original requests were parked before creating DMEM, on different runs and scoped threads. Both used the exact prompt **“Add 100uL of DMEM to each well.”** and a native 96-well plate selection of A2–H5. Search showed both `NCIT:C185409` (Dulbecco's Modified Eagle Medium) and the distinct DMEM/F-12 result; the exact NCIT term was explicitly chosen.

| Path | Run | Saved result | Result after Apply and reload |
| --- | --- | --- | --- |
| Ontology only | `RUN-2026-11-18-run-wk0w` | `MAT-ncit-ncit-c185409`, class `NCIT:C185409`; no vendor or inventory invented | Original graph `EVG-mwm04h23-9gw4`: 32 additions plus its original placement event. A2 tooltip: **100.0 µL**, **Dulbecco's Modified Eagle Medium**. |
| Named vendor product | `RUN-2026-11-18-run-k1ci` | Same concept, with `VPR-sigma-aldrich-d6429-500ml-4c8l`, Sigma-Aldrich `D6429-500ML`, package `500 mL` | Original graph `EVG-mwm5ffi7-3tnq`: 32 additions plus its original placement event. A2 tooltip: **100.0 µL**, **DMEM - high glucose**. |

For each path, the saved graph still contained only the original placement while the native 32-event preview was staged. Apply persisted all 32 additions, at exactly A2–H5, with no second plate. Reload retained the graph and the original conversation. The product path stores the chosen item under `vendor_product_ref`, preserves its product layer in the composition snapshot, and links the product to the separate material concept.

Sigma's in-app catalog search returned **HTTP 403**. The vendor test therefore entered the name, catalog number, package size and URL manually in the existing builder, using the actual [manufacturer's D6429 page](https://www.sigmaaldrich.com/US/en/product/sigma/d6429). This verifies manual vendor entry and return; it does **not** claim successful automatic Sigma extraction or SDS archiving.

## Recovery and integrity checks

- Searches and term selection created no domain record. Creation required the explicit acceptance control.
- The real material-create response was deliberately dropped **after** the API committed it. Reload and acceptance recovered that same concept: one create request total.
- The real product-create response was also dropped after commit. Reload restored the form and product identity; acceptance recovered that same product: one product create total.
- The API was restarted between creation and preview. Each return restored the durable compiler intent and original selection. Return compilation reported **no model call**.
- The ontology preview was additionally lost through a reload. Its original clarification recovered the same pending instruction without a graph write or another creation.
- When the model omitted `targetWells`, recovery folded the saved rectangular selection through the existing declared well-answer control. It did not infer addresses from a material name or request another model extraction.
- Unit checks reject changed product/concept revisions, a changed or missing origin, the wrong user/conversation, and an answer naming a different record. Concurrent recovery acknowledges one output. Same-product events on different plates remain ambiguous without a request-to-event join.
- A successful Apply consumes the material-return handoff. A discarded or interrupted preview retains it for recovery.
- The previously completed real **Thermo A58941** case was reopened against the updated API: one 384-well placement, capacity still unknown, original thread intact. See [the Prompt 1b receipt](prompt-1b-end-to-end-20261118.md).

## Validation

- **103 app tests passed** across 21 focused files. A subsequent five-file check covering the changed chat and ingestion surfaces passed all **47 tests**.
- **35 server tests passed** across 10 focused files, including real compiler emission, answer folding, material identity/layer handling, and both checkpoint paths.
- The broader app run also encountered two existing failures in `DeckSurfaceChat.ghost.test.tsx` (`chat-preview card never appeared`). Both were reproduced in an isolated checkout of unchanged baseline `659e22a3e`, with the same errors. They are not counted as passing.
- Typechecks retain the existing **10 app / 6 server diagnostics**, with no added diagnostics attributable to this change. They are not globally clean checks.
- `git diff --check` passed.

Local browser scripts, SSE responses, final records, screenshots, and validation logs are under:

`/home/brad/.local/state/computable-prompt1b-eqrimdk1/evidence/dmem/`

Screenshots `05`/`06` show ontology preview and persisted tooltip; `09`/`10` show product preview and persisted tooltip. The final result receipts are `ontology-result.json` and `vendor-result.json`. Configuration and credentials are excluded from these artifacts and from Git.

## Remaining journey work

Automatic vendor document/SDS acquisition and NAS archiving, the full ontology relation editor sequence, local formulation creation, receiving/inventory attestation, and the local product/sample branch remain separate slices. The existing product builder's document controls remain available, but their complete automated path was not exercised or certified here. The generic capability catalogue's availability flags have not been promoted by this browser receipt.

Follow-up: [Prompt 2a's formulation and prepared-stock receipt](prompt-2a-end-to-end-20261118.md) now covers the single-active local formulation and explicit preparation-attestation path. The remaining-work list above describes this earlier receipt's scope.
