import { roleNames, prefix } from '../workspace/associationRoles.js'
import type { AppContext } from '../server.js'
import type { AgentResult, EditorContext } from '../ai/types.js'
import type { ChatTurn } from './types.js'
import { projectUse } from './ScientificIntent.js'
import { deckInspection } from './editorInspection.js'
import { object, token } from '../revisions/RecordRevisionService.js'
import { retrievalAdmission } from '../retrieval/SourceRollout.js'
import { associationQuery } from '../ai/procedureQuery.js'
import { resolveRunAssociation } from '../ingestion/resolveRunProcedure.js'

// Normalize observations before ChatTaskService authorizes and pins the records.
// The same input is then used for tool dispatch, model context and warm replay.
export async function normalizeWorkspace(
  ctx: AppContext,
  context: EditorContext,
  scope?: string,
): Promise<EditorContext> {
  const workspace = object(object(context).workspace)
  const observed =
    workspace.state === 'resolved' && typeof workspace.runId === 'string' ? workspace.runId : undefined
  const candidate = scope && /^[a-zA-Z0-9][a-zA-Z0-9._-]*$/.test(scope) ? await ctx.store.get(scope) : undefined
  const bound = candidate && object(candidate.payload).kind === 'run' ? candidate.recordId : undefined
  const ids = new Set([bound, observed, context.runId].filter(Boolean))
  if (ids.size > 1)
    throw new Error('The active run and conversation disagree. Reopen the intended run before continuing.')
  const runId = bound || context.runId || observed
  return runId && !context.runId ? { ...context, runId } : context
}

// Hosts supply observations. Only authorized task records can identify a target.
// Never infer the active run from a URL, the transcript or another open tab.
export function controllerWorkspace(
  context: EditorContext,
  turn: ChatTurn,
  projectId: string | undefined,
  services: AppContext,
  activeActionId?: string,
) {
  const runs = turn.sources.filter((s) => s.placementSnapshot?.kind === 'run')
  const run =
    runs.find((s) => s.recordId === context.runId) ?? (!context.runId && runs.length === 1 ? runs[0] : undefined)
  const reviewing = !!activeActionId || !!turn.actionId || turn.mode === 'dialogue'
  const inspection = context[projectUse]?.inspection ?? deckInspection(context.deckInspection, context.labwares)
  const component = libraryComponent(projectId, context.journeyThread?.scope)
  const capabilities = {
    library:
      services.sourceReads &&
      services.sourceRetrieval &&
      retrievalAdmission(services, { transport: 'native', component, componentVersion: '1.0.0' }).indexEnabled
        ? 'ready'
        : 'unavailable',
    formulation:
      reviewing || !services.scientificWorkspace || !services.sourceReads
        ? 'unavailable'
        : run
          ? 'ready'
          : 'needs-run',
    procedure:
      reviewing || !services.protocolAuthoring || !services.sourceReads
        ? 'unavailable'
        : run
          ? 'ready'
          : 'needs-run',
    inspection: inspection ? 'ready' : 'needs-plate',
    design: reviewing || context.attachedProtocol || context.eventGraphId ? 'unavailable' : 'ready',
  } as const
  return {
    capabilities,
    inspection,
    projectId,
    runId: run?.recordId,
    graphId: context.eventGraphId,
    plateIds: context.labwares.map((l) => l.labwareId),
    draft: context[projectUse]?.priorDesign?.revision,
    actionId: activeActionId ?? turn.actionId,
    reviewing,
  }
}
export type ControllerWorkspace = ReturnType<typeof controllerWorkspace>

export function libraryComponent(projectId?: string, scope?: string) {
  return projectId ? 'project-workspace-chat' : scope === 'add-source' ? 'add-source' : 'universal-chat'
}

export function prefetchLibrary(prompt: string, component: ReturnType<typeof libraryComponent>) {
  return (
    associationQuery(prompt) === undefined &&
    (component !== 'universal-chat' || /\b(?:library|corpus|documents?|pdfs?|uploaded files?)\b/i.test(prompt))
  )
}

const questions = roleNames.flatMap((role) =>
  ['source', 'title', 'run'].map((key) => prefix(role) + '-' + key + '-'),
)
export function pendingAssociation(turn?: ChatTurn) {
  return turn?.delivery?.result.clarificationRequests?.find((q) =>
    questions.some((prefix) => q.id === prefix + turn.messageId),
  )
}

function associationRequested(prompt: string, turn: ChatTurn, previous?: ChatTurn) {
  const question = pendingAssociation(previous)
  if (!turn.answers?.length) return associationQuery(prompt)?.role
  if (question && turn.answers.some((a) => a.requestId === question.id))
    return roleNames.find((r) => question.id.startsWith(prefix(r) + '-'))
  return undefined
}

// Explicit decisions and native reviews own their turns. Only a new command or
// a verified answer to a held question can enter a direct handler.
export function controllerRoute(
  workspace: ControllerWorkspace,
  prompt: string,
  turn: ChatTurn,
  previous: ChatTurn | undefined,
  heldDecision: boolean,
) {
  if (workspace.reviewing || heldDecision) return 'resume'
  const role = associationRequested(prompt, turn, previous)
  if (role && workspace.capabilities[prefix(role)] !== 'unavailable') return 'association'
  return 'model'
}

export async function prepareAssociation(
  ctx: AppContext,
  actor: string,
  workspace: ControllerWorkspace,
  prompt: string,
  turn: ChatTurn,
  previous: ChatTurn | undefined,
  signal: AbortSignal,
  status: (s: string) => void,
): Promise<AgentResult | undefined> {
  const held = previous?.delivery?.result.procedureSource
  const question = pendingAssociation(previous)
  const answer = question && turn.answers?.find((a) => a.requestId === question.id)
  const role = associationRequested(prompt, turn, previous)
  if (!role) return
  let runId = workspace.runId
  let source: typeof held
  if (answer && held) {
    const option = question?.options?.find((o) => o.label === answer.value || o.id === answer.value)
    if (!option || (runId && runId !== option.id))
      throw new Error('Choose a run from the offered list in the original conversation.')
    runId = option.id
    source = held
  }
  const result = await resolveRunAssociation(
    ctx,
    actor,
    runId,
    prompt,
    turn,
    previous,
    signal,
    status,
    source,
    workspace.projectId,
    role,
  )
  if (!result?.procedureSource) return result
  const options = []
  for (const run of await ctx.store.list({ kind: 'run' })) {
    signal.throwIfAborted()
    const p = object(run.payload)
    if (
      p.kind !== 'run' ||
      (workspace.projectId && p.studyId !== workspace.projectId) ||
      !token(run) ||
      !(await ctx.authorizationService.canAccess(actor, 'read', run))
    )
      continue
    options.push({ id: run.recordId, label: String(p.title || 'Run') + ' · ' + run.recordId })
  }
  const message = options.length
    ? 'Which run should receive ' + result.procedureSource.title + '?'
    : 'I found ' + result.procedureSource.title + '. Create or open a readable run to prepare it for review.'
  if (!options.length) return { success: true, notes: [message] }
  return {
    ...result,
    clarificationNeeded: message,
    clarificationRequests: [
      {
        id: prefix(role) + '-run-' + turn.messageId,
        kind: 'general',
        origin: 'harness',
        entityType: 'run',
        menuProvider: 'choice',
        prompt: message,
        options,
      },
    ],
  }
}
