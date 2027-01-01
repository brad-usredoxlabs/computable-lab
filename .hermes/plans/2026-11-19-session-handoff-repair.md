# Device handoff repair

The same user on the same app server must resume the current workspace, active
route and selected AI conversation when opening or returning to another device.
Existing explicit shared workspace links still win their initial load. An
automatically written workspace URL is session state, not a pinned shared link.

The existing lab-session document remains the persistence contract. Add only
optional route and per-tab conversation bindings to that YAML schema; retain
legacy session and workstate documents. The chat binding contains endpoint,
scope and thread identifier, never a copied transcript. Preserve unrelated tabs,
local navigation history on unchanged reads, and in-flight local edits. Do not
echo remote adoption into another write or remount an unchanged conversation.

Startup reads finish before cached tabs can overwrite newer server state. Focus
and visible-page restoration attach to the saved active route. Resolve session
identity through the same identity service as record/chat APIs, including token
precedence. Existing raw-header fallback remains for compatibility harnesses.

Verify delayed boot reads, auto-generated URL changes, focus navigation, stale
phone caches, unchanged focus reads, local-edit races, identity equivalence and
selected thread restoration. Exercise two isolated browser contexts with real
session persistence. Keep live user sessions backed up; migrate only the current
single-user appliance's newer legacy default session when necessary.

## Verification and deployment

Implemented the existing workspace-session handoff rather than introducing a
second workspace store. Startup restoration is fenced before resume pages
register their cached tabs. App-written URL parameters carry a history-state
marker; explicit shared workspace links still retain their initial precedence.
Visible focus/pageshow restores the saved active route, unchanged reads retain
mounted pages/history, and pagehide flushes a pending save with fetch keepalive.
Incoming navigation waits during a local assistant response.

The active tab now carries an optional reference to its selected conversation.
The existing chat runtime applies that reference through switchThread and the
shared thread-id map. Fresh devices, reloads and retained conversations on pages
without the original editor use the same stored transcript. Tab slot suffixes
no longer send restoration to the wrong active tab.

Both workspace and chat endpoints now use the same resolved person as record
APIs. On 2026-11-19 the single-user appliances on 5174/5193/5396 were backed up
under `~/.local/state/computable-session-handoff-20261119/backup-*`. One legacy
thread on 5174 and eleven on 5193 were copied to USR-BRAD without collisions;
all original messages were verified intact, and original default directories
remain preserved. The newer legacy 5193 workspace was retained. Port 5192 has
no active person and required no migration. Each development port still has
its own data/session store; device handoff uses the same app instance.

The real Chromium test `app/e2e/session-device-handoff.spec.ts` passed against
5193 using a temporary test user and two independent browser contexts (desktop
and 390-pixel phone). It verified the initial run and transcript, a move to a
second run, phone focus, full reload and unchanged-focus DOM identity. Test
records/users were removed; the scientist's working session was not reset.
Unit regressions and server route tests pass. Full typechecks retain only the
previously recorded baseline errors. Logs, migration-integrity receipts and the
browser log are under the same private state directory.

Deployment note: the API processes are transient systemd user services. Use
`systemctl --user restart` for subsequent deployments; a separate stop can
collect their temporary unit definitions. They were recreated with the original
config paths, data roots and ports after this deployment, and all four app
health endpoints returned 200.
