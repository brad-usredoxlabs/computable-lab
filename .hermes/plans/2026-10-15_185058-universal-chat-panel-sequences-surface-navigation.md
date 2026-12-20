# Universal AI chat side-panel — sequences surface joins the harness (multi-select → intent → deterministic navigation)

Saved: 2026-10-15 18:50 EDT
Workspace: `/mnt/vast/home/brad/git/computable-lab` (main checkout)
Served reference build for the reported defects: `http://computable:5192/lab/sequences` = worktree
`/mnt/vast/home/brad/git/cl-integration-1` (branch `cl/integration-1`)
Status: PLAN — not executed.

---

## 1. Goal (one sentence)

Make the app's AI chat a single universal side-panel whose prompt becomes a **verified, declarative intent**
that can select records, author a proposal for review, and navigate the app to the right deterministic
surface — proven end-to-end on `/lab/sequences` (multi-select → "align the selected sequences" → alignment
surface, and "take me to the run where we used clofibrate as the positive control").

---

## 2. Current context / assumptions

### 2.1 What the scientist saw on the LANE 1 stack (:5192, 2026-10-15) — lane 2 already differs; see §2.6

> Everything in this table was observed on **`:5192` (`cl/integration-1`)**. That lane lags: on **`:5193`
> (`cl/integration-2`)** the chat pane, the focus box and the client agent-action executor are ALREADY SHIPPED
> (§2.6). Read this table as "what the older lane shows", not as the current state of the work.


| Observation | Evidence |
|---|---|
| The right pane is a bespoke chat panel (`aside.sequence-chat`), heading **"AI Chat"**, plain-text bubbles, exactly two buttons (`Review action`, `Send`) | live DOM read + `app/src/sequences/SequenceChat.tsx` (87 lines) |
| The Library list has **no** multi-select, no select-all, no deselect-all; each row is one `<button>` that also switches the editor | `app/src/sequences/SequencesPage.tsx:113` |
| A prompt produces an assistant bubble **"Proposal ready for review in the sequence workspace."** plus a `Review action` button | live DOM read; `app/src/shared/hooks/useAiChat.ts:656` |
| The proposal's YAML/shorthand renders in the **main pane** below the record, inside a `<details><summary>Structured action request</summary><textarea>` block | `app/src/sequences/SequencesPage.tsx:112` on lane 1 — the same block is `:128` on lane 2 (still present there, see §2.2) |
| Accepting a MAFFT proposal fails with **`Record not found: SEQ-ENDPOINT-mafft`** | `server/src/sequences/SequenceService.ts:21` via `:138` (`pin(req.endpointRef,['sequence-endpoint'])`) |
| The Library holds **9 identical copies** of one sequence (`NR_028961`, 1462 bp), distinguishable only by their fetch timestamp | measured 2026-10-15 via `GET localhost:3092/api/sequences/catalog`; see §2.6 |

### 2.2 LANE 2 ALREADY SHIPPED THE CHAT PANE — re-base the work here

**`cl/integration-2` (the `:5193` lane) is the lane that owns this work, and much of the chat-pane integration is
already merged there.** `cl/integration-1` (the `:5192` lane, where the defects in §2.1 were observed) is simply
**behind** — it still carries `app/src/sequences/SequenceChat.tsx`. Do not implement on lane 1.

| Already built on lane 2 | Evidence |
|---|---|
| `HarnessChatPane` consuming the registered chat, with an honest empty state and a disabled composer when nothing is registered | `app/src/agent/HarnessChatPane.tsx` (58 lines); commit `9c7bb5ab` (RED `78a44e79`) |
| `ChatLog` promoted from `SequenceChat` — scroll spine kept **verbatim**, and the root class stays `sequences-page sequence-chat` on purpose (pinned by `app/e2e/sequence-chat-scroll.spec.ts`) | `app/src/agent/ChatLog.tsx:106`; note: any DOM scan that looks for `aside.sequence-chat` on `:5193` finds the NEW component, not the old one |
| `ChatFocusContext` + `SurfaceFocusHeader` — the box you see as **"Working focus Sequences — Editor"**, derived from resolved surface state, zero model calls | `app/src/agent/ChatFocusContext.tsx`, `SurfaceFocusHeader.tsx`; live DOM read on `:5193` |
| Clarification turn answers through the chat (no blocking pre-draft card) | `ChatLog.tsx:115-131` (numbered option buttons → `sendPrompt`) |
| Sequences mounted the shared pane: `rightPane={<HarnessChatPane onReviewProposal={onSequenceProposal}/>}` + `ChatFocusProvider`; `SequenceChat.tsx` deleted | `app/src/sequences/SequencesPage.tsx:122` |
| **Client agent-action executor** — `sequence-tab` / `sequence-record` handling, the `canLeave()` draft guard inherited (not reimplemented), named refusals, zero state change when unroutable | `app/src/sequences/applyAgentAction.ts` (197 lines), `createSequencesAgentActionHandler`; commits `837e7962` (RED) → `ded96d73`, plus fix cycles `6527f815` + `62a7b7b5` |
| Record selectability gated by the surface's **declared** `selectableKinds` from `surfaces.yaml` (served by `GET /surfaces`, `server/src/api/routes/surfaces.ts:19`), fail-closed, no kind literals | `applyAgentAction.ts` doc block; `server/src/surfaces/surfacesTabsCompat.test.ts` keeps the page's tab const in lockstep with the registry |
| **Server-side** `sequence-tab` / `sequence-record` targets in the frozen action contract + resolution + the prompt guidance that steers the model to them | `schema/workflow/agent-action.schema.yaml:44,52`; `server/src/ai/compileWorkspaceAction.ts:222-232,310-321,471`; `server/src/ai/AgentOrchestrator.ts:1138` |
| Rule-12 e2e for the pane + focus legs (pane present, zero stream on pure clicks, clarification round-trip) | `app/e2e/sequences-harness-chat.spec.ts`; commit `b9085e8e` |

**Net effect on this plan: Phase 1 is DONE, and Phase 3.3 / 6.1 / 6.2 / 6.3 are DONE for the sequences surface.**
Treat those sections below as the *contract to re-verify*, not work to redo — rebuilding them would duplicate a
merged, adversarially-reviewed implementation.

**Still genuinely open (confirmed absent on lane 2 by grep + live DOM):**

| Gap | Evidence it is missing |
|---|---|
| Library multi-select / select-all / deselect-all | `0` row checkboxes and no `library-select-all` toggle on `:5193`; `SequencesPage.tsx:98` has checkboxes only inside the Analysis tab's collection fieldset |
| Proposal review still lives in the **main pane** | `SequencesPage.tsx:128` still renders `<details><summary>Structured action request</summary><textarea>`; live DOM on `:5193` shows that block present alongside the pane; `ChatLog.tsx:114` renders only a bare `Review action` button, no verbatim document, no diagnostics |
| Endpoint/prerequisite verification (the `Record not found: SEQ-ENDPOINT-mafft` class) | no `verifySequenceAction` / `sequenceActionVerification.ts` in `server/src/sequences/` |
| Sequence identity + dedup (9 × `NR_028961`) | no `sequenceIdentity.ts`, no `/sequences/duplicates`, no merge operation |
| Selection → alignment deterministic builder | no `selectionAction.ts` |
| Navigation by project-scoped search ("the run where we used clofibrate as the positive control") | no graph-search use anywhere in `server/src/ai/`, `app/src/agent/`, `app/src/sequences/` |
| **Cross-surface navigation to a surface with no registry `params` can NEVER route** — `surfaceRoute` returns `null` unless the entry declares `params` AND its `path` contains a `:token` (`app/src/shared/surfaces/surfaceRoute.ts:23-27`). **5 of 11 registered surfaces are non-deep-linkable**: `find`, `analysis`, `knowledge`, `ingestion`, `sequences`. Hence "Take me to the sequence editor" → client line `open-surface 'sequences' needs a target id to route` (event-editor pane, 2026-10-15 19:40) | `schema/registry/surfaces/surfaces.yaml` (verified: only run-plan/run-design/run-execute/results/project/protocol-review declare `params`); `surfaceRoute.ts:25` |
| **The server reports success for navigation the client cannot perform.** A targetless `open-surface` (schema makes `target` optional) compiles, is emitted, and the orchestrator prints **"Opened sequences — nothing was written."** — in the SAME turn the client refuses with a named line. Same turn, two contradictory statements | `server/src/ai/compileWorkspaceAction.ts:657-671` (no-target fall-through) + `AgentOrchestrator.ts:2765-2774` (`verbLabel`/`resolvedLabel`) vs `app/src/sequences/applyAgentAction.ts:82-88` and the event editor's executor diagnostic |
| **Declared `selectableKinds` is enforced only on the client.** "focus on record ANR-000001" (a real `analysis-run` titled "PB-CH-5 review revision") → server says "Focused on PB-CH-5 review revision — nothing was written.", then the client refuses because `analysis-run ∉ selectableKinds [sequence, sequence_interval, oligo-spec]` | server binds the id fine (`compileWorkspaceAction.ts:493-504`) but never consults `deps.surfaces.get(surface).selectableKinds`; client gate at `applyAgentAction.ts:110-121` |
| **A non-object envelope dies with an opaque Ajv root error**: `agent-action envelope rejected by the registered agent-action schema: /: Expected type: object` (live, 2026-10-15) — nothing parses a JSON-string envelope before validation | `server/src/ai/compileWorkspaceAction.ts:598-624` (both fall-through guards require an object) |

### 2.3 What is already built (do NOT rebuild these)

| Capability | Where | State |
|---|---|---|
| Shared chat engine for non-run surfaces | `app/src/shared/hooks/useAiChat.ts` | **done** — streams `/api/ai/assist/stream`, hydrates threads, handles `agent_action` / `workstate_proposal` / `analysis_proposal` frames, exposes `onAgentAction` (`:186`, `:577`) |
| Registration seam (`useRegisterAiChat` / `useAiPanel`) | `app/src/shared/context/AiPanelContext.tsx` | **done but unconsumed** — `useAiPanel()` has **zero** call sites |
| Universal panel via extension slot | `app/src/extensions/ExtensionContext.tsx`, `<Slot name="chat.panel.global"/>` in `main.tsx:25`, `browser/BrowserPage.tsx:19`, `protocols/ProtocolsPage.tsx:23` | **present, empty on bare CL** (NullSlot). The old universal panel `app/src/shared/ai/AiChatPanel.tsx` was deleted in commit `25323413`; the slot is the sanctioned "universal" seam |
| Scientist-intent **shorthand** compile pipeline | `server/src/ai/shorthandChat.ts`, `server/src/compiler/scientistIntent/**` | **done** (SHORTHAND-CHAT merged; browser gate VERDICT: accept) |
| Verbatim shorthand render + edit-recompile discipline | `app/src/event-editor/right-pane/ai/ChangesPanel.tsx` (`shorthand-view` `:173`, `shorthand-verbatim` `:211`, `shorthand-editor` `:180`, `shorthand-recompile` `:201`), `sidebarState.ts:113-174` | **done, event-editor only** |
| Declarative navigation action + server compile + single emit | `schema/workflow/agent-action.schema.yaml`, `server/src/ai/compileWorkspaceAction.ts` (Ajv via registered `$id`; resolves terms through the store/spine; invented ids → diagnostic, ZERO action), `server/src/ai/AgentOrchestrator.ts:2433-2456` (ONE emit path) | **done**; `target.oneOf` today = `protocol-step` + generic Ref only |
| Client executor for those actions | `app/src/shared/session/workstateExecutor.ts` (tier-1 `focus`/`open-surface` → `surfaceRoute` + `tabForSurface` + `openContent`), `app/src/shared/session/openSurface.ts`, `app/src/shared/surfaces/{resolveSurface,surfaceRoute,registry}.ts` | **done** |
| Surfaces registry (data) | `schema/registry/surfaces/surfaces.yaml` (`sequences` entry at `:92-97`, `path: "/sequences"`), read by `server/src/surfaces/surfaces.ts` | **done** |
| Sequences AI path | intent `sequence_action` (`server/src/ai/submitSuggestionTool.ts:680,742`), tool shaper `server/src/sequences/sequenceIntent.ts`, guidance `server/prompts/sequence-authoring.md`, emission `server/src/ai/AgentOrchestrator.ts:2120-2135` → `result.sequenceProposal` → client `onSequenceProposal` (`useAiChat.ts:619`) | **done** |
| Sequences action contract + apply service | `schema/bio/sequence-action.schema.yaml`, `server/src/sequences/sequenceRoutes.ts:32-34` (`/sequences/actions/validate`, `/sequences/actions`), `server/src/sequences/SequenceService.ts` | **done** |
| Deterministic draft compile/accept for sequence authoring | `app/src/sequences/nativeDraft.ts` (`adapter: 'sequence-authoring'`), `server/src/drafts/adapters.ts:16` | **done** |
| Capability/engine declarations (data) | `config/sequence-analysis/capabilities.yaml` (engines virtual-pcr/mafft/blastn → operations), `alphabets.yaml` | **done**; declares no prerequisites |
| Natural-language graph query planner + engine | `POST /api/search/graph/plan` `{text}` (`server/src/api/handlers/GraphSearchHandlers.ts:72`), `POST /api/search/graph` (GraphQuery), spec `specs/graph-search.md` | **done** — this is the "search within the project" engine |

### 2.4 Prior plans to read first (reuse, never duplicate)

- `.hermes/plans/2026-10-11_100213-unified-harness-chat-sequences.md` — **the direct predecessor of Phases 1–3 and 6.**
  Read it before starting; Phase 1/2/3 below are its Phase 1/2/3 with the SHORTHAND-CHAT learnings folded in.
- `.hermes/plans/2026-09-12_153932-audit-three-pane-harness.md` — what the harness plan still has NOT built.
- `.hermes/plans/2026-09-07_220226-three-pane-agent-harness.md` — the founding harness plan (focus/action rules).
- `.hermes/plans/2026-10-10_1955-SHORTHAND-CHAT-spec.md` + `.hermes/plans/SHORTHAND-CHAT-report.md` — the shorthand
  contract and the verbatim-render discipline this plan reuses on sequences.
