# Pi-Lab sidebar preview

See the [project handoff](HANDOFF.md) for the architecture, current limitations and implementation plan.

The shared HarnessChatPane can switch between Pi-Lab and Classic. Both preview flags default to off. Use a separate lab data copy with its own Git remote and sessions. The sandbox label assumes that deployment setup. The flags alone do not isolate data.

## Setup

1. Install normal app and server dependencies. In this directory run `npm ci --workspaces=false --ignore-scripts --no-audit`.
2. Configure the Pi-Lab provider `pi-lab` and model `qwen4-orchestrator` in `~/.config/pi-lab/agent/models.json`. Use the server-side `PI_LAB_QWEN_KEY` or private file `~/.config/pi-lab/qwen-key`. The server respects XDG_CONFIG_HOME.
3. Run the CL API on loopback with `CL_PI_WEB=1 PORT=3228` and matching server config. Workers use that port for authenticated CL requests.
4. Start Vite on loopback port 5228 with `VITE_PI_WEB=1 VITE_API_PROXY=http://127.0.0.1:3228`. Visit `/projects` and sign in.

## Browser checks

- Send `SHOW OPERATIONS;` and inspect the CL result. Single statements starting with SHOW, DESCRIBE, SELECT or SEARCH and ending in a semicolon go directly through the read command.
- Ask “Add clofibrate. Use the local ontology and prepare a material proposal for review. Do not search vendors.” Inspect the tool calls. Model prose alone cannot verify a record.
- Open Review, reload, and follow the prompts to preview the proposed change. Choose **Keep pending** at the save decision. Check `SHOW PROPOSALS;` for pending work.
- Switch to Classic and back. Check that the Pi draft survives in the same tab.
- Run `npm test` here for route and tool guard tests.

## Boundaries

The API verifies the login and binds each worker to the actor, session and tab identifier. Each worker uses an in-memory Pi SDK session with the Pi-Lab extension. CL handles scientific operations and reviewed writes. Host file imports are disabled in web mode. Configured providers can still receive requests.

The preview allows six workers. Idle sessions expire after 45 minutes and API restarts discard chats. Classic history, selected workspace objects, and automatic navigation are separate from Pi. Use this on a trusted local machine.
