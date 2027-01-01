import { prefix, roles, type Role } from '../workspace/associationRoles.js'
import type { AppContext } from '../server.js'
import type { AgentResult } from '../ai/types.js'
import type { ChatTurn } from '../agent-runtime/types.js'
import { object, token } from '../revisions/RecordRevisionService.js'
import { ProtocolWorkbenchAcceptance } from './ProtocolWorkbenchAcceptance.js'
import { loadWorkstateTabKindMapping } from '../drafts/workstateCompile.js'

import { compact, associationQuery, titleKey } from '../ai/procedureQuery.js'

export async function resolveRunAssociation(
  ctx: AppContext,
  actor: string,
  runId: string | undefined,
  prompt: string,
  turn: ChatTurn,
  previous: ChatTurn | undefined,
  signal: AbortSignal,
  status: (s: string) => void,
  held?: AgentResult['procedureSource'],
  projectId?: string,
  role: Role = 'protocol',
): Promise<AgentResult | undefined> {
  const services = ctx.protocolAuthoring
  if ((role === 'protocol' && !services) || !ctx.sourceReads) return
  const question = previous?.delivery?.result.clarificationRequests?.find(
    (q) => q.id === prefix(role) + '-source-' + previous.messageId,
  )
  const answer = question && turn.answers?.find((a) => a.requestId === question.id)
  const titleQuestion = previous?.delivery?.result.clarificationRequests?.find(
    (q) => q.id === prefix(role) + '-title-' + previous.messageId,
  )
  const titleAnswer = titleQuestion && turn.answers?.find((a) => a.requestId === titleQuestion.id)
  const query = titleAnswer ? titleKey(titleAnswer.value, role) : associationQuery(prompt)?.query
  if (!held && !answer && !titleAnswer && (query === undefined || turn.answers?.length)) return
  if (runId) {
    const run = await ctx.store.get(runId)
    const revision = run && token(run)
    if (
      !run ||
      !revision ||
      loadWorkstateTabKindMapping(roles[role].destination)[String(object(run.payload).kind)]?.idField !==
        'runId' ||
      (held && projectId && object(run.payload).studyId !== projectId) ||
      !(await ctx.authorizationService.canAccess(actor, 'read', run))
    )
      throw new Error('Run unavailable.')
    if (!turn.sources.some((s) => s.recordId === runId))
      turn.sources.push({ recordId: runId, revision, placementSnapshot: object(run.payload) })
  }

  status('Looking for the ' + role + ' in your library…')
  const checkpoint = runId ? await services?.workbench.get(actor, runId) : undefined
  const current = role === 'protocol' ? checkpoint : undefined
  const inventory = await ctx.sourceReads.view({ userId: actor })
  const docs = [...inventory.entries.values()].filter(
    (d) => d.kind === 'vendor-pdf' && inventory.ids.has(d.recordId),
  )
  const selected = answer && question?.options?.find((o) => o.label === answer.value || o.id === answer.value)
  if (answer && !selected) throw new Error('Choose a document from the offered sources.')
  const workspace = ctx.scientificWorkspace
  const sections =
    query && !selected && !held
      ? await workspace?.associations.matchingSections(actor, role, inventory.ids, (name) =>
          titleKey(name, role).includes(query),
        )
      : undefined
  // Documents linked before discovery indexing can still supply a named section.
  if (
    sections &&
    query &&
    checkpoint?.sourceId &&
    inventory.ids.has(checkpoint.sourceId) &&
    !sections.has(checkpoint.sourceId)
  ) {
    const doc = await ctx.store.get(checkpoint.sourceId)
    if (doc && token(doc) && (await ctx.authorizationService.canAccess(actor, 'read', doc))) {
      const pages = object(doc.payload).extractedText
      if (
        Array.isArray(pages) &&
        workspace?.associations
          .outline(actor, checkpoint.sourceId, token(doc)!, pages)
          [role].some((row) => titleKey(row.section, role).includes(query))
      )
        sections.add(checkpoint.sourceId)
    }
  }
  const matches = docs.filter((d) =>
    held
      ? d.recordId === held.sourceId
      : selected
        ? d.recordId === selected.id
        : !query && current?.sourceId
          ? d.recordId === current.sourceId
          : !query ||
            compact(d.recordId) === query ||
            titleKey(d.title ?? '', role).includes(query) ||
            sections?.has(d.recordId),
  )
  const note = (text: string): AgentResult => ({ success: true, notes: [text] })
  if (!matches.length)
    return note(
      'I could not match a readable saved document. Use the document filename or check the library upload.',
    )
  if (matches.length > 24) {
    const message = 'Which saved document should I use? Enter its filename or a distinctive part of its title.'
    return {
      success: true,
      clarificationNeeded: message,
      clarificationRequests: [
        {
          id: prefix(role) + '-title-' + turn.messageId,
          kind: 'general',
          origin: 'harness',
          menuProvider: 'choice',
          prompt: message,
          options: [],
        },
      ],
    }
  }
  if (matches.length > 1) {
    const message = 'Which saved document should supply the ' + role + ' for this run?'
    return {
      success: true,
      clarificationNeeded: message,
      clarificationRequests: [
        {
          id: prefix(role) + '-source-' + turn.messageId,
          kind: 'general',
          origin: 'harness',
          menuProvider: 'choice',
          prompt: message,
          options: matches.map((d) => ({ id: d.recordId, label: (d.title || 'Document') + ' · ' + d.recordId })),
        },
      ],
    }
  }
  const sourceId = matches[0]!.recordId
  const source = await ctx.store.get(sourceId)
  const sourceToken = source && token(source)
  if (!source || !sourceToken || !(await ctx.authorizationService.canAccess(actor, 'read', source)))
    throw new Error('Source unavailable.')
  const title = String(object(source.payload).title || sourceId)
  if (held && held.sourceToken !== sourceToken)
    throw new Error('The selected source changed. Request the procedure again.')
  if (!turn.sources.some((s) => s.recordId === sourceId))
    turn.sources.push({ recordId: sourceId, revision: sourceToken })
  if (!runId) return { success: true, procedureSource: { sourceId, sourceToken, title } }
  const workingLink = { role, runId, sourceId, sourceToken }
  signal.throwIfAborted()
  if (role !== 'protocol') {
    if (!workspace) throw new Error('Personal workspace unavailable.')
    await workspace.associations.link(actor, runId, workingLink)
    return {
      ...note(title + ' · Linked as a provisional ' + role + ' in this run. No records were created.'),
      workingLink,
    }
  }
  if (!services) return
  const { workbench, engine } = services
  if (current && (current.sourceId !== sourceId || current.status !== 'ready'))
    return note(
      'This run already has another source or an unfinished intake. I left it intact. Review it in the Protocol pane before switching to ' +
        title +
        '.',
    )
  const acceptance = new ProtocolWorkbenchAcceptance(ctx, actor, runId)
  if (await acceptance.hasIncompleteSave())
    return note('Finish the incomplete procedure save before changing the draft.')
  signal.throwIfAborted()
  if (!current) {
    const saved = await workbench.acquire(
      actor,
      runId,
      { method: 'existing', existingId: sourceId },
      async () => {
        throw new Error('Expected a saved source.')
      },
      { onlyIfEmpty: true },
    )
    const checkpoint = await ctx.store.get(saved.recordId)
    if (checkpoint) await ctx.authorizationService.ensureOwnerPolicy(checkpoint, actor)
  }
  const view = await engine.get(actor, runId)
  if (view.source.id !== sourceId || view.sourceToken !== sourceToken || view.stale)
    return note('The source or draft changed. Review it before continuing.')
  signal.throwIfAborted()
  await workspace?.associations.link(actor, runId, workingLink)
  const review = view.preview ? await acceptance.get() : undefined
  const message = review?.attached
    ? 'The reviewed procedure is already attached.'
    : !view.source.pages.some((page) => page.text?.trim())
      ? 'No readable text yet. Check extraction in the library.'
      : 'Provisional source linked. Review the steps in the Protocol pane. No run events changed.'
  return { ...note(title + ' · ' + message), workingLink, procedureDraft: { runId, sourceId, sourceToken } }
}

