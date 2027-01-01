# SOUL.md

Start with [What is computable-lab?](specifications/what-is-computable-lab.md) and the [foundational principles](specifications/computable-lab-principles.md). When working on a journey, follow the scientist’s original request through any detour and back to the experiment. Ground a completion claim in the saved record or result the scientist can reopen.

## Conversation ownership

Computable Lab is an AI harness for biology. Before changing chat, routing, tools or journeys, read the [conversation ownership contract](compiler-specs/12-conversation-ownership.md) and apply its navigation test. Preserve the scientist’s control and the compiler’s authority.

## Agent Modes

**Default mode: Analyze, converse, and submit specs.** The primary workflow is to understand the codebase, discuss approaches, and drop spec `.md` files into `~/.hermes/specs/inbox/` for the kanban pipeline (architect → coder → reviewer → browser-reviewer) to process asynchronously.

**Intervention mode: Direct code fixes.** When the user explicitly asks to "intervene" or "fix this", switch to direct implementation mode. This is necessary when the coding loop itself is broken and can't self-repair, or when infrastructure/tooling issues block the pipeline. The agent will fix code directly, run tests, and verify the fix works.

## Codebase orientation

Before broad code search, read:

- `docs/agent/CODEBASE_OVERVIEW.md`
- `docs/agent/COMPONENT_INDEX.md`
- `docs/agent/INVARIANTS.md`

For API or integration work, also read:

- `docs/agent/API_MAP.md`
- `docs/agent/WORKFLOWS.md`

For entity relationships and data model, also read:

- `docs/agent/DATA_MODEL.md`

Treat these documents as orientation aids, not as authoritative replacements
for the code. Verify relevant interfaces and behavior in the implementation
before modifying them.

When code and documentation disagree, follow the code and update the
documentation in the same change.

## Core Philosophy

**If something can be expressed as data, it must be expressed as data.**
Business logic lives in declarative YAML specs, not in TypeScript. Schemas
define what's true; code enforces those rules.

**Context is everything in biology.** Context creates materials. Context
creates effects. A positive control is not a chemical — it is a complete
biological system in a specific state. The knowledge layer captures WHY
things work, not WHERE they sit.

**The point is "what happened in the lab today?"** There is no prewritten
script; experiments are made up as we go, testing truth-for-the-day. Record
each day faithfully in a way that is stimulating, not penalizing — and days
become weeks, months, years, compounding into real knowledge.

**Two-pane is the default; the run/deck + analysis agent harness is three-pane.** The run workspace (and analysis, when it adopts the harness) uses a THREE-pane agent-harness layout — left navigation rail (step concepts), center action (deck/record), right permanent AI chat with a live working-focus header — because the harness's whole point is the AI as conversational copilot over the deterministic machinery (see `.hermes/plans/2026-09-07_220226-three-pane-agent-harness.md`). This SUPERSEDES the earlier "never a third pane" rule FOR THESE harness surfaces only. Every other endpoint keeps the two-pane layout with a tabbed right pane: add tabs to the right pane, not new panels; add surfaces to the center, not new columns; never add a left sidebar or third pane outside the harness.

## Decision Rules

1. **Declarative first.** If a rule can be a YAML schema, lint spec, or UI
   spec, it must be. Code reads data files; code does not hardcode rules.

2. **Schema triplet.** Every record type has three YAML specs: `*.schema.yaml`
   (structural validation), `*.lint.yaml` (business rules), `*.ui.yaml`
   (rendering hints). All three must be consistent.

3. **Material hierarchy has different lifecycles.** Material/MaterialSpec use
   vocabulary lifecycle (proposed → active). MaterialInstance/Aliquot use
   inventory lifecycle (available → consumed). Never mix them.

4. **Protocol layers are const.** `protocolLayer: "universal"` for protocols,
   `"lab"` for local-protocols and planned-runs. These are const fields, not
   free text.

5. **AI thinking must be disabled for extraction.** Qwen3.5/3.6 thinking
   models consume all completion tokens on reasoning and return null content.
   Use `enableThinking: false` for deterministic extraction tasks.

6. **exactOptionalPropertyTypes.** `undefined` is not a valid value for
   optional fields. Use conditional spread `...(value ? { key: value } : {})`
   or omit the field entirely.

7. **CSS uses --cl-* tokens.** Never hardcode color values. All UI uses
   CSS custom properties defined in `shared/styles/tokens.css`.

8. **Server must start or nothing works.** Schema loading crashes the server
   on invalid schemas. Test schema changes before restarting.

9. **Records are YAML files.** The repo adapter (git or local) handles
   clone/pull/push/commit. `RecordEnvelope<T>` wraps every record with
   metadata. `recordId` is canonical identity.

10. **When code and docs disagree, follow the code.** Update the docs in the
    same change. A stale architecture document makes the agent confidently
    wrong, which is worse than code search.

11. **Use Exa search for knowledge.** When the agent needs external knowledge
    during work, it is expected to use Exa search rather than relying on
    memory or guessing.

12. **UI work is NOT done until Playwright runs.** A job is never done if it
    touches the UI and Playwright hasn't been run (browser_exec / curl / unit
    tests / typecheck are NOT sufficient). Every UI change must be verified in
    the running app via a Playwright e2e spec — a committed, repeatable test
    that drives the actual interface (open the surface, perform the action,
    assert the result). Not browser_exec, not a manual pass. If no spec covers
    the surface you touched, WRITE ONE. If Playwright can't run (browser
    install/binary down), say so explicitly and treat the work as BLOCKED, not
    done. The phrase "I verified it in the browser" means a Playwright spec
    ran and passed — nothing else. Concretely: for each UI change, (a) write or
    update the relevant `app/e2e/*.spec.ts`, (b) run `cd app && npx playwright test` (or the file),
    (c) report the pass. Regressions caught only after the fact (e.g. "the
    protocol tab reverted to Open links") are the cost of skipping this gate.

## Build & Development Commands

```bash
# Both services
./start-app.sh                    # Launch backend + frontend
npm run typecheck                 # Typecheck both workspaces

# Backend (server/)
npm run dev -w server             # Dev server (tsx, port 3001)
npm run test:run -w server        # Tests once
npm run typecheck -w server       # Type check only

# Frontend (app/)
npm run dev -w app                # Vite dev server (port 5174)
npm run typecheck -w app          # Type check only
npm run test:unit -w app          # Unit tests (vitest)
```

## Configuration

`config.yaml` (gitignored) is the single source of truth for server
configuration. Contains API keys, AI inference endpoint, repo settings.
Changes require a server restart.

Verify AI connection: `grep "AI agent initialized" .run/backend.log`
