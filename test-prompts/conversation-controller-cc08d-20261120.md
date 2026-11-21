# CC-08d — durable actual execution and milestone foundations

Date: 2026-11-20. Baseline: `6ceee9d1b`.

The main Execute view now uses a frozen saved plan and the existing execution-run,
execution-observation, execution-deviation and event-graph records. AI intent and
native fields share controller-owned native Review/Accept. Operator, timestamps,
measured values, skips, correspondence and command history survive restart.
Incomplete saves retain one retryable receipt; dropped acknowledgements restore
accepted status without repeating scientific writes. Actual replay is read-only.

Planned, Executed and Analyzed are independent projections over evidence; the
legacy run status enum remains compatible. Executed requires accepted complete
outcomes matching the frozen plan and actual graph. Backend operational status
is separate. Uploaded files and legacy completed status establish neither actual
completion nor successful analysis. Analyzed is explicitly unavailable until the
CC-12/13 contracts, including PS-11 reanalysis, are implemented.

A reviewed improvement derives a new role-based method from exact pinned
method/step/event correspondence and accepted observation evidence. It updates
explicitly mapped parameter defaults and can omit reviewed skipped operations.
Physical resources and times remain in the actual evidence. Publishing the new
method is another CC-08c native review; old methods, plans and actuals are retained.

Verification: 80 selected server checks and 94 selected UI checks pass. These
include real native compilation and acceptance, interruption/retry idempotence,
controller review recovery/rejection, exact backend-plan linking, untrusted or
edited evidence, missing real resources, explicit new-attempt history, timezone
ordering and a complete observed-improvement/publication round trip. Staging
snapshots in a stable order prevents intermittent Review/Accept hash changes.

Browser PASS on :5174: a saved reusable method is instantiated with a 10 uL
addition and a mix. Native execution start is accepted from the original
controller task. A measured 12 uL outcome restores as the exact same review on
a fresh 390 px phone after an API restart. Its visible Accept control survives a
dropped acknowledgement; reload reads the accepted observation once. A skipped
mix and reviewed completion establish Executed while Analyzed stays unavailable.
Before/after actual replay shows 0/12 uL without writing. An improvement is
rejected without scientific mutation, then another native review saves a new
local method. Separate publication produces a role-based recipe with dose 12
and one retained event. The old global/local methods, plan and actuals are unchanged.

Type checking retains the existing six server multipart and ten app dependency/
form errors, with no new errors. Three legacy RunWorkspacePage tests fail on the
clean CC-08c baseline too (incomplete protocol-selection mocks and old surface
expectations); they are not counted as passing checks.

These checks use deterministic model output and source graphs with real controller,
native Review/Accept, saved records, sessions and restart recovery. Configured
backend linking and separation of operational/scientific status are tested;
physical hardware dispatch and stochastic intent generation are not certified.
PS-11 reanalysis, the Analyzed milestone and the continuous corpus retain their
later owners. Release verification and fixture cleanup follow this implementation.
Private evidence: `~/.local/state/computable-cc08d-20261120/`.
