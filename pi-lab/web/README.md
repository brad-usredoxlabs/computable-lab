# Pi-Lab sidebar preview

See the [original pilot handoff](HANDOFF.md) and [implementation plan](IMPLEMENTATION_PLAN.md). The sidebar now verifies material saves, opens native viewers and restores session-scoped conversations.

The shared HarnessChatPane can switch between Pi-Lab and Classic. Both preview flags default to off. Use a separate lab data copy with its own Git remote and sessions. The sandbox label assumes that deployment setup. The flags alone do not isolate data.

## Setup

1. Install normal app and server dependencies. In this directory run `npm ci --workspaces=false --ignore-scripts --no-audit`.
2. Configure the Pi-Lab provider `pi-lab` and model `qwen4-orchestrator` in `~/.config/pi-lab/agent/models.json`. Use the server-side `PI_LAB_QWEN_KEY` or private file `~/.config/pi-lab/qwen-key`. The server respects XDG_CONFIG_HOME.
3. Run the CL API on loopback with `CL_PI_WEB=1 PORT=3228` and matching server config. Workers use that port for authenticated CL requests.
4. Start Vite on loopback port 5228 with `VITE_PI_WEB=1 VITE_API_PROXY=http://127.0.0.1:3228`. Visit `/projects` and sign in.

## Driving the workspace

Ask “Start a new run and navigate to the event editor.” Pi uses the browser-only `lab_navigate` tool to queue a planned run, using the selected project when available. A title is optional. Review opens automatically. Approve and confirm to save and move to the verified run's Design editor. Keep pending and Cancel leave you in place. No experiment is executed.

Try “Switch to the timeline view” or “Open the bench.” The browser resolves registered destinations and allowed view names, checks record access, and keeps the current protocol when switching views within a run. A live request can navigate once. A restored receipt has an **Open event editor** button. Restoring a conversation never redirects by itself. Required review surfaces keep their existing controls.

With a run selected, ask Pi to attach a saved protocol. The browser opens confirmation in the run editor. A saved family offers review of the primary protocol and its linked sub-protocols together. Closing the dialog leaves the run unchanged. The Protocol Workbench remains available for restoring existing tasks and is excluded from chat navigation.

## Python analysis in the main pane

Use **Analysis** in Pi or ask “Plot a synthetic sine wave and show a table.” The pane at `/pi-analysis` keeps chat visible. Pi can run a full script with `lab_python` or select a prior result and a one-based figure number with `lab_display`. The selected analysis supplies its saved script to subsequent Pi turns. Unsaved text in the editor stays local. Run the edited code before asking Pi to revise that version.

- The API copies authorized inline measurement rows to `datasets[recordId]` and combines them in `df` with a `_source` column. Supply up to 12 IDs (4 MiB total). File-backed artifacts are unsupported. Changing the IDs requests fresh snapshots. Rerunning unchanged IDs uses the original rows.
- Use `table(frame, "Name")`, `print()`, matplotlib/seaborn, or Plotly line, scatter and bar traces with `fig.show()`. Plotly uses a restricted set of properties. Interactive traces support at most 20,000 points each and 50,000 per figure. The viewer supports up to eight figures and eight tables. PNG, sanitized SVG, raster PDF, CSV, Python and JSON downloads happen in the browser.
- **Save analysis** requires confirmation and keeps that version in the signed-in user's private library, with input snapshots and revisions, code, outputs, runtime metadata, an optional originating run ID and a digest. This does not publish a shared lab record. Access to source records is checked again on each read. The server stores results in `chat-history/<workspace hash>/analysis/results.sqlite`, up to 256 MiB per actor. Unsaved versions expire after 24 hours or when clearing that chat. The history selector shows the latest 120 accessible items.
- Scripts receive no API credentials or network access. Pi can receive script text, error messages, printed output and table metadata through the configured model provider. Avoid printing sensitive data or embedding credentials. Treat generated code as untrusted even after downloading it.

### Descriptive instrument tools

Under **Analysis**, import a UTF-8 CSV or TSV, or enter authorized measurement IDs in **Code**. Ask Pi to analyze the displayed table, or choose a tool in the instrument menu. The **Synthetic demo** control starts a separate, labeled example. All three tools run versioned scripts in the same sandbox and open their figures, tables and script in the main pane. Review **Output** for exclusions and display limits.

| Pi tool | Expected data | Results |
| --- | --- | --- |
| `lab_qpcr` | Well and Ct/Cq columns, or inline Ct/Cq measurement rows | Values by well, group statistics, repeated well counts and missing or invalid rows. Only explicit rows are counted. Prior imports may have omitted undetermined entries. |
| `lab_mass_spec` | m/z and intensity, or time and signal. Use a grouping column to separate scans. | Stick spectrum or chromatogram, maximum and ten highest observed points per series. No identification or peak fitting. |
| `lab_flow` | Wide numeric channels with one event per row, or long channel/value measurements | Channel summaries and distributions. Paired scatter uses at most 3,000 events per group. No implicit pairing, compensation or gating. |

These exploratory tools summarize previously collected data. They do not certify results or modify source records. Uploaded tables become private input snapshots with a SHA-256 digest. The limit is 2 MiB UTF-8 text, 100 columns, 100,000 cells and 4 MiB decoded. Native FCS, mzML and vendor binary files need a tabular export. When Pi analyzes a table, the model can receive column names and printed summaries including group labels.

### Install on the Linux x86-64 preview host