- `.hermes/plans/2026-10-07_1100-PB-CH-6-generic-mount-spec.md` — channel envelopes on the generic (`useAiChat`) stack.
- `.hermes/plans/2026-10-11_133742-oligo-order-ai-read-fallback.md`, `.hermes/plans/2026-10-11_112222-ingestion-architecture-sequences.md`
  — neighbouring sequences work; check for collisions before editing `server/src/sequences/`.
- Nothing in `.hermes/plans/` yet covers: Library multi-select, moving the proposal/shorthand review into the
  chat panel, endpoint-prerequisite verification, or selection→alignment compilation. **Those are new here.**

### 2.5 Assumptions (state them out loud; correct the plan if wrong)

- AS-1: The implementation base is **`cl/integration-2`** (`/mnt/vast/home/brad/git/cl-integration-2`, served at
  `:5193`) — it already carries HARNESS-SEQ-1/SEQ-2 and the merged shorthand machinery. `cl/integration-1` (`:5192`)
  lags and still has the old `SequenceChat`. Do **not** commit into lane branches owned by the pipeline.
- AS-2: "The universal panel" = one component (`HarnessChatPane`) that consumes the chat every surface already
  registers in `AiPanelContext`. The extension `<Slot name="chat.panel.global"/>` remains the overlay seam for
  non-`useAiChat` surfaces; we do not delete it.
- AS-3: The run workspace keeps `AiTabPanel` (its own engine `useChatThread`); collapsing it is a later,
  larger item. "Universal" in this plan = every `useAiChat` surface.
- AS-4: The endpoint that would run MAFFT must be **a real `sequence-endpoint` record**; when none exists the
  correct behaviour is an explainable "no configured endpoint — go to Setup", never a fabricated id.
- AS-5: Browser verification uses whatever stack the operator designates (SOP rule 12). Never stop/restart a
  lane stack yourself.

---

### 2.6 Duplicate sequences — measured, with root cause (2026-10-15)

Read-only survey of the live store (`GET http://localhost:3092/api/sequences/catalog`): **39 records = 24 `sequence`
+ 15 `oligo-spec`; there are ZERO `sequence-endpoint` records**, so the MAFFT failure is a genuine missing
prerequisite, not only an invented id.

**One identity, nine records** — all `source.accession: NR_028961`, all
`source.url: https://www.ncbi.nlm.nih.gov/nuccore/NR_028961`, identical label
(`Faecalibacterium prausnitzii strain ATCC 27768 16S ribosomal RNA, partial sequence`), identical `iupac_dna`
residues of 1462 bp, identical canonical checksum `e2280dabad28…`:

```
SEQ-0855015099da21d5abc53344  SEQ-72088cf16161a4720ca38020  SEQ-79c458a37ce40c9adab39c75
SEQ-875c1e0227b3823152d5505a  SEQ-a2bb2b06b34066813f8d934e  SEQ-b855b40a4eed7f753c1b1f79
SEQ-d65a1829826e0ff46ef0d721  SEQ-e4f3414f1b31ecb44c923282  SEQ-ecf6852677469f952d8c9df5
```

