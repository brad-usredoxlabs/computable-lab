# Prompt 1b end-to-end verification

The actual Thermo A58941 prompt now passes through creation, interruption recovery, return, preview, Apply and reload in the run workspace's Event Editor. This follows the partial browser result in `journey-browser-check-20261118.md` at commit `1ea86f75a`. The DMEM creation alternatives remain the next slice.

## Behavior

The labware-definition schema already permits unknown capacity. The editor now preserves that absence through conversion, normalization and persistence. A complete topology can be placed with no guessed maximum or minimum volume. Partial grid/linear topologies remain unplaceable. Review displays **Capacity unknown**. Adding liquid emits the YAML-declared warning that overfill has not been checked. Known capacities and explicit tube/volume overrides retain their checks.

The run-workspace entry declares `thread_scope: base` in `config/chat/chat-hosts.yaml`. Its base scope is the run ID, available before any graph exists and stable after the first graph save. The required deck publisher must be present before conversation IO starts. Other deck doors retain their existing graph-scoped addressing. No server fallback to another thread was added.

Opening an unsaved run no longer writes the default platform/variant to the record. The provider observes the initial loaded deck and writes subsequent explicit selections. This prevents a read-only return from invalidating a pending checkpoint. Actual stale origin revisions are still rejected.

If Apply is interrupted after creating the instance but before saving the graph, the original answered clarification offers **Recover placement preview**. It reuses the checkpoint and creation identity through the normal preview path. The instance owner reads back its existing stable instance. Completion is reported only after reading a graph placement and its matching instance. An applied return exposes an inspection link rather than another placement action.

## Browser drive

Exact request:

> Place a Thermo Optical-Quality Imaging Plate, 384-well, black-walled, clear bottom (catalog number A58941) on the deck.

The test entered the manufacturer's stated 16 rows and 24 columns, selected BAO:0000515, and created the Thermo Scientific vendor product with catalog number A58941. Capacity was left blank throughout. The manufacturer page was https://www.thermofisher.com/order/catalog/product/A58941. No synthetic capacity was substituted.

The real UI recovered both definition and product creation after their successful POST responses were deliberately dropped. Manual fields survived reload. The API was restarted after these commits and before return. Preview resumed deterministically without inference and showed **16 × 24 · Capacity unknown**. Neither an instance nor a graph existed before the first Apply.

The browser check then reloaded too early during Apply, after the instance was created. This exposed the missing recovery affordance. After its correction, the same original request was previewed again and Apply reused that instance. The corrected check waited for the accepted-result summary before reloading. It verified:

- One graph vessel, one placement and one `create_container` event.
- 16×24 addressing, with maximum and minimum capacity absent from the saved geometry.
- The event's `labwareId` equals the placed vessel's ID and its type is `definition`.
- Instance → definition and instance → product → definition links agree.
- The saved definition has BAO:0000515 and no capacity field.
- Catalog number remains exactly A58941.
- The same conversation ID and original prompt survive Apply, reload, navigation to another run and return.

| Identity | Saved value |
| --- | --- |
| Run | `RUN-2026-11-18-run-q8dn` |
| Graph | `EVG-69652646-5de0-516b-892f-84b790bf6fdd` |
| Instance | `LAB-INST-696526465DE0516B892F84B790BF6FDD` |
| Definition | `LW-696526465DE0516B892F84B790BF6FDD` |
| Product | `VPR-696526465DE0516B892F84B790BF6FDD` |
| Conversation | `6a9db3b1-3a76-40ed-a2bb-cdfc18d9674e`, scope `RUN-2026-11-18-run-q8dn` |

Generic Prompt 1 was also rerun through Apply and reload in a separate run. It retained the original conversation and one 8×12 plate bound to `lbw-def-generic-96-well-plate`, with its declared 350 µL capacity. Its run is `RUN-2026-11-18-run-wk0w`, graph `EVG-mwm04h23-9gw4`. Switching runs did not carry the A58941 conversation into that run.

## Reproduction and checks

- Worktree `/home/brad/Projects/computable-lab-journeys`, branch `journey/creation-recovery`.
- Tested app `http://127.0.0.1:5395`, API `http://127.0.0.1:3295`.
- Disposable records `/home/brad/.local/state/computable-prompt1b-eqrimdk1/data-fixed`.
- Private services `computable-prompt1b-web` and `computable-prompt1b-api-fixed`.
- Evidence and scripts `/home/brad/.local/state/computable-prompt1b-eqrimdk1/evidence/`. Credentials stay in the private configuration files outside the repository.
- Chromium 155 driven with Playwright. Initial inference used the configured DeepSeek model through OpenRouter. Return and recovery used the existing deterministic compiler path.

Final focused checks passed 156 app tests in 27 files and 63 server tests in 8 files. Logs are `/tmp/cl-p1b-app-verified.log` and `/tmp/cl-p1b-server-verified.log`. App/server typechecks retain the same baseline 10/6 diagnostics. Two broader glyph-shape assertions also fail on the original integration checkout and were recorded separately in `/tmp/cl-p1b-glyph-baseline.log` and `/tmp/cl-p1b-glyph-edge-baseline.log`.

The first browser attempt also caught a real default-deck write on reopening an unsaved run. Its resulting stale-checkpoint rejection was retained under `evidence/first-attempt/`. After correcting that write, the successful case used a fresh disposable copy of the original preview data. The stale check was not weakened or bypassed.

Remaining work includes the vendor/ontology DMEM detour with all 32 A2–H5 wells and 100 µL per well preserved, its formulation/inventory and local-sample alternatives, and the later architecture-map examples. This receipt covers Prompt 1b and the generic regression case.
