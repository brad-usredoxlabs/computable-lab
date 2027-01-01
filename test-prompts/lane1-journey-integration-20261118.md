# Lane 1 and journey integration — 2026-11-18

Integrated lane 1's recorded plate meaning changes into `journey/creation-recovery`, on top of the DMEM creation/return slice `241e184ea`.

Lane 1 was still uncommitted at `cl/integration-1`, based on `3b4f44169`. Its 18 changed/new files were captured as the immutable snapshot commit `e7766b924` on `integration/lane1-plate-meaning-20261118`. A separate Git index was used; lane 1's working directory, real index, and branch were not modified. The source tree was checked again after verification and still matched the snapshot exactly.

The merge was clean. The shared API client retained both the journey changes and lane 1's typed meaning/version fields. Lane 1 adds explicit readout-specific role designation, revision/source checks, recoverable saves, and recorded meaning in plate focus. Biology/results views project existing records and no longer manufacture a ROS context or infer a biological role from a channel. Its schema and UI declarations are included.

## Combined verification

- **21 server tests passed**: 17 role-designation service tests plus the material/labware checkpoints and real labware creation/recovery API regression.
- **38 app tests passed** across ten files: recorded meaning, biology/results projection, plate-focus controls, and material creation/return.
- Typechecks show the same existing **10 app / 6 server diagnostics**, with no added diagnostics.
- `git diff --cached --check` passed.
- Real browser flow on an independent fixture (`127.0.0.1:3396` / `5397`) recorded one well group as a ROS positive control and as a separate morphology sample. Readout switching and cold reload retained each designation independently. Opening the panel created no experimental records; no evidence or observed assertion outcome was invented.
- Restarted the fixture API/frontend, then replayed the original save. The assignment ID was reused; there were still exactly two designations. Replaying changed content under the same request ID returned **409**.
- Restarted both existing journey test APIs with the integrated code. The saved Sigma DMEM graph still contained exactly 32 unique A2–H5 additions at 100 µL per well, with one plate and the original thread. The real A58941 graph still contained one 384-well placement, unknown capacity, and its original thread.

Browser receipts, screenshots, source snapshot metadata, the tested merged code tree and validation logs are saved under:

`/home/brad/.local/state/computable-lane1-integration-3p2_kz8s/`

The disposable meaning fixture is `/tmp/cl-plate-meaning-m3ccps`. Login sessions and configuration are not committed. No main or lane application data was used for the meaning test; no instrument execution or AI call was needed. The published journey test app remains on port **5396**. Main and the original lane worktrees have not been merged or changed by this integration.

See [the DMEM slice receipt](creation-journey-end-to-end-20261118.md) and [the Prompt 1b receipt](prompt-1b-end-to-end-20261118.md) for their original creation/Apply coverage and remaining journey scope.