// The draft is evidence for discussion, never a replacement for the immutable
// attached method or for state computed from run events.
export async function runProcedureContext(ctx: AppContext, actor: string, runId: string) {
  const services = ctx.protocolAuthoring
  if (!services || !(await services.workbench.get(actor, runId))?.sourceId) return
  const view = await services.engine.get(actor, runId)
  if (view.stale) return { status: 'stale' }
  return {
    status: 'provisional',
    sourceId: view.source.id,
    sourceToken: view.sourceToken,
    title: view.source.title,
    choices: view.choices,
    questions: view.questions.filter((q) => !view.choices[q.axisId]).map((q) => q.question),
    steps: view.preview?.draft.steps
      .slice(0, 80)
      .map((s) => ({ id: s.stepId, label: String(s.label ?? '').slice(0, 300) })),
    excerpt: view.source.pages
      .slice(0, 5)
      .map((p) => p.text.slice(0, 4000))
      .join('\n')
      .slice(0, 8000),
  }
}

// Only reuse the source family from a still-current, accepted review. Branch
// choices, local overrides and attachment authority belong to the previous run.
export async function reviewedFamily(
  ctx: AppContext,
  actor: string,
  runId: string,
  candidateId: string,
  candidateToken: string,
) {
  const matches = new Set<string>()
  for (const checkpoint of await ctx.store.list({ kind: 'protocol-source-workbench' })) {
    const saved = object(checkpoint.payload),
      state = object(saved.authoring)
    if (
      saved.ownerUserId !== actor ||
      saved.runId === runId ||
      typeof saved.runId !== 'string' ||
      state.candidateId !== candidateId ||
      state.candidateToken !== candidateToken ||
      typeof state.familyDraftId !== 'string' ||
      !(await ctx.authorizationService.canAccess(actor, 'read', checkpoint))
    )
      continue
    const family = await ctx.store.get(state.familyDraftId)
    if (
      !family ||
      token(family) !== state.familyDraftToken ||
      !(await ctx.authorizationService.canAccess(actor, 'read', family))
    )
      continue
    const review = await new ProtocolWorkbenchAcceptance(ctx, actor, saved.runId).get().catch(() => null)
    if (review?.status === 'accepted') matches.add(state.familyDraftId)
  }
  return matches.size === 1 ? [...matches][0] : undefined
}