Install the workspace dependencies from the root npm lockfile and the independent Pi worker dependencies as above. The runtime uses uv, a managed CPython 3.12.16, Bubblewrap with unprivileged user namespaces, libseccomp, prlimit and the host library paths listed in `analysis/sandbox.mjs`. Run as the preview service account.

```sh
pi-lab/web/analysis/install.sh
PI_SANDBOX_TEST=1 node --test pi-lab/web/analysis.test.mjs pi-lab/web/assays.test.mjs
```

Each job starts offline with a fresh namespace, read-only Python and package mounts, a syscall allowlist and a 64 MiB temporary filesystem. Limits include 20 CPU seconds, 30 seconds elapsed, 1.5 GiB address space, 8 MiB serialized output, one job per actor and two per API process. The launcher has no unrestricted Python fallback. This preview shares the host kernel. Review isolation and retention controls before exposing it to other tenants.

## Browser checks

- Send `SHOW OPERATIONS;` and inspect the CL result. Single statements starting with SHOW, DESCRIBE, SELECT or SEARCH and ending in a semicolon go directly through the read command.
- Ask “Add clofibrate. Use the local ontology and prepare a material proposal for review. Do not search vendors.” Inspect the tool calls. Model prose alone cannot verify a record.
- Open Review, reload, and follow the prompts to preview the proposed change. Choose **Keep pending** at the save decision. Check `SHOW PROPOSALS;` for pending work.
- Switch to Classic and back. Check that the Pi draft survives in the same tab.
- Run `npm test` here for route and tool guard tests.

## Boundaries

The API verifies the login and binds each worker to the actor, session and tab identifier. Each worker uses an in-memory Pi SDK session with the Pi-Lab extension. CL handles scientific operations and reviewed writes. Host file imports are disabled in web mode. Configured providers can still receive requests.

The preview allows six workers. Each expires after 45 minutes idle. The same signed-in session and tab can restore a snapshot after worker exit or API restart. New chat deletes that snapshot. A new login starts a separate session. Save the request key from the proposal if you need to look up the receipt after signing in again.

## Review and recovery

- Chat messages never approve a write. Use Review, inspect the identity and provenance, choose Approve and save and confirm. Keep pending leaves the record unchanged.
- If a connection fails, refresh. Find a receipt accepts an original request key and checks CL without making another decision. A pending review requires a fresh explicit approval. A committed record can still have a proposed curation status.
- Open material and Open project check current access and revision before opening the native viewer in a separate tab. This leaves the original edits and conversation intact. If the record has advanced or is restricted, inspect its history through an authorized surface.
- A selection label accompanies each request. The server resolves the project, material or focused protocol step. Protocol order, checkpoint controls and execution stay in the native workspace.

## Retention

Pi uses a private snapshot under the server data directory in `chat-history/<workspace hash>/pi-web`. Classic's AiThreadStore rotates chat messages independently of Pi's proposal queue. Pi snapshots keep those together. The snapshot key binds actor, login session and tab. Access to referenced selections is checked on resume. Dialog handles and approval controls are volatile.

Snapshots retain up to 120 messages, selected references, tool names and record proposals with their CL source. The most recent 16 entries can supply prior context after recovery. Raw tool output, review displays and paper intake entries are omitted. Conversation text itself can contain sensitive data. The snapshot limit is 4 MiB. Snapshots expire after 24 hours without a snapshot write. Files are private to the service account and are not encrypted by this feature.

## Regression checks

From the checkout root after installing dependencies and Chromium, run

```sh
PI_LAB_PI_BIN="$PWD/pi-lab/web/node_modules/.bin/pi" node --test pi-lab/test/*.test.js pi-lab/web/*.test.mjs
(cd server && PI_BROWSER_TEST=1 node_modules/.bin/vitest run test/piLabBrowser.test.ts src/cll/insertReview.test.ts src/cll/registeredWrites.test.ts src/protocol/ProtocolInspection.test.ts)
(cd app && node_modules/.bin/vitest run src/agent/HarnessChatPane. src/agent/piNavigation.test.ts src/agent/chatNavigation. src/run/ProtocolInspectionSession.test.tsx --maxWorkers=2 --minWorkers=1)
```

The browser fixture uses a temporary Git repository, synthetic identity, scripted model and ontology provider. It drops the decision and browser responses, then kills the worker. It checks for a single committed record and the same receipt after recovery. Repeat the live model check over Tailscale using a disposable account. Search for existing materials first. Never approve another copy to repeat a creation test.

## Classic coverage and rollout

Keep the toggle for all the following workflows. These are proposed dispositions pending workflow owner review.

| Workflow | Owning code | Disposition and browser check |
| --- | --- | --- |
| Source intake | Ingestion and paper intake | Retain Classic for local uploads. Check acquisition, reload and manual PDF attachment. |
| Linked evidence | Evidence viewer and paper source reader | Retain the native viewer. Open a cited page and verify its pinned source and passage. |
| Explicit planning | CompositionService | Retain Classic. Compile a requested plan, change a dependency and check the revision guard. |
| Native review | InsertReviewService and form drafts | Pi supports reviewed record writes. Keep required specialist viewers. Confirm only a live dialog can save. |
| Ongoing tasks | AgentTaskRuntime and protocol workspace | Retain Classic task controls. Resume a task, inspect its step and check that a later checkpoint cannot be skipped. |

Both Pi flags default off. Keep preview data disposable. Before production deployment, confirm hosting, authentication, retention, workflow owner decisions and the integrated build. Disable both flags and rebuild the frontend to roll back to Classic. No Classic orchestration is removed.
