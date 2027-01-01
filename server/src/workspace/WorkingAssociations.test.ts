import { it, expect, vi } from 'vitest'
import Database from 'better-sqlite3'
import { ScientificWorkspace } from './ScientificWorkspace.js'
import { sourceOutline } from './sourceOutline.js'
import { prepareAssociation, controllerWorkspace, controllerRoute } from '../agent-runtime/UniversalController.js'
import type { AppContext } from '../server.js'
import type { ChatTurn } from '../agent-runtime/types.js'
const pages = [
  {
    pageNumber: 1,
    text: '# Example\n## Formulation: Blue ink\n- Pigment\n- Water\n## Main\n### Steps:\n1. Begin\n2. Finish\n## Appendix\n1. Check\n',
  },
]
it('keeps numbered source sections distinct from ingredients and quoted examples', () => {
  const outline = sourceOutline([...pages, { pageNumber: 2, text: '~~~\n1. Example only\n~~~' }])
  expect(outline.protocol.map((s) => [s.section, s.label])).toEqual([
    ['Main', 'Begin'],
    ['Main', 'Finish'],
    ['Appendix', 'Check'],
  ])
  expect(outline.formulation.map((s) => s.quote)).toEqual(['- Pigment', '- Water'])
})
it('resolves a formulation by section and keeps both links private, revisioned and independently removable', async () => {
  const db = new Database(':memory:')
  const doc = {
    recordId: 'doc',
    meta: { contentSha: 'one' },
    payload: { kind: 'vendor-pdf', title: 'notes.md', extractedText: pages },
  }
  const run = { recordId: 'r', meta: { contentSha: 'run' }, payload: { kind: 'run' } }
  let allowed = true
  const ctx = {
    store: { get: async (id: string) => (id === 'doc' ? doc : run) },
    authorizationService: { canAccess: async () => allowed },
    sourceReads: {
      view: async () => ({
        entries: new Map([['doc', { recordId: 'doc', kind: 'vendor-pdf', title: 'notes.md' }]]),
        ids: new Set(['doc']),
      }),
    },
  } as unknown as AppContext
  const workspace = (ctx.scientificWorkspace = new ScientificWorkspace(db, ctx))
  const links = workspace.associations
  links.index('a', 'doc', 'one', pages)
  const turn = {
    messageId: 'm',
    sources: [{ recordId: 'r', revision: 'run', placementSnapshot: run.payload }],
  } as ChatTurn
  const state = controllerWorkspace(
    { runId: 'r', labwares: [], eventSummary: '', availableVerbs: [], vocabPackId: 'general' },
    turn,
    undefined,
    ctx,
  )
  const prompt = 'Use the blue ink formulation'
  expect(controllerRoute(state, prompt, turn, undefined, false)).not.toBe('model')
  const result = await prepareAssociation(
    ctx,
    'a',
    state,
    prompt,
    turn,
    undefined,
    new AbortController().signal,
    vi.fn(),
  )
  expect(result?.workingLink).toMatchObject({ role: 'formulation', runId: 'r', sourceId: 'doc' })
  const link = { role: 'protocol' as const, sourceId: 'doc', sourceToken: 'one' }
  await links.link('a', 'r', link)
  expect(await links.read('b', 'r')).toEqual([])
  expect((await links.read('a', 'r')).map((l) => l.rows.length).sort()).toEqual([2, 3])
  allowed = false
  expect(await links.read('a', 'r')).toEqual([])
  allowed = true
  doc.meta.contentSha = 'two'
  expect((await links.read('a', 'r')).every((l) => l.stale && !l.rows.length)).toBe(true)
  await expect(links.link('a', 'r', link)).rejects.toThrow(/changed/)
  links.remove('a', 'r', link)
  expect(await links.read('a', 'r')).toHaveLength(1)
  db.close()
})