The **only** differing fields across all nine are `source.retrievedAt` and its derivatives `id` / `createdAt` /
`updatedAt`. (The 15 `oligo-spec` records reference *other* sequences through pinned `record-revision` refs —
e.g. `REV-49D06FD1442E22EF5B513EFF047610EE` — and **no** record currently mentions any of the nine ids, which means
today's merge needs no reference surgery on live data; the machinery must still exist for the general case.)

Root cause, three verified lines:

1. `server/src/sequences/sequenceSources.ts:11-12` stamps a fresh `retrievedAt` into the record's `source` on every
   fetch; `app/src/sequences/SequenceSearch.tsx:97` stamps it again when the client builds the import payload.
2. `SequenceService.perform` case `save_sequence` (`server/src/sequences/SequenceService.ts:70-78`) mints
   `id = SEQ-${contentHash(<whole sequence object>).slice(0,24)}` — that object includes the timestamp, so **every
   import produces a new id and therefore a new record**.
3. The duplicate guard in `SequenceService.save` (`:37-43`) compares **ids**, so it is structurally incapable of
   catching identity duplicates (identical content under two ids can never be seen as equal).

Three rules this plan holds for dedup: **identity is declared data** (a YAML facet list, not a TS heuristic);
**nothing is deleted** (duplicates are marked `supersededByRef`, per the existing precedent at
`schema/lab/training-material.schema.yaml:41-46`, and hidden by default in the Library); **a merge is an explicit,
reviewed action** written through the same proposal-card discipline as every other sequence action, with a receipt.

## 3. Architecture / proposed approach (2–3 sentences)

Keep **one** chat engine (`useAiChat`), **one** navigation executor (`workstateExecutor` → `openSurface`),
**one** validator (Ajv) and **one** review surface (a new `HarnessChatPane` mounted as the shell's `rightPane`
on every `useAiChat` surface, consuming the already-registered chat). The panel renders proposals/shorthand
**verbatim in-channel** by extracting the event editor's `ChangesPanel` shorthand discipline into a shared
`ProposalCard`, and every proposal carries only **resolved, store-verified** references (endpoint, collection,
sequences) produced by deterministic resolvers the client and server already own (`sequenceConfig('capabilities')`,
`SequenceService`, `compileWorkspaceAction`). **One declared identity per record kind** — for sequences, a YAML facet
list (`config/sequence-analysis/identity.yaml`) read by the record-id derivation, the duplicate detector and the merge
verifier alike — so duplicates cannot be created, cannot hide, and are consolidated only through a reviewed, receipted
action that repoints references and deletes nothing. Prompt→surface movement reuses the frozen `agent-action`
contract: the model names a surface and terms, the server resolves/validates and emits one `agent_action` frame, and
the client moves through the same code path a human click uses.

---

## 4. Conventions the implementer must follow (repo rules that bite here)

1. **YAML is king.** Capability prerequisites, surface targets, tab lists and vocabularies are declared in
   `schema/**` or `config/**`. No new TS allow-lists, no `if (surface === 'sequences')` policy branches.
2. **Ajv is the single validation authority.** Validate by registered `$id` (`ctx.validator.validate(x, $id)`);
   never re-implement shape checks in TS.
3. **`exactOptionalPropertyTypes` is ON in `server/`.** Optional means absent or value — use the repo idiom
   `...(? {k: v} : {})`, never `k: undefined`.
4. **No hardcoded domain values.** No record ids, counts, engine names or prompt strings inside `src/` product
   paths; fixtures are allowed only under test files.
5. **Tests are the gate.** RED → run → GREEN → run → commit. One commit per task.
6. **Never invent a reference.** A model may only name ids that are present in the context it was given, or a
   term the server can resolve; anything else is a diagnostic.
7. **Do not touch** `server/src/compiler/scientistIntent/**`, `schema/scientist-intent/**` or
   `server/src/ai/runChatbotCompile.ts` — frozen pipeline / other-surface territory.
8. Commands below assume `pnpm`-less npm workspaces. Server tests run **from the `server/` package dir**.

---

## 5. Phase 0 — Baseline (do this before writing any code)

### Task 0.1 — Worktree + baseline

```bash
cd /mnt/vast/home/brad/git/computable-lab
git worktree add /mnt/vast/home/brad/git/wt/UNIVERSAL-CHAT-1 -b cl/universal-chat-1 cl/integration-2
cd /mnt/vast/home/brad/git/wt/UNIVERSAL-CHAT-1 && git log --oneline -1
```
Expected: one commit line — lane 2's tip (`b200a669` or later), i.e. the tree that already contains
`app/src/agent/HarnessChatPane.tsx` (`ls app/src/agent/` must show it). Then record the baseline:

```bash
cd /mnt/vast/home/brad/git/wt/UNIVERSAL-CHAT-1/server && npx tsc --noEmit 2>&1 | grep -c "error TS"   # record N_server
cd /mnt/vast/home/brad/git/wt/UNIVERSAL-CHAT-1/app    && npx tsc --noEmit 2>&1 | grep -c "error TS"   # record N_app
cd /mnt/vast/home/brad/git/wt/UNIVERSAL-CHAT-1/app    && npx vitest run src/sequences src/agent 2>&1 | tail -5
```
Expected: the counts are **your** baseline; a later task that increases them is a defect. Save them in the
report as `BASE(server)=N_server`, `BASE(app)=N_app`.

### Task 0.2 — Read the three governing plans

Read `2026-10-11_100213-unified-harness-chat-sequences.md` (Phases 1–3), `2026-09-12_153932-audit-three-pane-harness.md`,
`2026-10-10_1955-SHORTHAND-CHAT-spec.md`. **No code in this task.** Write three lines into the report naming what
each already solves so the next reader can tell what this plan adds.

---

## 6. Phase 1 — ALREADY SHIPPED IN LANE 2 (verify, do not rebuild)

**Status: DONE on `cl/integration-2`** — `HarnessChatPane`, `ChatLog`, `ChatFocusContext`, `SurfaceFocusHeader`,
the `SequencesPage` rewiring and the rule-12 e2e all exist (see §2.2 for commits and paths; the live `:5193` page
shows the pane and the "Working focus" box). The tasks below are the **contract** that implementation satisfies:
use them as the review checklist, and only build the two deltas that remain — `ProposalCard` in the pane (Phase 3)
and the Library selection toolbar (Phase 2). Verification instead of implementation:

```bash
cd /mnt/vast/home/brad/git/cl-integration-2/app && npx vitest run src/agent && npx playwright test e2e/sequences-harness-chat.spec.ts --project=chromium
```
Expected: agent suites green; e2e `2 passed`. Then confirm the live page:
`[data-testid="harness-chat-pane"]` present, "Working focus Sequences — …" rendered, and `SequenceChat.tsx`
absent from the tree (`git log --oneline -1 -- app/src/sequences/SequenceChat.tsx` → no commits after the promotion).

Precedent: `2026-10-11_100213` Phase 1–2. Net effect: `SequenceChat` disappears; one pane serves every
`useAiChat` surface.

### Task 1.1 (RED) — `HarnessChatPane` renders the registered chat

New test file `app/src/agent/HarnessChatPane.test.tsx`:

```tsx
import { render, screen, fireEvent, waitFor } from '@testing-library/react'
import { describe, expect, it, vi } from 'vitest'
import { AiPanelProvider, useRegisterAiChat } from '../shared/context/AiPanelContext'
import { ChatSurfaceProvider } from './ChatSurfaceContext'
import { HarnessChatPane } from './HarnessChatPane'
import type { UseAiChatReturn } from '../shared/hooks/useAiChat'

function fakeChat(over: Partial<UseAiChatReturn> = {}): UseAiChatReturn {
  return {
    messages: [{ id: 'm1', role: 'user', content: 'hello', timestamp: 0 }],
    isStreaming: false, isAccepting: false,
    previewEvents: [], previewLabwareAdditions: [], previewEventStates: new Map(),
    executingApplianceJobIds: new Set(), hasPreview: false, unresolvedRefs: [],
    inputText: '', sendPrompt: vi.fn(), cancelStream: vi.fn(),
    acceptPreview: vi.fn(), acceptPreviewWithResolutions: vi.fn(), rejectPreview: vi.fn(),
    setPreviewEventState: vi.fn(), setPreviewEvents: vi.fn(),
    commitAcceptedPreviewEvents: vi.fn(), clearHistory: vi.fn(), applyToGraph: vi.fn(),
    executeInstrumentApplianceJob: vi.fn(), aiAvailable: true, recheckHealth: vi.fn(),
    thinkingMode: false, setThinkingMode: vi.fn(),
    ...over,
  } as UseAiChatReturn
}

function Host({ chat }: { chat: UseAiChatReturn }) {
  useRegisterAiChat(chat)
  return <HarnessChatPane />
}
const renderPane = (chat = fakeChat()) => {
  const utils = render(
    <AiPanelProvider>
      <ChatSurfaceProvider focus={{ surface: 'sequences', label: 'Sequences — Editor' }}>
        <Host chat={chat} />
      </ChatSurfaceProvider>
    </AiPanelProvider>,
  )
  return { ...utils, chat }
}

describe('HarnessChatPane', () => {
  it('renders the registered chat, its focus header, and no chat state of its own', () => {
    const { chat } = renderPane()
    expect(screen.getByTestId('harness-chat-pane')).toBeTruthy()
    expect(screen.getByTestId('harness-focus-header').textContent).toContain('Sequences — Editor')
    expect(screen.getByText('hello')).toBeTruthy()
    const box = screen.getByTestId('chat-input') as HTMLTextAreaElement
    fireEvent.change(box, { target: { value: 'align the selected sequences' } })
    fireEvent.click(screen.getByTestId('chat-send'))
    expect(chat.sendPrompt).toHaveBeenCalledWith('align the selected sequences')
  })

  it('shows an honest empty state when no surface registered a chat', () => {
    render(
      <AiPanelProvider>
        <HarnessChatPane />
      </AiPanelProvider>,
    )
    expect(screen.getByTestId('harness-chat-empty').textContent).toMatch(/no chat/i)
  })
})
```

Run — expect **RED** (module missing):

```bash
cd /mnt/vast/home/brad/git/wt/UNIVERSAL-CHAT-1/app && npx vitest run src/agent/HarnessChatPane.test.tsx
```
Expected: `Failed to resolve import "./HarnessChatPane"` / `./ChatSurfaceContext`.

### Task 1.2 (GREEN) — context + pane + log

Create `app/src/agent/ChatSurfaceContext.tsx`:

```tsx
/**
 * ChatSurfaceContext — the surface-owned half of the universal pane.
 * A surface publishes its RESOLVED working focus (never AI prose) and its
 * proposal-review behaviour; the pane only renders. One provider, one pane.
 */
import { createContext, useContext, type ReactNode } from 'react'

export interface ChatFocus {
  surface: string
  label: string
  detail?: string
}
export interface ChatSurfaceValue {
  focus: ChatFocus
  /** Return false to block a jump that would discard an unsaved draft. */
  canLeave?: () => boolean
  /** Surface decides what a reviewed proposal does (editor draft vs direct apply). */
  onProposalReview?: (proposal: Record<string, unknown>, userRequest?: string) => void
}

const ChatSurfaceContext = createContext<ChatSurfaceValue | null>(null)

export function ChatSurfaceProvider({ focus, canLeave, onProposalReview, children }: ChatSurfaceValue & { children: ReactNode }) {
  return (
    <ChatSurfaceContext.Provider value={{ focus, ...(canLeave ? { canLeave } : {}), ...(onProposalReview ? { onProposalReview } : {}) }}>
      {children}
    </ChatSurfaceContext.Provider>
  )
}

export function useChatSurface(): ChatSurfaceValue | null {
  return useContext(ChatSurfaceContext)
}
```

Move `app/src/sequences/SequenceChat.tsx` → `app/src/agent/ChatLog.tsx`, renaming the component to `ChatLog` and
keeping the proven follow-latest/`ResizeObserver` scroll behaviour **byte-for-byte** (only the exported name, the
prop type import and the root class change):

```tsx
export function ChatLog({ messages, isStreaming }: { messages: ChatMessage[]; isStreaming: boolean }) {
  /* …unchanged scroll logic from the old SequenceChat… */
  return <div className="chat-log-messages" ref={scrollerRef} onScroll={onScroll} role="log" aria-label="Conversation" aria-live="polite" tabIndex={0}>
    <div className="chat-log-content" ref={contentRef}>
      {messages.map(message => <div key={message.id}>
        <strong>{message.role === 'user' ? 'You' : 'Assistant'}</strong>
        <p>{message.content}</p>
      </div>)}
    </div>
  </div>
}
```
Move its test to `app/src/agent/ChatLog.test.tsx` and keep it green (rename the component under test only). The
`onReview`/proposal button moves out of `ChatLog` into the pane (Task 3.2).

Create `app/src/agent/HarnessChatPane.tsx`:

```tsx
/**
 * HarnessChatPane — the ONE chat side-panel for every useAiChat surface.
 * It owns no chat state: it renders the chat the surface registered through
 * AiPanelContext (the seam every surface already feeds) and, when the surface
 * publishes one, the ProposalCard for the latest reviewable proposal.
 */
import { useState } from 'react'
import { useAiPanel } from '../shared/context/AiPanelContext'
import { useChatSurface } from './ChatSurfaceContext'
import { ChatLog } from './ChatLog'
import { ProposalCard } from './ProposalCard'
import './harnessChatPane.css'

export function HarnessChatPane() {
  const { chat } = useAiPanel()
  const surface = useChatSurface()
  const [prompt, setPrompt] = useState('')

  if (!chat) {
    return <aside className="chat-pane" data-testid="harness-chat-pane">
      <p data-testid="harness-chat-empty">No chat is registered for this surface yet.</p>
    </aside>
  }

  const pending = [...chat.messages].reverse().find(m => m.role === 'assistant' && m.sequenceProposal)
  const send = () => { const text = prompt.trim(); if (!text) return; chat.sendPrompt(text); setPrompt('') }

  return <aside className="chat-pane" data-testid="harness-chat-pane">
    <p className="chat-pane__focus" data-testid="harness-focus-header">
      Working focus: {surface ? surface.focus.label : 'this surface'}
      {surface?.focus.detail ? ` — ${surface.focus.detail}` : ''}
    </p>
    <ChatLog messages={chat.messages} isStreaming={chat.isStreaming} />
    {pending?.sequenceProposal && (
      <ProposalCard
        proposal={pending.sequenceProposal}
        userRequest={pending.sequenceProposalRequest}
        onReview={surface?.onProposalReview}
      />
    )}
    <label className="chat-pane__composer">Message
      <textarea data-testid="chat-input" rows={4} value={prompt} onChange={e => setPrompt(e.target.value)} />
    </label>
    <button data-testid="chat-send" disabled={chat.isStreaming || !prompt.trim()} onClick={send}>Send</button>
    {chat.isStreaming && <button data-testid="chat-cancel" onClick={chat.cancelStream}>Cancel</button>}
  </aside>
}
```

Create `app/src/agent/ProposalCard.tsx` (Task 1.2 stub that Task 3.2 completes):

```tsx
import { stringify } from 'yaml'

export interface ProposalCardProps {
  proposal: Record<string, unknown>
  userRequest?: string | undefined
  onReview?: ((proposal: Record<string, unknown>, userRequest?: string) => void) | undefined
}
/** Renders a proposed action VERBATIM (the exact document the server validated). */
export function ProposalCard({ proposal, userRequest, onReview }: ProposalCardProps) {
  return <div className="chat-pane__proposal" data-testid="proposal-card">
    <p className="chat-pane__proposal-title">Proposed action — review before applying</p>
    <pre data-testid="proposal-verbatim">{stringify(proposal)}</pre>
    {onReview && <button data-testid="proposal-review" onClick={() => onReview(proposal, userRequest)}>Review action</button>}
  </div>
}
```

Run:

```bash
cd /mnt/vast/home/brad/git/wt/UNIVERSAL-CHAT-1/app && npx vitest run src/agent
```
Expected: `HarnessChatPane.test.tsx` and `ChatLog.test.tsx` pass. Then:

```bash
cd /mnt/vast/home/brad/git/wt/UNIVERSAL-CHAT-1/app && npx tsc --noEmit 2>&1 | grep -c "error TS"
```
Expected: equals `BASE(app)` (no new errors).

Commit: `feat(harness): shared HarnessChatPane consuming the registered surface chat`

### Task 1.3 — Mount it on sequences, delete the bespoke panel

Edit `app/src/sequences/SequencesPage.tsx`:
- line 9: `import { SequenceChat } from './SequenceChat'` → `import { HarnessChatPane } from '../agent/HarnessChatPane'`
- line 113: `rightPane={<SequenceChat messages={chat.messages} … onCancel={chat.cancelStream}/>}` →
  `rightPane={<HarnessChatPane />}`
- delete the now-unused `const [prompt,setPrompt]=useState('')` in `:18` (the pane owns its composer).
- wrap the whole `return <AppShell …>` in the surface provider so the pane can read focus/review:

```tsx
return <ChatSurfaceProvider
  focus={{ surface:'sequences', label:`Sequences — ${tab}`, ...(records.find(r=>r.recordId===selected)?.payload.label ? { detail: String(records.find(r=>r.recordId===selected)!.payload.label) } : {}) }}
  canLeave={() => editorRef.current?.canLeave() !== false}
  onProposalReview={onSequenceProposal}>
  <AppShell …>{/* unchanged */}</AppShell>
</ChatSurfaceProvider>
```
Delete `app/src/sequences/SequenceChat.tsx` and `app/src/sequences/SequenceChat.test.tsx`. Move any live rules
from `app/src/sequences/SequencesPage.css` that target `.sequence-chat*` into `app/src/agent/harnessChatPane.css`
(class names now `chat-pane*`, `chat-log*`), delete the dead ones.

```bash
cd /mnt/vast/home/brad/git/wt/UNIVERSAL-CHAT-1/app && npx vitest run src/sequences src/agent && npx tsc --noEmit 2>&1 | grep -c "error TS"
```
Expected: suites pass; count == `BASE(app)`.
Commit: `feat(harness): sequences workspace mounts the unified chat pane (SequenceChat retired)`

### Task 1.4 (rule-12 gate) — e2e, three-pane + registration

New `app/e2e/sequences-harness-chat.spec.ts` (chromium):

```ts
import { expect, test } from '@playwright/test'
test('sequences surface renders the shared chat pane in the three-pane shell', async ({ page }) => {
  await page.goto('/lab/sequences')
  await expect(page.getByTestId('harness-chat-pane')).toBeVisible()
  await expect(page.locator('aside.sequence-library')).toBeVisible()
  await expect(page.getByTestId('harness-focus-header')).toContainText('Sequences')
  await page.getByTestId('chat-input').fill('hello')
  await expect(page.getByTestId('chat-send')).toBeEnabled()
})
```
```bash
cd /mnt/vast/home/brad/git/wt/UNIVERSAL-CHAT-1/app && npx playwright test e2e/sequences-harness-chat.spec.ts --project=chromium
```
Expected: `1 passed`. Commit: `test(harness): e2e proof the sequences surface uses the shared chat pane`

---

## 7. Phase 2 — Library: multi-select, select all, deselect all

Selection is **surface state**, kept separate from the single "open in editor" selection, so browsing never
destroys a cohort.

### Task 2.1 (RED) — pure selection module

New `app/src/sequences/librarySelection.ts` contract + test `app/src/sequences/librarySelection.test.ts`:

```ts
import { describe, expect, it } from 'vitest'
import { toggle, selectAllOf, clear, toggleAll, summary } from './librarySelection'

const items = [
  { recordId: 'SEQ-1', kind: 'sequence', label: '16S A' },
  { recordId: 'SEQ-2', kind: 'sequence', label: '16S B' },
  { recordId: 'OLIGO-1', kind: 'oligo-spec', label: '1770F' },
]

describe('librarySelection', () => {
  it('toggles one id in and out, preserving order', () => {
    expect(toggle([], 'SEQ-1')).toEqual(['SEQ-1'])
    expect(toggle(['SEQ-1', 'SEQ-2'], 'SEQ-1')).toEqual(['SEQ-2'])
  })
  it('selects all ids / clears', () => {
    expect(selectAllOf(items.map(i => i.recordId))).toEqual(['SEQ-1', 'SEQ-2', 'OLIGO-1'])
    expect(clear()).toEqual([])
  })
  it('toggleAll selects all when not all are selected, else clears', () => {
    expect(toggleAll([], ['SEQ-1', 'SEQ-2'])).toEqual(['SEQ-1', 'SEQ-2'])
    expect(toggleAll(['SEQ-1'], ['SEQ-1', 'SEQ-2'])).toEqual(['SEQ-1', 'SEQ-2'])
    expect(toggleAll(['SEQ-1', 'SEQ-2'], ['SEQ-1', 'SEQ-2'])).toEqual([])
  })
  it('summarizes only resolvable ids (unknown ids are reported, never silently dropped)', () => {
    expect(summary(['SEQ-1', 'GONE-9'], items)).toEqual({ count: 1, missing: ['GONE-9'], label: '16S A' })
  })
})
```

```bash
cd /mnt/vast/home/brad/git/wt/UNIVERSAL-CHAT-1/app && npx vitest run src/sequences/librarySelection.test.ts
```
Expected RED: `Failed to resolve import "./librarySelection"`.

### Task 2.2 (GREEN) — implement

```ts
/** Pure multi-select algebra for the sequences Library. Order is insertion order. */
export interface LibraryItem { recordId: string; kind: string; label: string }

export const toggle = (selected: readonly string[], id: string): string[] =>
  selected.includes(id) ? selected.filter(x => x !== id) : [...selected, id]
export const selectAllOf = (ids: readonly string[]): string[] => [...ids]
export const clear = (): string[] => []
export const toggleAll = (selected: readonly string[], ids: readonly string[]): string[] =>
  ids.length > 0 && ids.every(id => selected.includes(id)) ? [] : [...ids]
export function summary(selected: readonly string[], items: readonly LibraryItem[]) {
  const present = items.filter(i => selected.includes(i.recordId))
  const known = new Set(present.map(i => i.recordId))
  return { count: present.length, missing: selected.filter(id => !known.has(id)), label: present[0]?.label ?? '' }
}
```
```bash
cd /mnt/vast/home/brad/git/wt/UNIVERSAL-CHAT-1/app && npx vitest run src/sequences/librarySelection.test.ts
```
Expected: `4 passed`. Commit: `feat(sequences): pure library multi-selection algebra`

### Task 2.3 — wire it into the Library pane

In `app/src/sequences/SequencesPage.tsx`:
1. `import { toggle, selectAllOf, clear, summary } from './librarySelection'` and add state next to `selected`:
   `const [cohort,setCohort]=useState<string[]>([])`
2. Compute the visible list once and reuse it for rendering **and** select-all:
   ```tsx
   const libraryItems = records
     .filter(r => ['sequence','oligo-spec'].includes(r.payload.kind))
     .filter(r => `${r.payload.label} ${r.recordId}`.toLowerCase().includes(query.toLowerCase()))
     .map(r => ({ recordId: r.recordId, kind: r.payload.kind, label: String(r.payload.label ?? r.recordId) }))
   const cohortInfo = summary(cohort, libraryItems)
   ```
3. Replace the Library `<aside>` (line 113) with a version carrying a toolbar and checkboxes:

```tsx
navPane={<aside className="sequences-page sequence-library">
  <h2>Library</h2>
  <input aria-label="Search sequences" value={query} onChange={e => setQuery(e.target.value)} placeholder="Find sequence…" />
  <div className="sequence-library__selection" role="group" aria-label="Selection">
    <button data-testid="library-select-all" disabled={!libraryItems.length} onClick={() => setCohort(selectAllOf(libraryItems.map(i => i.recordId)))}>Select all ({libraryItems.length})</button>
    <button data-testid="library-deselect-all" disabled={!cohort.length} onClick={() => setCohort(clear())}>Deselect all</button>
    <span data-testid="library-selected-count" aria-live="polite">{cohortInfo.count} selected</span>
  </div>
  {libraryItems.map(item => <div className="sequence-library__row" key={item.recordId}>
    <input type="checkbox" aria-label={`Select ${item.label}`} data-testid={`library-select-${item.recordId}`}
      checked={cohort.includes(item.recordId)} onChange={() => setCohort(toggle(cohort, item.recordId))} />
    <button onClick={() => void open(records.find(r => r.recordId === item.recordId)!)}>
      {item.label}<small>{item.kind === 'oligo-spec' ? 'Oligo' : `${records.find(r => r.recordId === item.recordId)?.payload.length ?? ''} residues`}</small>
    </button>
  </div>)}
  {cohortInfo.missing.length > 0 && <p role="status" data-testid="library-missing">{cohortInfo.missing.length} selected record(s) are no longer in the library.</p>}
</aside>}
```
4. Add CSS to `app/src/sequences/SequencesPage.css` (`.sequence-library__selection`, `.sequence-library__row` → flex row, checkbox + button, no new colours).
5. **Leave room for Phase 4b.7** in this same row markup: the duplicate badge, the `Show merged` toggle and the
   `Merge duplicates` button attach to these rows in Task 4b.7. Do not build a second list component there.

Unit: add a component test `app/src/sequences/SequencesPage.librarySelection.test.tsx` that mounts the page with
`sequenceApi` mocked to return three `sequence` records and asserts: select-all → `3 selected`; deselect-all → `0 selected`;
toggling one checkbox → `1 selected`; the row label button still opens the record (editor tab becomes active).

```bash
cd /mnt/vast/home/brad/git/wt/UNIVERSAL-CHAT-1/app && npx vitest run src/sequences && npx tsc --noEmit 2>&1 | grep -c "error TS"
```
Expected: green; count == `BASE(app)`. Commit: `feat(sequences): library multi-select with select-all / deselect-all`

### Task 2.4 — publish the cohort to the chat context (no new endpoint)

In `SequencesPage.tsx`, add the resolved cohort to `aiContext.surfaceContext` (line 44's `useMemo`) and to the
focus detail:

```tsx
selection: { ...inputs, cohort: cohort.map(id => ({ id, type: records.find(r => r.recordId === id)?.payload.kind ?? 'sequence' })) },
```
and give the pane `detail: `${cohort.length} selected`` when `cohort.length > 0`. Bump the `useMemo` dependency
array with `cohort`. Test: extend `SequencesPage.librarySelection.test.tsx` asserting the `useAiChat` argument's
`aiContext.surfaceContext.selection.cohort` contains the toggled ids (mock `useAiChat` and inspect the last call).

```bash
cd /mnt/vast/home/brad/git/wt/UNIVERSAL-CHAT-1/app && npx vitest run src/sequences
```
Expected green. Commit: `feat(sequences): publish the resolved cohort to the chat surface context`

---

## 8. Phase 3 — The proposal (shorthand) is reviewed IN the chat panel, never in the main pane

**Status on lane 2: NOT done — this is the main remaining UI gap.** The pane already exists and
`HarnessChatPane` already accepts `onReviewProposal` (`app/src/agent/HarnessChatPane.tsx:20-24`, threaded into
`ChatLog`), but `ChatLog.tsx:114` renders only a bare `Review action` button, and the document itself is still the
main-pane block at `app/src/sequences/SequencesPage.tsx:128`
(`<details open={!!proposal}><summary>Structured action request</summary><textarea aria-label="Action YAML" …>`),
fed by the `proposal` state (`:22`) and the `sessionStorage` handoff (`:52`, `:55`). **Reuse, do not re-invent:**
lane 2's `ChatLog` is the place to render the card (it owns the message list and the scroll spine), and the pane prop
already exists — the work is (a) a `ProposalCard` with the verbatim document + diagnostics, (b) deleting the
main-pane block/state/sessionStorage, (c) pointing the card's Review/Apply at the existing `onSequenceProposal` /
`act(action)` paths.

Fix: the review surface is the pane; the main pane keeps only the editor.

### Task 3.1 (RED) — the card renders the document verbatim + diagnostics

New `app/src/agent/ProposalCard.test.tsx`:

```tsx
import { render, screen } from '@testing-library/react'
import { describe, expect, it } from 'vitest'
import { ProposalCard } from './ProposalCard'

const proposal = { operation: 'run_mafft', endpointRef: { kind: 'record', type: 'record-revision', id: 'SEQEP-REAL' } }

describe('ProposalCard', () => {
  it('renders the exact document the server validated, unchanged', () => {
    render(<ProposalCard proposal={proposal} />)
    expect(screen.getByTestId('proposal-verbatim').textContent).toContain('SEQEP-REAL')
    expect(screen.getByTestId('proposal-verbatim').textContent).toContain('run_mafft')
  })
  it('shows server diagnostics instead of hiding them, and offers no Apply when blocked', () => {
    render(<ProposalCard proposal={proposal} diagnostics={['No configured endpoint for mafft — configure one in Setup.']} applicable={false} />)
    expect(screen.getByTestId('proposal-diagnostics').textContent).toContain('No configured endpoint for mafft')
    expect(screen.queryByTestId('proposal-review')).toBeNull()
  })
})
```
```bash
cd /mnt/vast/home/brad/git/wt/UNIVERSAL-CHAT-1/app && npx vitest run src/agent/ProposalCard.test.tsx
```
Expected RED (missing props/behaviour).

### Task 3.2 (GREEN) — complete the card

Extend `app/src/agent/ProposalCard.tsx` with `diagnostics?: string[]`, `applicable?: boolean` (default true),
a Setup handoff button when the diagnostic carries one, and an edit affordance whose only power is to POST the
edited YAML to the surface-declared validator (never a client-side parse):

```tsx
export interface ProposalCardProps {
  proposal: Record<string, unknown>
  userRequest?: string | undefined
  onReview?: ((proposal: Record<string, unknown>, userRequest?: string) => void) | undefined
  diagnostics?: string[]
  applicable?: boolean
  onValidateEdit?: ((yaml: string) => Promise<string[]>) | undefined
}
```
Rules for the edit path (copy the ChangesPanel discipline at
`app/src/event-editor/right-pane/ai/ChangesPanel.tsx:173-226`): read-only `<pre data-testid="proposal-verbatim">`
is the default; `Edit` swaps in a `<textarea data-testid="proposal-editor">`; submit calls `onValidateEdit(yaml)`,
which the **surface** implements by `POST /sequences/actions/validate` (server Ajv) and returns diagnostics;
proposal is untouched on error. No `parse()`/`stringify()`-based repair of user YAML on the client.

```bash
cd /mnt/vast/home/brad/git/wt/UNIVERSAL-CHAT-1/app && npx vitest run src/agent/ProposalCard.test.tsx
```
Expected: `2 passed`. Commit: `feat(harness): verbatim proposal card with diagnostics and a validation-only edit path`

### Task 3.3 — move the review out of the main pane

In `app/src/sequences/SequencesPage.tsx`:
- delete the `<details open={!!proposal}>…</details>` block at line 112 and the `proposal` state at `:18` plus the
  `sessionStorage` write/read for `cl-sequence-proposal` (the review card is now driven by the message itself).
- keep `onSequenceProposal` exactly as-is (`:38-42`): `save_sequence`/`create_oligo` still route to
  `editorRef.current?.propose(...)` — that handoff is the surface's decision, unchanged.
- for non-editor proposals the pane's `ProposalCard` becomes the review surface; wire its apply to the existing
  `act(action)` (line 46) by passing it through `ChatSurfaceProvider`:

```tsx
onProposalReview={onSequenceProposal}
```
and in `HarnessChatPane` pass `diagnostics`/`applicable` only when the surface supplied them (keep the component
prop-optional so other surfaces can adopt later).

Delete the now-dead `proposal`/`setProposal` CSS rules and the `proposal`-related `sessionStorage` test
assertions that no longer apply.

```bash
cd /mnt/vast/home/brad/git/wt/UNIVERSAL-CHAT-1/app && npx vitest run src/sequences src/agent && npx tsc --noEmit 2>&1 | grep -c "error TS"
```
Expected: green; count == `BASE(app)` (a leftover unused import is a defect). Commit: `feat(sequences): review proposals in the chat panel; main pane returns to the editor`

### Task 3.4 — e2e (rule 12)

Extend `app/e2e/sequences-harness-chat.spec.ts`: with the assist stream stubbed (copy the stubbing pattern from
`app/e2e/three-pane-harness.spec.ts`) to return a `sequence_action` proposal, assert the card renders inside
`[data-testid="harness-chat-pane"]`, `proposal-verbatim` contains the operation, and **no** `Structured action
request` textarea exists anywhere on the page:

```bash
cd /mnt/vast/home/brad/git/wt/UNIVERSAL-CHAT-1/app && npx playwright test e2e/sequences-harness-chat.spec.ts --project=chromium
```
Expected: `pass`; assert `await expect(page.getByText('Structured action request')).toHaveCount(0)`.
Commit: `test(sequences): e2e proof the proposal renders in the chat panel`

---

## 9. Phase 4 — Never invent a reference (fixes `Record not found: SEQ-ENDPOINT-mafft`)

Root cause, stated exactly: the model proposed `endpointRef.id = "SEQ-ENDPOINT-mafft"` and
`inputs.queries.id = "COL-16S-rRNA"` — ids that do not exist. Nothing verified them at proposal time, so the
failure surfaced only at Accept, as a raw 404 from `SequenceService.ts:21` via `:138`.

### Task 4.1 (RED) — declarative prerequisites, read as data

Extend `config/sequence-analysis/capabilities.yaml` (YAML first — no TS list):

```yaml
prerequisites:
  run_mafft:
    endpointEngine: mafft          # a sequence-endpoint record whose engine matches
    inputs: [sequence, sequence-collection]
  run_blastn:
    endpointEngine: blastn
    inputs: [sequence, sequence-collection]
  run_virtual_pcr:
    endpointEngine: virtual-pcr
    inputs: [sequence, oligo-spec, sequence-collection]
```
Test `server/src/sequences/sequenceActionVerification.test.ts` (write it first):

```ts
import { describe, expect, it } from 'vitest'
import { verifySequenceAction } from './sequenceActionVerification'

const deps = (records: Record<string, unknown>) => ({
  read: async (id: string) => (records[id] ? { recordId: id, payload: records[id] } : undefined),
  capabilities: {
    prerequisites: {
      run_mafft: { endpointEngine: 'mafft', inputs: ['sequence', 'sequence-collection'] },
    },
  },
})

describe('verifySequenceAction', () => {
  it('rejects an invented endpointReference with an explainable diagnostic', async () => {
    const out = await verifySequenceAction(
      { operation: 'run_mafft', endpointRef: { id: 'SEQ-ENDPOINT-mafft' }, inputs: { queries: { id: 'COL-16S-rRNA' } } },
      deps({}) as never,
    )
    expect(out.ok).toBe(false)
    expect(out.diagnostics.join(' ')).toContain('SEQ-ENDPOINT-mafft')
    expect(out.diagnostics.join(' ')).toMatch(/Setup/)
  })
  it('accepts a real endpoint whose engine matches, and rejects a mismatched engine', async () => {
    const records = { 'SEQEP-1': { kind: 'sequence-endpoint', engine: 'mafft' }, 'SEQ-1': { kind: 'sequence' } }
    expect((await verifySequenceAction({ operation: 'run_mafft', endpointRef: { id: 'SEQEP-1' }, inputs: { queries: { id: 'SEQ-1' } } }, deps(records) as never)).ok).toBe(true)
    const bad = await verifySequenceAction({ operation: 'run_mafft', endpointRef: { id: 'SEQEP-1' }, inputs: { queries: { id: 'SEQ-1' } } }, deps({ ...records, 'SEQEP-1': { kind: 'sequence-endpoint', engine: 'blastn' } }) as never)
    expect(bad.ok).toBe(false)
    expect(bad.diagnostics.join(' ')).toContain('mafft')
  })
})
```
```bash
cd /mnt/vast/home/brad/git/wt/UNIVERSAL-CHAT-1/server && npx vitest run src/sequences/sequenceActionVerification.test.ts
```
Expected RED: `Failed to resolve import "./sequenceActionVerification"`.

### Task 4.2 (GREEN) — the verifier

New `server/src/sequences/sequenceActionVerification.ts` (deterministic, store-backed; no model, no Ajv duplication —
shape is already Ajv-validated by `SequenceService.validate`):

```ts
/**
 * verifySequenceAction — the "never invent a reference" gate for sequence proposals.
 * Every ref the model names must resolve in the store; the endpoint must exist AND
 * match the declared prerequisite engine for the operation (data: config/sequence-analysis/capabilities.yaml).
 * Unmet prerequisites produce EXPLAINABLE diagnostics — never a fabricated substitute.
 */
import type { AppContext } from '../server.js'
import { sequenceConfig } from './sequenceRuntime.js'

export interface VerificationDeps { read: (id: string) => Promise<{ payload: unknown } | undefined>; capabilities: Record<string, any> }
export interface VerificationResult { ok: boolean; diagnostics: string[] }

const refsIn = (value: unknown): string[] => {
  if (Array.isArray(value)) return value.flatMap(refsIn)
  if (!value || typeof value !== 'object') return []
  const id = (value as { id?: unknown }).id
  const own = typeof id === 'string' ? [id] : []
  return [...own, ...Object.values(value as Record<string, unknown>).flatMap(refsIn)]
}

export async function verifySequenceAction(action: Record<string, any>, deps: VerificationDeps): Promise<VerificationResult> {
  const diagnostics: string[] = []
  const prerequisites = deps.capabilities?.prerequisites?.[String(action.operation)] as { endpointEngine?: string } | undefined
  const endpointId = String(action.endpointRef?.id ?? '')
  const endpoint = endpointId ? await deps.read(endpointId) : undefined
  if (!endpoint) {
    diagnostics.push(`No configured endpoint record "${endpointId}" — configure and verify one in Setup before running this analysis.`)
  } else if (prerequisites?.endpointEngine && (endpoint.payload as any)?.engine !== prerequisites.endpointEngine) {
    diagnostics.push(`Endpoint "${endpointId}" runs ${String((endpoint.payload as any)?.engine)}; ${String(action.operation)} requires a ${prerequisites.endpointEngine} endpoint.`)
  }
  for (const id of refsIn(action.inputs)) {
    if (!(await deps.read(id))) diagnostics.push(`Record "${id}" does not exist. Select records from the catalog; ids cannot be invented.`)
  }
  return { ok: diagnostics.length === 0, diagnostics }
}

export const verificationDepsFromContext = async (ctx: AppContext): Promise<VerificationDeps> => ({
  read: (id: string) => ctx.store.get(id) as Promise<{ payload: unknown } | undefined>,
  capabilities: await sequenceConfig('capabilities'),
})
```
```bash
cd /mnt/vast/home/brad/git/wt/UNIVERSAL-CHAT-1/server && npx vitest run src/sequences/sequenceActionVerification.test.ts
```
Expected: `2 passed`. Commit: `feat(sequences): declarative prerequisites + reference verification for sequence actions`

### Task 4.3 — the server never emits an unverifiable proposal

Edit `server/src/ai/AgentOrchestrator.ts` in the `sequence_action` branch (`:2120-2135`). Immediately after the
coercion and **before** returning `{sequenceProposal}`, run the verifier and return diagnostics instead:

```ts
if (agentIntent.intent === 'sequence_action') {
  /* …existing decode/decodeSequenceAction path unchanged… */
  const verdict = await verifySequenceAction(sequenceAction as Record<string, unknown>, await verificationDepsFromContext(this.ctx))
  if (!verdict.ok) {
    return { success: false, error: verdict.diagnostics.join(' '), notes: verdict.diagnostics }
  }
  return { success: true, sequenceProposal: sequenceAction as Record<string, unknown>, notes: ['Review the sequence action proposal before applying it.'] }
}
```
Test (RED first) `server/src/ai/AgentOrchestrator.sequenceRefs.test.ts`, modelled on the existing orchestrator
tests: a stubbed model emitting `intent=sequence_action` with `endpointRef.id = 'SEQ-ENDPOINT-mafft'` on an empty
store must yield `success=false` and a diagnostic naming Setup — **not** a `sequenceProposal`.

```bash
cd /mnt/vast/home/brad/git/wt/UNIVERSAL-CHAT-1/server && npx vitest run src/ai/AgentOrchestrator.sequenceRefs.test.ts
```
Expected: RED before the edit, GREEN after. Commit: `fix(ai): sequence proposals are reference-verified before they are offered`

### Task 4.4 — the prompt stops inviting invented ids

Edit `server/prompts/sequence-authoring.md` (house style: terse imperative). Add:

```
For any analysis request, name an endpoint and inputs ONLY by ids present in the supplied
context. If no configured endpoint for the requested engine is in context, say so plainly
and tell the scientist which surface configures it. Never invent record ids, collection ids,
executable paths, checksums or dataset names.
```
Then a guard test asserting the guidance text ships with the server and contains the rule:
`server/src/sequences/sequenceIntent.test.ts` — add `expect(sequenceAuthoringGuidance).toMatch(/Never invent record ids/)`.
Commit: `docs(prompts): sequence guidance forbids inventing references`

### Task 4.5 — the client shows why, in the panel

When the server returns `success=false` with diagnostics, `useAiChat` already puts the error into the assistant
bubble (`useAiChat.ts:656`). Extend `SequencesPage` so a diagnostic-only answer ALSO offers the Setup handoff:
pass `onProposalReview` a proposal whose `operation === 'configure_endpoint'`… **no** — do not fabricate a
proposal. Instead, when the cohort/endpoint prerequisite is unmet the surface itself tells the truth through the
focus detail, and the card stays non-applicable. Test: `app/src/sequences/SequencesPage.endpointPrereq.test.tsx`
asserts that with a `run_mafft` proposal whose `endpointRef` is absent from the catalog, no `proposal-review`
button renders and the diagnostic text is visible.
```bash
cd /mnt/vast/home/brad/git/wt/UNIVERSAL-CHAT-1/app && npx vitest run src/sequences
```
Expected green. Commit: `feat(sequences): unmet endpoint prerequisite is explained in the panel, never offered as applicable`

---

## 9b. Phase 4b — Sequence identity: stop creating duplicates, then dedupe what exists

Precondition: read §2.6 (measured evidence + root cause). Rules for this phase: **identity is declared data**;
**nothing is deleted**; **merging is an explicit reviewed action**; **content conflicts are never silently collapsed**.
Sequencing note: 4b.1–4b.4 should land **before** Phase 5 (an alignment of "all 16S" must align *distinct* sequences,
not nine copies of one).

### Task 4b.1 (RED) — declarative identity facets

New `config/sequence-analysis/identity.yaml`:

```yaml
version: 1
# A sequence's identity is the FIRST facet (top to bottom) that resolves.
# `normalize` verbs are a closed vocabulary implemented in TS (the lint-operator
# precedent: the rules are data, the operators are code).
appliesTo: [sequence]
facets:
- id: external-identifier
  anyOf:
  - { path: source.accession, normalize: trim-upper }
  - { path: source.url, normalize: trim-lower }
  - { path: identifiers, normalize: identifier-list }      # ["system:value", ...] sorted
  requires: []
- id: canonical-residues
  anyOf:
  - { path: canonicalization.checksum.value, normalize: trim-lower }
  requires:
  - { path: alphabet, normalize: trim-lower }
  - { path: topology, normalize: trim-lower }               # absent → the schema default "linear"
# Volatile fields that must never participate in a derived record id.
contentHashExcludes:
- source.retrievedAt
- source.sha256
- notes.submittedResidues
```

Write the test first — `server/src/sequences/sequenceIdentity.test.ts`:

```ts
import { describe, expect, it } from 'vitest'
import { readFileSync } from 'node:fs'
import { parse } from 'yaml'
import { IDENTITY_NORMALIZERS, contentIdentity, duplicatesOf, identityKey } from './sequenceIdentity'

const config = parse(readFileSync(new URL('../../../config/sequence-analysis/identity.yaml', import.meta.url), 'utf8'))
const base = {
  alphabet: 'iupac_dna', topology: 'linear', residues: 'ACGT',
  canonicalization: { checksum: { algo: 'sha256', value: 'E2280DABAD28' } },
}

describe('sequence identity', () => {
  it('implements every normalize verb the config declares (no silent fallback)', () => {
    const verbs = config.facets.flatMap((f: any) => [...f.anyOf, ...(f.requires ?? [])]).map((p: any) => p.normalize)
    for (const v of verbs) expect(Object.keys(IDENTITY_NORMALIZERS)).toContain(v)
  })
  it('collapses records that differ only by source.retrievedAt', () => {
    const a = { ...base, source: { accession: 'NR_028961', url: 'https://www.ncbi.nlm.nih.gov/nuccore/NR_028961', retrievedAt: '2026-10-13T18:41:36.036Z' } }
    const b = { ...base, source: { accession: 'nr_028961', url: 'https://www.ncbi.nlm.nih.gov/nuccore/NR_028961', retrievedAt: '2026-10-13T23:23:20.528Z' } }
    expect(identityKey(a, config)).toEqual(identityKey(b, config))
    expect(contentIdentity(a, config)).toEqual(contentIdentity(b, config))
  })
  it('keeps two different sequences that share an accession as a CONFLICT, not a merge', () => {
    const a = { ...base, source: { accession: 'NR_028961' } }
    const b = { ...base, residues: 'TTTT', canonicalization: { checksum: { algo: 'sha256', value: 'FFFF' } }, source: { accession: 'NR_028961' } }
    expect(identityKey(a, config)).toEqual(identityKey(b, config))
    expect(contentIdentity(a, config)).not.toEqual(contentIdentity(b, config))
  })
  it('groups a catalog by identity and elects a survivor', () => {
    const payloads = [
      { ...base, id: 'SEQ-1', createdAt: '2026-10-13T18:41:36.188Z', source: { accession: 'NR_028961' } },
      { ...base, id: 'SEQ-2', createdAt: '2026-10-13T22:38:03.354Z', source: { accession: 'NR_028961' } },
      { ...base, id: 'SEQ-3', alphabet: 'dna', canonicalization: { checksum: { algo: 'sha256', value: 'AB' } }, source: {} },
    ]
    const groups = duplicatesOf(payloads, config)
    expect(groups).toHaveLength(1)
    expect(groups[0].members.map(m => m.id).sort()).toEqual(['SEQ-1', 'SEQ-2'])
    expect(groups[0].survivor.id).toBe('SEQ-1')          // earliest createdAt
  })
})
```

```bash
cd /mnt/vast/home/brad/git/wt/UNIVERSAL-CHAT-1/server && npx vitest run src/sequences/sequenceIdentity.test.ts
```
Expected RED: `Failed to resolve import "./sequenceIdentity"` (and the config file does not exist yet).

### Task 4b.2 (GREEN) — implement identity + content identity + grouping

`server/src/sequences/sequenceIdentity.ts`:

```ts
/**
 * sequenceIdentity — declarative identity for biological sequences.
 * Facets and normalize verbs come from config/sequence-analysis/identity.yaml
 * (data); this module only interprets them (the LintEngine precedent).
 */
export const IDENTITY_NORMALIZERS: Record<string, (v: unknown) => string> = {
  'trim-upper': v => String(v).trim().toUpperCase(),
  'trim-lower': v => String(v).trim().toLowerCase(),
  'identifier-list': v => (Array.isArray(v) ? v : [v])
    .map(i => (i && typeof i === 'object' ? `${(i as any).system}:${(i as any).value}` : String(i)))
    .map(s => s.trim().toLowerCase()).sort().join('|'),
}

/** Dotted path read; an array at the leaf maps each element through `normalize`. */
export function readPath(payload: Record<string, unknown>, path: string): unknown {
  const value = path.split('.').reduce<any>((acc, key) => (acc == null ? undefined : acc[key]), payload)
  return value
}

export interface FacetSpec { id: string; anyOf: Array<{ path: string; normalize: string }>; requires?: Array<{ path: string; normalize: string }> }
export interface IdentityConfig { facets: FacetSpec[]; contentHashExcludes: string[]; appliesTo: string[] }

const norm = (payload: Record<string, unknown>, spec: { path: string; normalize: string }): string | null => {
  const raw = readPath(payload, spec.path)
  if (raw === undefined || raw === null || raw === '' || (Array.isArray(raw) && raw.length === 0)) return null
  const fn = IDENTITY_NORMALIZERS[spec.normalize]
  if (!fn) throw new Error(`Unknown identity normalize verb "${spec.normalize}" — declared in identity.yaml, implemented in TS`)
  return fn(raw)
}

export function identityKey(payload: Record<string, unknown>, config: IdentityConfig): { facet: string; key: string } | null {
  for (const facet of config.facets) {
    const parts = facet.anyOf.map(s => norm(payload, s)).filter((v): v is string => v !== null)
    if (!parts.length) continue
    const required = (facet.requires ?? []).map(s => norm(payload, s))
    if (required.some(v => v === null)) continue
    return { facet: facet.id, key: [...parts, ...required.map(v => String(v))].join('~') }
  }
  return null
}

/** Content identity: identity facets + the canonical residues. Volatile fields excluded. */
export function contentIdentity(payload: Record<string, unknown>, config: IdentityConfig): string {
  void config.contentHashExcludes   // the excluded fields are simply never read into the key
  const identity = identityKey(payload, config)
  const residues = String(payload.canonicalization && (payload.canonicalization as any).checksum?.value
    ?? payload.residues ?? '').trim().toLowerCase()
  return contentHash({ facet: identity?.facet ?? null, key: identity?.key ?? null, residues })
}
```
plus `duplicatesOf(payloads, config)` returning
`Array<{ facet, key, survivor, members: Array<{id,label,createdAt}>, conflict?: 'accession-content-mismatch', repointable?: string[] }>`
with the deterministic survivor election (a member referenced by a pinned revision first → earliest `createdAt` →
lowest id) and `conflict` set when members share the identity facet but differ in `contentIdentity`.

```bash
cd /mnt/vast/home/brad/git/wt/UNIVERSAL-CHAT-1/server && npx vitest run src/sequences/sequenceIdentity.test.ts
```
Expected: `4 passed`. Commit: `feat(sequences): declarative sequence identity + duplicate grouping`

### Task 4b.3 (RED→GREEN) — the record id stops depending on the clock

RED — `server/src/sequences/SequenceService.identity.test.ts`: apply `save_sequence` twice for the same accession
with different `source.retrievedAt`; assert **one** record exists and the second call returns the same `recordId`
with `reused: true`. (Today it creates two.)

GREEN — in `SequenceService.perform` case `save_sequence`, mint the id from identity, not from the request:

```ts
const identity = identityKey(req.sequence, await sequenceConfig('identity') as IdentityConfig)
const residues = normalizeSequence(String(req.sequence.residues), alphabets[req.sequence.alphabet] as AlphabetSpec)
const checksum = createHash('sha256').update(residues).digest('hex')
const sequenceId = `SEQ-${contentHash({ facet: identity?.facet ?? null, key: identity?.key ?? null, alphabet: req.sequence.alphabet, topology: req.sequence.topology ?? 'linear', residues: checksum }).slice(0, 24)}`
```
In `save()`, when the id already exists, the existing behaviour returns the prior envelope — keep it, but first
assert the two canonical residue checksums agree; a mismatch throws `SequenceConflictError` (409) with an
explainable message (`"<accession> already exists with different residues — review before saving a second copy"`).
Never overwrite; never silently collapse a conflict.

```bash
cd /mnt/vast/home/brad/git/wt/UNIVERSAL-CHAT-1/server && npx vitest run src/sequences
```
Expected: the new test green and `SequenceService.test.ts` still green. Commit: `fix(sequences): record ids derive from identity, not from fetch timestamps`

### Task 4b.4 — imports say "already in the library"

Server: `save_sequence` results carry `reused: true` (and the prior label) when the prior envelope was returned.
Client: `app/src/sequences/SequenceSearch.tsx` (import confirm near `:97`) and `app/src/sequences/SequenceImport.tsx`
render `Already in the library as SEQ-… — reused (no duplicate created)` and select that record.
Test `app/src/sequences/SequenceSearch.dedupe.test.tsx`: two identical imports produce exactly ONE `save_sequence`
POST and the reuse message. Commit: `feat(sequences): imports reuse an identical sequence and say so`

### Task 4b.5 — duplicate detection endpoint

`GET /sequences/duplicates` in `server/src/sequences/sequenceRoutes.ts` →
`{ groups: [{ facet, key, survivor: {id,label}, members: [{id,label,createdAt}], conflict? }] }`, computed with
`duplicatesOf` over the kinds declared in `identity.yaml`'s `appliesTo` (no TS kind list).
Test `server/src/sequences/sequenceRoutes.duplicates.test.ts` with a fixture store holding the nine-record group:
exactly one group of nine; survivor = earliest `createdAt`; response contains no invented fields.
Commit: `feat(sequences): duplicate detection endpoint (identity-grouped)`

### Task 4b.6 — `merge_sequences`: declared action + pure repointing core

1. **YAML** — `schema/bio/sequence-action.schema.yaml`: add a `merge_sequences` variant, mirroring the `run_mafft`
   variant's `$ref` style: `{operation, requestId: *id002, survivorRef: *id001, memberRefs: {type: array, items: *id001, minItems: 1}, label}`.
2. **YAML** — `schema/bio/sequence.schema.yaml`: add `supersededByRef`, copying the precedent shape at
   `schema/lab/training-material.schema.yaml:41-46` (`allOf: [$ref ref.schema.yaml, {props: {kind: {const: record}, type: {const: sequence}}}]`).
3. **Pure core** — `server/src/sequences/repointRefs.ts` (+ test):

```ts
export interface RefMapping { fromIds: string[]; to: Record<string, unknown> }
export interface RepointResult { payload: unknown; hits: string[] }

/** Replace every ref object whose `id` is in fromIds with `to`, anywhere in the payload. Pure. */
export function repointRefsInPayload(payload: unknown, mapping: RefMapping, hits: string[] = []): RepointResult {
  if (Array.isArray(payload)) return { payload: payload.map(v => repointRefsInPayload(v, mapping, hits).payload), hits }
  if (!payload || typeof payload !== 'object') return { payload, hits }
  const obj = payload as Record<string, unknown>
  if (typeof obj.id === 'string' && mapping.fromIds.includes(obj.id)) { hits.push(obj.id); return { payload: { ...mapping.to }, hits } }
  const next: Record<string, unknown> = {}
  for (const [k, v] of Object.entries(obj)) next[k] = repointRefsInPayload(v, mapping, hits).payload
  return { payload: next, hits }
}
```
   Tests: repoints a record-typed ref and a `record-revision`-typed ref; repoints nested refs inside arrays; leaves
   unrelated refs byte-identical; reports each hit id exactly once per occurrence.
4. **Service** — `SequenceService.perform` case `merge_sequences`: pin the survivor; collect each member's recordId
   **and** its pinned revision ids; scan the store for records whose payload mentions any of those ids; for each,
   write the repositioned payload (message `Merge duplicates into <survivor>`); set `supersededByRef` on every member
   (**never delete**); write a `sequence-merge-receipt` (`schema/bio/sequence-merge-receipt.schema.yaml`:
   `{kind, id, survivorRef, memberRefs, facet, key, method: 'identity', actor, at, repointed: [{recordId, hits}]}`).
   **Precondition check, fail-loud:** if the caller/live scan finds a referrer the helper cannot classify, the merge
   refuses with a diagnostic and writes nothing (never a partial surgery).
   Tests `server/src/sequences/SequenceService.merge.test.ts`: a three-member group with one referring `oligo-spec`
   → after merge the oligo points at the survivor's pinned revision, all members carry `supersededByRef`, exactly one
   receipt exists, the survivor's residues + checksum are unchanged, and repeating the same `requestId` returns the
   same receipt (idempotent).

```bash
cd /mnt/vast/home/brad/git/wt/UNIVERSAL-CHAT-1/server && npx vitest run src/sequences
```
Expected: all green. Commit: `feat(sequences): merge_sequences — repoint refs, mark superseded, write a receipt (no deletes)`

### Task 4b.7 — Library shows duplicates; the merge is a reviewed card

Catalog rows gain `superseded: true` when `supersededByRef` is present. In `app/src/sequences/SequencesPage.tsx`
(coordinates with Task 2.3's markup — do 2.3 first, then extend the same row component):
- a `Show merged` toggle (`data-testid="library-show-merged"`), default OFF: superseded rows are hidden;
- a badge per identity group (`data-testid="library-duplicate-badge"`, text `N copies`) on the survivor row;
- `Merge duplicates` on the survivor opens the **chat pane's** `ProposalCard` with the `merge_sequences` document
  (survivor + members + verbatim YAML) — the same review discipline as Phase 3, no new modal, no client-side logic;
- a group carrying `conflict` shows `data-testid="library-duplicate-conflict"` (`Same accession, different residues — review`)
  and offers **no** merge button.
Tests `app/src/sequences/SequencesPage.duplicates.test.tsx` with a nine-copy fixture: one `9 copies` badge; toggling
`Show merged` reveals the eight hidden rows; `Merge duplicates` renders a card listing all nine ids.
Commit: `feat(sequences): duplicate badge, merged-hidden default, reviewed merge card`

### Task 4b.8 — the AI can be asked to dedupe; it cannot invent the group

`server/prompts/sequence-authoring.md`: for a dedup request, name the identity group from the supplied duplicate
report (`facet`/`key`/`survivor`) — never a list of ids it was not given. Extend `verifySequenceAction`
(`server/src/sequences/sequenceActionVerification.ts`, Phase 4.2) with the `merge_sequences` prerequisite: the
survivor and every member must resolve in the store, and every member must share the survivor's identity facet —
otherwise a diagnostic and no proposal. Test `server/src/ai/AgentOrchestrator.sequenceDedupe.test.ts`: an invented
`survivorRef` is refused; a report-grounded one is offered as a card.
Commit: `feat(ai): dedupe proposals are identity-checked; invented members are refused`

### Task 4b.9 — clean the live nine-copy group (operator-run, one-off, receipt-required)

Not a code task — a **data** operation with proof, run only on the stack the operator designates:
1. `curl -s localhost:<port>/api/sequences/duplicates | jq` → expect exactly one group of nine for `NR_028961`.
2. Apply the merge through the **UI card** (so the same code path a scientist uses writes the receipt) with the
   elected survivor and the other eight as members.
3. Verify and record: sequence count 24 → 16; survivor still 1462 bp with canonical checksum `e2280dabad28…`; the
   eight members carry `supersededByRef`; a scan of the store finds no functional reference to a merged id (only the
   receipt and the `supersededByRef` markers); the Library shows one row with the duplicates badge gone.
4. Save before/after JSON, the receipt id, and the verification output under
   `~/.hermes/cl/receipts/UNIVERSAL-CHAT/dedupe/`.

---

## 10. Phase 5 — "Do a sequence alignment of selected sequences"

**Dedupe-aware precondition:** the cohort is first collapsed to distinct sequence identity (Phase 4b's
`identityKey`); aligning nine copies of one 16S is a defect, and "align all 16S" must mean *distinct* sequences.
When the cohort contains identity duplicates, the surface says so (`N of M selected are the same sequence`) and the
card lists the distinct set it will actually align.


Two paths, ONE builder: (a) the Library toolbar button (pure clicks, zero model calls) and (b) the chat prompt,
which supplies the same resolved cohort. Both produce a `sequence-action` document built from **real** records.

### Task 5.1 (RED) — the deterministic builder

New `app/src/sequences/selectionAction.ts` + test:

```ts
import { describe, expect, it } from 'vitest'
import { buildAlignmentActions, resolveEndpointForEngine } from './selectionAction'

const records = [
  { recordId: 'SEQEP-MAFFT', payload: { kind: 'sequence-endpoint', engine: 'mafft', label: 'MAFFT 7.5' } },
  { recordId: 'SEQ-1', payload: { kind: 'sequence', label: '16S A' } },
  { recordId: 'SEQ-2', payload: { kind: 'sequence', label: '16S B' } },
]

describe('selectionAction', () => {
  it('resolves a real endpoint for the declared engine, or reports the gap', () => {
    expect(resolveEndpointForEngine(records, 'mafft')?.recordId).toBe('SEQEP-MAFFT')
    expect(resolveEndpointForEngine(records, 'blastn')).toBeNull()
  })
  it('builds a collection then the alignment, using only selected record ids', () => {
    const actions = buildAlignmentActions({ records, selected: ['SEQ-1', 'SEQ-2'], engine: 'mafft', label: '16S alignment' })
    expect(actions.collection.operation).toBe('save_collection')
    expect(actions.collection.members).toEqual([{ kind: 'record', id: 'SEQ-1' }, { kind: 'record', id: 'SEQ-2' }])
    expect(actions.alignment.operation).toBe('run_mafft')
    expect(actions.alignment.parameters).toEqual({ strategy: 'auto', maxIterations: 1000 })
  })
  it('refuses an empty cohort and a missing endpoint with a reason', () => {
    expect(buildAlignmentActions({ records, selected: [], engine: 'mafft', label: 'x' }).refusal).toMatch(/select/i)
    expect(buildAlignmentActions({ records, selected: ['SEQ-1'], engine: 'blastn', label: 'x' }).refusal).toMatch(/Setup/)
  })
})
```
```bash
cd /mnt/vast/home/brad/git/wt/UNIVERSAL-CHAT-1/app && npx vitest run src/sequences/selectionAction.test.ts
```
Expected RED.

### Task 5.2 (GREEN) — implement + wire the toolbar

Implement `selectionAction.ts` with `resolveEndpointForEngine(records, engine)` (catalog-driven; returns null when
absent) and `buildAlignmentActions({records, selected, engine, label})`. **Before building, collapse the cohort to
distinct identity** using `identityKey` (`server/src/sequences/sequenceIdentity.ts` logic mirrored in a small client
helper `app/src/sequences/identityKey.ts` reading the SAME `config/sequence-analysis/identity.yaml` through the
existing contract fetch): the built action lists the distinct sequences and the surface states
`N of M selected are the same sequence` — never silently align nine copies. It returns either
`{ refusal: string }` or `{ collection, alignment, collapsedFrom: number }` where `alignment.endpointRef = {kind:'record', type:'record-revision', id: <resolved endpoint>}`
and `alignment.inputs.queries` is left to be filled with the **created** collection id after `save_collection` is applied.
The defaults (`strategy: 'auto'`, `maxIterations: 1000`) must come from `config/sequence-analysis/capabilities.yaml`
via the contract the page already fetches (`/sequences/contract`); if the contract exposes no defaults, add them to
`config/sequence-analysis/capabilities.yaml` first (`parametersDefaults: { run_mafft: { strategy: auto, maxIterations: 1000 } }`)
and read them — no inline literals in `src/`.

Add to the Library toolbar in `SequencesPage.tsx`:
```tsx
<button data-testid="library-align-selected" disabled={!cohort.length || !!buildAlignmentActions({ records, selected: cohort, engine: 'mafft', label: 'x' }).refusal}
  onClick={() => void runAlignment()}>Align selected</button>
```
where `runAlignment()` applies `save_collection` via `act()`, then the alignment with the returned
`revisionRef`/`recordId` as `queries`, so **every id in the payload is server-issued**. A refusal renders as a
`role="status"` line naming the reason (never a disabled button with no explanation: add
`<span data-testid="library-align-reason">{refusal}</span>`).

```bash
cd /mnt/vast/home/brad/git/wt/UNIVERSAL-CHAT-1/app && npx vitest run src/sequences
```
Expected green. Commit: `feat(sequences): deterministic selected-cohort alignment (no model, real refs)`

### Task 5.3 — the chat prompt path resolves to the same builder

When the scientist types "Do a sequence alignment of selected sequences", the correct end state is a **reviewable
card**, not an immediate run. Two-layer rule:
1. The cohort is already in `aiContext.surfaceContext.selection.cohort` (Task 2.4) — ids the model may echo.
2. The server verifier (Phase 4) kills any id the model invents.
3. When the model's proposal is a `run_mafft` whose `inputs.queries` is missing/absent but a cohort exists, the
   surface fills it from the cohort **by re-issuing the deterministic builder** and shows the completed document in
   the card (state it plainly: "filled from your 3 selected sequences").

Test `app/src/sequences/SequencesPage.chatAlignment.test.tsx`: with `useAiChat` mocked to hand back a
`sequenceProposal` of `run_mafft` without `queries`, and a cohort of 2, the card shows `queries` built from the
cohort and the acceptance call posts `run_mafft` with **real** ids.
```bash
cd /mnt/vast/home/brad/git/wt/UNIVERSAL-CHAT-1/app && npx vitest run src/sequences
```
Expected green. Commit: `feat(sequences): chat alignment proposals resolve their cohort through the deterministic builder`

### Task 5.4 — e2e (rule 12)

Extend the spec: search `16S`, select all, prompt "Do a sequence alignment of selected sequences" (stream stubbed),
assert the card lists every selected id, click Apply against a stubbed `/sequences/actions` and assert the request
body's `inputs.queries` is a server-issued id (never a model-supplied one). Store a receipt under
`~/.hermes/cl/receipts/UNIVERSAL-CHAT/` when the browser reviewer runs it.

---

## 11. Phase 6 — "Take me to …" (surface navigation with project-scoped search)

### Task 6.1 (RED) — extend the action contract in YAML

> **ALREADY DONE ON LANE 2 — verify, do not rebuild.** `schema/workflow/agent-action.schema.yaml:44,52` already
> declares `sequence-tab` and `sequence-record`; `compileWorkspaceAction.ts:222-232,310-321,471` resolves them
> (store-verified ids, registry-declared tabs, invented ids → diagnostics, zero action);
> `AgentOrchestrator.ts:1138` steers the model to them; `surfacesTabsCompat.test.ts` keeps the page's tab const in
> lockstep with the registry. Verify with:
> `cd /mnt/vast/home/brad/git/cl-integration-2/server && npx vitest run src/schema/AgentActionSchema.test.ts src/surfaces/surfacesTabsCompat.test.ts`
> → green. Only the *registry-moves-the-tab-list* half (§6.1's "YAML is king" note) may still be open — check
> whether `surfaces.yaml`'s `sequences` entry declares `tabs:` before doing it.

Edit `schema/workflow/agent-action.schema.yaml` (`target.oneOf`) — add, before the generic `$ref` member:

```yaml
    # A sequence-surface tab (deep-linkable view state, no record identity)
    - type: object
      required: [ kind, tab ]
      properties:
        kind: { const: sequence-tab }
        tab: { enum: [ Editor, Assay, Analysis, Setup, Import, Knowledge ] }
      additionalProperties: false
    # A record the sequences surface can select (store-verified by the compiler)
    - type: object
      required: [ kind, recordId ]
      properties:
        kind: { const: sequence-record }
        recordId: { type: string }
        label: { type: string }
      additionalProperties: false
```
The tab enum duplicates the TS `const tabs` at `SequencesPage.tsx:14`. **YAML is king:** move the list into
`schema/registry/surfaces/surfaces.yaml`'s `sequences` entry (add a `tabs:` array) and have `SequencesPage` read it
from the registry, so the enum and the UI cannot drift. Add a compatibility test
`app/src/sequences/SequencesPage.tabs.test.tsx` asserting the rendered tab buttons equal the registry's `tabs`.

Tests: extend `server/src/schema/AgentActionSchema.test.ts` with valid `sequence-tab`/`sequence-record` cases and an
invalid tab (`tab: Rogue`) case.
```bash
cd /mnt/vast/home/brad/git/wt/UNIVERSAL-CHAT-1/server && npx vitest run src/schema/AgentActionSchema.test.ts
```
Expected: new cases pass (RED before the schema edit).

### Task 6.2 — server compiles it (no new emitter)

> **ALREADY DONE ON LANE 2 for both target kinds** (see the §6.1 note). Do not re-implement; add only the
> `sequence-tab`/`sequence-record` coverage if the existing tests turn out not to assert the invented-id case.

`server/src/ai/compileWorkspaceAction.ts` already resolves/validates and rejects unknown target kinds
(`:468`). Add the two kinds to its resolution switch: `sequence-record` → store-verified id (identical to the
existing record path); `sequence-tab` → pass-through after Ajv (no store lookup). Add a server test that an
invented `sequence-record` id yields a diagnostic and ZERO action:
```bash
cd /mnt/vast/home/brad/git/wt/UNIVERSAL-CHAT-1/server && npx vitest run src/ai/compileWorkspaceAction
```
Expected: green; `action` absent on the invented-id case.

### Task 6.3 — client executes it through the human click path

> **ALREADY DONE ON LANE 2** — `app/src/sequences/applyAgentAction.ts` +
> `createSequencesAgentActionHandler` (commits `ded96d73`, fix cycles `6527f815`/`62a7b7b5`) do exactly this,
> including inheriting the `canLeave()` draft guard and named refusals. The `SequencesPage` already passes
> `onAgentAction` (`app/src/sequences/SequencesPage.tsx:57`). Verify, do not rebuild:
> `cd /mnt/vast/home/brad/git/cl-integration-2/app && npx vitest run src/sequences/applyAgentAction.test.ts`.

In `SequencesPage.tsx` pass `onAgentAction` to `useAiChat`:

```tsx
onAgentAction: action => proposeSequenceNavigation(action, {
  canLeave: () => editorRef.current?.canLeave() !== false,
  setTab, setSelected: selectRecord, registry: surfaces,
})
```
New pure module `app/src/sequences/applySequenceAction.ts` + test mirroring the harness precedent's Phase 3.3:
`sequence-tab` → `setTab`; `sequence-record` → select (respecting `canLeave()`, returning the honest "unsaved draft"
diagnostic string when blocked); unknown → diagnostic, **zero state movement**. The pane surfaces the returned
diagnostic as a named system bubble (the `useAiChat` contract already does this: `:577-580`).

```bash
cd /mnt/vast/home/brad/git/wt/UNIVERSAL-CHAT-1/app && npx vitest run src/sequences/applySequenceAction.test.ts
```
Expected green. Commit: `feat(sequences): agent_action frames drive tabs and selection through the click path`

### Task 6.4 — "…the run where we used clofibrate as the positive control" (project-scoped search)

Design: the model does **not** guess a run id. It emits an `open-surface` action with `surface: run-design…` —
no. The honest mechanism, reusing existing data: the action carries a **search descriptor**, the server resolves it
through the graph-search engine already in the repo (`POST /api/search/graph/plan` `{text}` →
`POST /api/search/graph` with the resulting `GraphQuery`, spec `specs/graph-search.md`), scoped to the current
project by default, and returns either one resolved ref (→ `open-surface` with a store-verified target), several
(→ an ambiguity list the scientist picks from), or none (→ "no run in this project matched").

Steps (each TDD, each ≤5 min):
1. RED: `server/src/ai/resolveNavigationSearch.test.ts` — a stubbed graph-search service returning two runs for
   "clofibrate positive control" must produce an AMBIGUOUS result (candidates listed, no action emitted), one run
   must produce a resolved `open-surface` action, zero must produce a not-found diagnostic. Implement
   `server/src/ai/resolveNavigationSearch.ts` as a thin adapter over the existing engine; **no new query language**
   and no keyword hardcoding (the engine plans the text).
2. GREEN: wire it into the orchestrator's `agent_action` emit branch (`:2433-2456`) ahead of
   `compileWorkspaceAction` — a `search`-flavoured proposal resolves first, then compiles.
3. Client: ambiguity renders as a clarification card (`ClarificationPicker` pattern already exists) whose answer
   re-issues the action with the chosen ref; resolution navigates via `openSurface` (`app/src/shared/session/openSurface.ts`).
4. e2e: prompt "take me to the run where we used clofibrate as the positive control" → run surface opens; assert
   **zero writes** (fetch the target record's `contentSha` before and after, same value) and that a `contextNote`
   never replaces the resolved tab label.

Commit: `feat(ai): navigation by project-scoped search (clofibrate positive-control run)`

---

## 11b. Phase 6b — Navigation defects observed live (two transcripts, 2026-10-15)

Verbatim evidence, from the sequences pane on `:5193` and from the **event editor's** chat:

- `switch to the Analysis tab` → sometimes `Term "Analysis" did not resolve to any local term or workspace record. Nothing was focused.`, sometimes `Opened Analysis — nothing was written.`, sometimes `Proposal ready for review in the sequence workspace.`
- `switch to the Billing tab` and `Switch to the assay tab` → both answered `Opened sequences — nothing was written.`
- `focus on record ANR-000001` → `Focused on PB-CH-5 review revision — nothing was written.` (the bind is CORRECT: `ANR-000001` is an `analysis-run` titled "PB-CH-5 review revision" — verified via `GET /api/records/ANR-000001`; the surface simply cannot select that kind)
- one turn died at `agent-action envelope rejected by the registered agent-action schema: /: Expected type: object`
- **event editor**: `Take me to the sequence editor` → `Opened sequences — nothing was written.` with tool trace `agent_intent · workspace_action · 1 field: action` and the executor line `open-surface 'sequences' needs a target id to route`
- every sequences turn shows event-drafting chrome: `Processing sequences request… / Skipping compiler preflight; asking AI to call compile_event_graph_draft directly… / No events generated.`

Tasks below fix the cluster. Each is TDD and ≤5 minutes; the invariants they establish are: **a surface is routable or explicitly excused**, **the server never reports a navigation it cannot route**, **declared `selectableKinds` is enforced where the decision is made**, and **no opaque Ajv root errors**.

### Task 6b.1 (RED) — every registered surface declares its routability

New `server/src/surfaces/surfacesRoutable.test.ts`:

```ts
import { describe, expect, it } from 'vitest'
import { readFileSync } from 'node:fs'
import { parse } from 'yaml'

const doc = parse(readFileSync(new URL('../../../schema/registry/surfaces/surfaces.yaml', import.meta.url), 'utf8'))

describe('surface routability', () => {
  it('every surface is deep-linkable (path token or declared query) or explicitly excused', () => {
    for (const s of doc.surfaces as Array<Record<string, unknown>>) {
      const tokens = [...String(s.path).matchAll(/:([A-Za-z][A-Za-z0-9]*)/g)].map(m => m[1])
      const query = Object.keys((s.query ?? {}) as Record<string, string>)
      const routable = tokens.length > 0 || query.length > 0
      const excused = s.deepLink === false && typeof s.deepLinkReason === 'string' && String(s.deepLinkReason).length > 0
      expect(routable || excused, `surface "${String(s.id)}" is neither routable nor excused`).toBe(true)
    }
  })
  it('a declared query name maps to an objectType or the literal "string"', () => {
    for (const s of doc.surfaces as Array<Record<string, unknown>>) {
      for (const [name, kind] of Object.entries((s.query ?? {}) as Record<string, string>)) {
        expect(typeof name).toBe('string')
        expect(typeof kind).toBe('string')
        expect(kind.length).toBeGreaterThan(0)
      }
    }
  })
})
```

```bash
cd /mnt/vast/home/brad/git/cl-integration-2/server && npx vitest run src/surfaces/surfacesRoutable.test.ts
```
Expected RED: `find`, `analysis`, `knowledge`, `ingestion`, `sequences` are neither routable nor excused.

### Task 6b.2 (GREEN) — make the surfaces routable in YAML and teach `surfaceRoute` query params

`schema/registry/surfaces/surfaces.yaml` — give `sequences` a route that matches the app AND the page's existing
deep-link consumption (`SequencesPage.tsx:28-32` reads `?record=`), and do the same (routable-or-excused) for
`analysis`, `knowledge`, `ingestion`, `find`:

```yaml
  - id: sequences
    label: "Sequences"
    path: "/lab/sequences"
    query:
      record: sequence        # ?record=<id> → the page selects that record
      tab: string             # ?tab=Analysis → the page opens that tab (Task 6b.3)
    objectTypes: [sequence, oligo-spec, assay-definition, analysis-run]
    selectableKinds: [sequence, sequence_interval, oligo-spec]
    aiRole: "sequence authoring and reproducible analysis"
    tabs: [ Editor, Assay, Analysis, Setup, Import, Knowledge ]
```

`app/src/shared/surfaces/surfaceRoute.ts` — extend the pure resolver (keep it pure; no fetch, no DOM):

```ts
export interface SurfaceTarget {
  surface: string
  active: { objectType: string; objectId: string }
  /** Extra values for declared query names (e.g. { tab: 'Analysis' }). */
  query?: Record<string, string>
}

export function surfaceRoute(target: SurfaceTarget, registry: SurfaceSpec[]): string | null {
  const spec = registry.find((s) => s.id === target.surface)
  if (!spec) return null
  const tokens = [...spec.path.matchAll(/:([A-Za-z][A-Za-z0-9]*)/g)].map((m) => m[1]!)
  const params = spec.params ?? {}
  const querySpec = (spec.query ?? {}) as Record<string, string>
  if (tokens.length === 0 && Object.keys(querySpec).length === 0) return null
  let route = spec.path
  for (const token of tokens) {
    const wantedType = params[token]
    if (!wantedType || wantedType !== target.active.objectType || !target.active.objectId) return null
    route = route.replace(`:${token}`, encodeURIComponent(target.active.objectId))
  }
  if (tokens.length === 0) {
    const filled = Object.entries(querySpec).flatMap(([name, kind]) => {
      const value = name === 'record' ? target.active.objectId : target.query?.[name]
      if (!value) return []
      if (kind !== 'string' && kind !== target.active.objectType) return []
      return [`${encodeURIComponent(name)}=${encodeURIComponent(value)}`]
    })
    if (filled.length === 0) return null          // honest unroutable — never a guessed route
    route = `${route}?${filled.join('&')}`
  }
  return route
}
```

Also add `query?: Record<string, string>` to `SurfaceSpec` in **both** `server/src/surfaces/surfaces.ts` (loader
validation mirroring `params`, with a test in `server/src/surfaces/surfaces.test.ts`) and
`app/src/shared/surfaces/registry.ts` (pure passthrough).

RED first — extend `app/src/shared/surfaces/surfaceRoute.test.ts`: a query-only entry routes to
`/lab/sequences?record=SEQ-1`; `{ query: { tab: 'Analysis' } }` yields `?record=SEQ-1&tab=Analysis`; an unrelated
`objectType` yields `null`; a surface with neither params nor query yields `null`.

```bash
cd /mnt/vast/home/brad/git/cl-integration-2/app && npx vitest run src/shared/surfaces/surfaceRoute.test.ts
```
Expected: green, including the three new `null`/query cases. Commit: `feat(surfaces): declared query-param deep links (sequences reachable at last)`

### Task 6b.3 — the page honours the declared query, so the route lands somewhere

`app/src/sequences/SequencesPage.tsx`: initialise the tab from `?tab=` **validated against the registry's declared
`tabs` list** (already fetched via `loadSurfaceRegistry`), keeping the existing `?record=` behaviour (`:28-32`);
an undeclared `?tab=` falls back to the current default without a misleading message.
Test `app/src/sequences/SequencesPage.deepLink.test.tsx`: `?tab=Analysis` renders the Analysis tab; `?tab=Billing`
renders the default tab. Commit: `feat(sequences): honour ?tab= deep links validated against the declared tab list`

### Task 6b.4 (RED→GREEN) — the server never claims a navigation it cannot route

`server/src/ai/compileWorkspaceAction.ts`, `verb === 'open-surface'` (around `:657-671`, the no-target
fall-through):

```ts
} else if (verb === 'open-surface') {
  const entry = deps.surfaces.get(surface)
  const declaredTabs = entry?.tabs ?? []
  const declaredQuery = Object.keys(entry?.query ?? {})
  if (proposalObj.target === undefined) {
    return {
      ok: false,
      diagnostics: [{
        code: 'UNSUPPORTED_TARGET',
        message:
          `Opening the ${surface} surface needs a target. ` +
          (declaredTabs.length > 0 ? `Name one of its tabs (${declaredTabs.join(', ')})` : 'Name a record') +
          (declaredQuery.length > 0 ? `, or a record to open (${declaredQuery.join(', ')}).` : '.') +
          ' Nothing was opened.',
      }],
    }
  }
}
```
Tests (`server/src/ai/compileWorkspaceAction.test.ts`): targetless open-surface on a tabs-bearing surface →
refusal listing the tabs, `action` absent; targetless open-surface on a query-routable surface → refusal naming the
query names; a valid `sequence-tab` target still compiles. Plus an orchestrator test
(`server/src/ai/AgentOrchestrator.workspaceAction.test.ts`) asserting the summary NEVER prints `Opened <surface>` on a
refusal path. Commit: `fix(ai): a targetless open-surface is a named refusal, never "Opened <surface>"`

### Task 6b.5 (RED→GREEN) — enforce declared `selectableKinds` where the decision is made

`resolveTarget` (`compileWorkspaceAction.ts:493-504`, the `sequence-record` / record-ref branch): after
`bindRecordId`, read the surface's declared kinds and gate the bind:

```ts
const declaredKinds = deps.surfaces.get(surface ?? '')?.selectableKinds ?? []
const boundKind = String((bound.payload as { kind?: string }).kind ?? '')
if (declaredKinds.length > 0 && boundKind && !declaredKinds.includes(boundKind)) {
  return {
    code: 'UNSUPPORTED_TARGET',
    message:
      `Record "${bound.id}" (kind ${boundKind}) is not a kind this surface can select ` +
      `(it declares ${declaredKinds.join(', ')}). Nothing was focused.`,
    term: bound.id,
  }
}
```
Test with the REAL case: `{ action: 'focus', target: { kind: 'sequence-record', recordId: 'ANR-000001' } }` on
`surface: 'sequences'` → refusal naming `analysis-run` and the declared kinds, zero action; a `sequence` id still
focuses. Commit: `fix(ai): the surface's declared selectableKinds gates focus, server-side`

### Task 6b.6 (RED→GREEN) — an id-shaped token binds by id or refuses by id, never term-resolves

In `resolveTarget`'s record/term branch, before spine resolution: if the token matches an id shape
(`/^[A-Z][A-Z0-9-]{2,}$/`) then `deps.store.get(token)` is the answer — a hit binds (Task 6b.5's kind gate applies),
a miss is `UNRESOLVED_RECORD: "No record with id ANR-000001. Nothing was focused."` — never the generic term
message and never a fuzzy label. Test: an id-shaped miss produces that message; the same token as a *label* (no id
shape) still goes through term resolution. Commit: `fix(ai): id-shaped targets never fall back to term resolution`

### Task 6b.7 (RED→GREEN) — parse a string envelope before validating

Step 1 of `compileWorkspaceAction` (`:598-624`): normalise the intake first —

```ts
function asProposalObject(raw: unknown): Record<string, unknown> | null {
  if (typeof raw === 'string') {
    try { return asRecord(JSON.parse(raw)) } catch { return null }   // decodeSequenceAction precedent
  }
  return asRecord(raw)
}
```
and when it is still null, the diagnostic names what arrived (`"...arrived as a ${typeof raw} / array, not an object — nothing was applied."`) instead of `/: Expected type: object`. Tests: a JSON-string envelope compiles identically to its object form; a bare string refuses with the new message. Commit: `fix(ai): unwrap a JSON-string agent-action envelope; name what arrived`

### Task 6b.8 — sequences navigation stops riding the event-draft pipeline (needs a ruling)

`AgentOrchestrator.ts:1106` forces the event-draft tool for `surface === 'sequences'`, `:1145` pushes
`FORCED_DRAFT_TOOL_INSTRUCTION`, `:1185` disables preflight — which is why every navigation ask shows
`Processing sequences request… / asking AI to call compile_event_graph_draft directly… / No events generated.`
Minimal change: for a surface whose registry entry declares `tabs`, a **navigation-only turn** (the structured call
is `workspace_action`) MUST NOT carry the forced-draft instruction nor the drafting chrome; a drafting ask is
untouched (regression guard: "save this sequence GGATGCCATAG" still proposes, as the transcript shows it does).
Decide by the structured call, never by keyword-scanning prose.
**Ruling needed:** keep it as a widened forced-emission enum, or declare a turn-type policy in
`config/drafting/*.yaml` (`navigationTurn` allowed where the surface declares `tabs`). Recommendation: declared
policy data, not a TS surface special case (repo rule #2).
Tests: RED `AgentOrchestrator.workspaceAction.test.ts` — a navigation ask on sequences yields exactly one
`agent_action` frame and a summary without the drafting phrases; drafting still drafts.

### Task 6b.9 — e2e: six asks, one honest line each, zero writes

Extend `app/e2e/sequences-harness-chat.spec.ts` (stubbed stream) with six turns: valid tab, undeclared tab
(`Billing`), selectable record, unselectable record (`analysis-run`), cross-surface (`take me to the sequence
editor`), targetless open-surface. Assert per turn: exactly ONE honest line in the pane, the correct effect (tab
switched / record selected / nothing changed), and **zero writes** (`contentSha` of a touched record identical
before and after). Commit: `test(nav): e2e — six navigation asks, one honest line each, zero writes`

---

## 12. Tests / validation (the gates)

Run from the worktree root unless stated. Record every verbatim tail in the deliverable report.

| Gate | Command | Expected |
|---|---|---|
| Server typecheck | `cd server && npx tsc --noEmit 2>&1 \| grep -c "error TS"` | `== BASE(server)` |
| App typecheck | `cd app && npx tsc --noEmit 2>&1 \| grep -c "error TS"` | `== BASE(app)` |
| Server scoped suites | `cd server && npx vitest run src/sequences src/ai src/schema` | new suites green; fail-set unchanged vs baseline |
| App unit scoped | `cd app && npx vitest run src/sequences src/agent` | all green |
| App unit full | `cd app && npx vitest run` | fail-SET equal to baseline (counts drift; compare the SET) |
| e2e | `cd app && npx playwright test e2e/sequences-harness-chat.spec.ts e2e/three-pane-harness.spec.ts --project=chromium` | all pass; the run-harness spec is **unmodified** |
| Pipeline freeze | `git diff --name-only <base>...HEAD -- server/src/compiler/scientistIntent schema/scientist-intent server/src/ai/runChatbotCompile.ts` | EMPTY |
| Identity unit | `cd server && npx vitest run src/sequences/sequenceIdentity.test.ts` | `4 passed` |
| Merge unit | `cd server && npx vitest run src/sequences/SequenceService.merge.test.ts` | green: refs repointed, members `supersededByRef`, exactly one receipt, idempotent |
| Duplicates endpoint (live) | `curl -s localhost:<port>/api/sequences/duplicates \| jq '.groups\|length'` | `1` — the `NR_028961` group of 9 (before Task 4b.9), `0` after |
| Duplicate prevention | `cd server && npx vitest run src/sequences/SequenceService.identity.test.ts` | green: two same-accession saves ⇒ one record, `reused: true` |
| Surface routability invariant | `cd server && npx vitest run src/surfaces/surfacesRoutable.test.ts` | green: every surface routable or explicitly excused |
| Route resolver | `cd app && npx vitest run src/shared/surfaces/surfaceRoute.test.ts` | green incl. query-only routes + honest `null` cases |
| No false navigation success | `cd server && npx vitest run src/ai/compileWorkspaceAction.test.ts src/ai/AgentOrchestrator.workspaceAction.test.ts` | green: targetless open-surface and out-of-kind focus are refusals; the summary never prints `Opened <surface>` on a refusal |
| Browser (rule 12) | operator-designated stack, live `/lab/sequences` | see below |

**Browser acceptance (must be run by a browser reviewer or the operator, receipts under `~/.hermes/cl/receipts/UNIVERSAL-CHAT/`):**

1. Library shows `Select all (N)` / `Deselect all` / `N selected`; checking three rows raises the count without
   switching the editor tab.
2. Prompt "Do a sequence alignment of selected sequences" → the proposal card appears **inside the chat panel** with
   the verbatim YAML; no `Structured action request` textarea exists on the page.
3. With no configured `mafft` endpoint, Apply is absent and the panel says so, naming Setup. **Never** `Record not found`.
4. With a configured `mafft` endpoint, Apply produces an `analysis-run` whose inputs are real record ids; open the
   run and confirm the aligned members equal the selection.
5. Prompt "take me to the run where we used clofibrate as the positive control" → a run surface opens (or an honest
   ambiguity list); `contentSha` of the visited records is unchanged before/after (zero-write discipline).
6. Duplicates: the Library shows `9 copies` on the `NR_028961` row; `Show merged` off hides the eight copies; the
   `Merge duplicates` card lists all nine with the elected survivor; after applying, the Library shows **one** row,
   the store holds 16 sequences (was 24), the survivor is still 1462 bp / `e2280dabad28…`, and the eight members
   carry `supersededByRef` with a merge receipt attached.
7. Re-importing `NR_028961` after the merge reports **"Already in the library — reused"** and creates nothing
   (store count unchanged).

---

## 13. Risks, tradeoffs, open questions

1. **Two chat engines remain.** This plan unifies every `useAiChat` surface; the run workspace keeps `AiTabPanel`
   (`useChatThread`). Collapsing run onto the shared pane is a larger refactor (ghost preview, TermPanel,
   QuestionsPanel) — explicitly out of scope; list it as the follow-on spec.
2. **Composer parity.** `HarnessChatPane` starts with a plain `<textarea>` (what sequences has today). TipTap
   composer, clarification pickers and term panels are follow-ons once friction is confirmed acceptable.
3. **`onProposalReview` as the single review hook** means the pane cannot itself decide "editor draft vs apply" —
   by design (the surface owns domain behaviour). The cost: each new surface must publish the hook. Accept it.
4. **The Phase 5.3 cohort-filling rule** (surface fills `queries` from the cohort when the model omitted it) is a
   deterministic repair, not a silent substitution — it must say so in the card text. If the cohort is empty the
   card must refuse, never fall back to "all sequences".
5. **Search-based navigation (6.4)** depends on the graph-search planner's quality. Keep the three-outcome contract
   (resolved / ambiguous / not-found) so a weak plan degrades into a question, never a wrong jump. No keyword
   shortcuts in TS.
6. **Tab list as data (6.1)** touches `surfaces.yaml`, which the pipeline also edits. Re-verify the file at the
   branch base before editing; if a lane is mid-edit, defer the registry half and keep the schema enum with a
   compatibility test (stopgap, documented).
7. **Front-end verification needs a served stack.** The operator decides which stack serves the branch (AS-5).
   Never restart a lane stack; never `pkill`.
8. **Open question — should the Library cohort survive navigation?** (e.g. cohort kept when the user opens a record
   or switches tabs). Recommendation: keep it in component state only (no URL/session persistence) until a scientist
   asks otherwise; persisting selection is a visible-behaviour decision, not an implementation detail.
9. **Open question — does "align the selected" ever bypass review?** Recommendation: no. Every capability with a
   `reviewPolicy: explicit-accept` (declared in `surfaces.yaml`, per the predecessor plan's Phase 4a) shows a card.
   A one-click "just run it" is a separate ruling.
10. **Definition of done for this plan:** Phases 1–5 **and 4b and 6b** green with a browser receipt, plus the live
    dedup run (Task 4b.9) recorded with before/after counts under `~/.hermes/cl/receipts/UNIVERSAL-CHAT/dedupe/`;
    Phase 6 (search navigation) green or explicitly carved out into its own dispatched item with the reason recorded
    in the report. Browser acceptance additionally requires the six navigation asks of Task 6b.9 to each produce ONE
    honest line on a live stack — no pair of contradictory statements in a single turn.
11. **Id derivation changes the shape of future saves only (4b.3).** Existing ids are left alone — never renumber
    records to make them "pretty": pinned revisions, session documents and receipts all key on those ids. The merge
    (4b.6) is the only sanctioned consolidation, and it never deletes a record.
12. **Accession-vs-content conflicts are scientific questions, not merge candidates.** Two records sharing an
    accession but differing in canonical residues must stay visible (`accession-content-mismatch`) and must never
    auto-merge; the same rule applies when the accession facet is absent and identity falls back to residues.
13. **Merging is reference surgery.** `repointRefsInPayload` handles refs *by id*; a referrer that embeds a copy of
    the sequence's residues instead of a ref would not be repointed. Every merge therefore runs the
    "which records mention any member id" scan first and **refuses with a diagnostic if it finds a referrer the
    helper cannot classify** (fail-loud; never a partial surgery). Record the scan result in the receipt.
14. **`identity.yaml` is a new global seam.** Changing a facet list changes identity for every future save. Treat
    edits to it as schema changes: a version bump plus a test proving old and new ids agree for unchanged identity.
15. **The forced-draft design on sequences is the root of "navigation is unreliable" (6b.8).** Navigation currently
    competes with `FORCED_DRAFT_TOOL_INSTRUCTION` on every turn, so the model sometimes drafts, sometimes emits a
    term, sometimes emits a targetless open-surface. Fixing the reporting (6b.4) without fixing the turn type leaves
    the flakiness; fixing the turn type without 6b.4 leaves the lying summary. Do both, and get the ruling (declared
    policy data vs widened enum) before touching the orchestrator.
16. **Routability is now a registry contract (6b.1).** A new surface that declares neither a `:token` path nor a
    `query:` map — and is not explicitly excused — will never be reachable by the AI, and the failure mode is the
    silent one the transcripts show. The invariant test is what keeps this honest; do not weaken it to make a new
    surface pass.
17. **Server/client gate parity.** `selectableKinds` now gates in two places (server 6b.5, client
    `applyAgentAction.ts`). Keep the client gate (defence in depth, and it is the one that runs for values the
    server did not see), but the server must be the one that speaks first so a turn never carries two contradictory
    statements.
