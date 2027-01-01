import { documentInventory } from './DocumentInventory.js'
import type { AppContext } from '../server.js'
import type { DocumentEvidence } from '../ai/DocumentEvidence.js'
import type { SearchResult } from './types.js'
import { retrievalAdmission } from './SourceRollout.js'
import { executeSourceTool } from './SourceTools.js'
import { token } from '../revisions/RecordRevisionService.js'

const words = (s: string): string[] =>
  s
    .normalize('NFKC')
    .toLowerCase()
    .match(/[\p{L}\p{N}]+/gu) ?? []
const filler = new Set(
  'a an the do does have has we i you can could would please see show me my us our in about find what how why is was are there any it this that its from on of for to and tell say says read list library saved uploaded document documents file files pdf pdfs manual manuals which mention mentions contain contains describe describes explain across search all available'.split(
    ' ',
  ),
)

const inventoryWords = new Set(
  'many count total number corpus currently now upload did give your ve been'.split(' '),
)

export async function documentChat(
  ctx: AppContext,
  actor: string,
  prompt: string,
  openId: string | null,
  previous?: string,
  component: 'universal-chat' | 'add-source' | 'project-details' | 'project-workspace-chat' = 'add-source',
) {
  const scope = { transport: 'native', component, componentVersion: '1.0.0' } as const
  const pins: { recordId: string; revision: string }[] = []
  const evidence: DocumentEvidence = { status: 'unavailable', documents: [] }
  if (!ctx.sourceReads || !ctx.sourceRetrieval || !retrievalAdmission(ctx, scope).indexEnabled)
    return { pins, evidence }
  const view = await ctx.sourceReads.view({ userId: actor })
  const docs = [...view.entries.values()].filter((e) => e.kind === 'vendor-pdf' && view.ids.has(e.recordId))
  evidence.total = docs.length
  evidence.status = 'available'
  const normalized = words(prompt).join(' ')
  const inventory = /\b(documents|files|pdfs|library|corpus)\b/.test(normalized)
  const count = /\b(how many|count|number of)\b/.test(normalized)
  const inventoryOnly =
    (inventory || (count && /\b(document|file|pdf)\b/.test(normalized))) &&
    words(prompt).every((w) => filler.has(w) || inventoryWords.has(w))
  if (inventoryOnly && count) {
    const records = documentInventory(ctx, view)
    const ready = records.filter((r) => r.state === 'ready').length
    const failed = records.filter((r) => r.state === 'failed').length
    const pending = records.length - ready - failed
    evidence.inventoryAnswer = `Your library contains ${records.length} saved document${records.length === 1 ? '' : 's'}. ${ready} searchable, ${failed} failed, ${pending} pending.`
    return { pins, evidence }
  }
  const terms = [...new Set(words(prompt).filter((w) => !filler.has(w)))].slice(0, 20)
  const ranked = docs
    .map((d) => {
      const title = new Set(words(d.title ?? ''))
      const score = prompt.includes(d.recordId) ? 100 : terms.filter((w) => title.has(w)).length
      return { d, score }
    })
    .sort((a, b) => b.score - a.score)
  const best = ranked[0]?.score ?? 0
  const named = best ? ranked.filter((r) => r.score === best).map((r) => r.d) : []
  // An incidental workspace ID or previous hit is not a library filter.
  const refersBack = /\b(it|its|this|that|the above|previous)\b/.test(normalized)
  const focused =
    docs.find((d) => d.recordId === openId) ??
    (refersBack ? docs.find((d) => d.recordId === previous) : undefined)
  // A manual workspace is not a request to restrict search to a named manual.
  const documentMention = /\b(manual(?! bench\b)|pdf|document|file)\b/.test(normalized)
  const titleLookup = best === 100 || (best > 0 && documentMention && !refersBack)
  const matches = inventoryOnly
    ? docs
    : titleLookup
      ? named
      : focused && !inventory && !(best && best === terms.length && !refersBack)
        ? [focused]
        : []
  const remaining = titleLookup
    ? terms.filter((w) => !named.some((d) => words(d.title ?? '').includes(w)))
    : terms
  const passages = new Map<string, DocumentEvidence['documents'][number]['passages']>()
  async function search(query: string, ids: string[], mode: 'lexical' | 'related' = 'lexical') {
    const result = (await executeSourceTool(
      ctx,
      'lab.search',
      { query, scope: ids.length ? { recordIds: ids } : { adapterIds: ['extracted-documents'] }, limit: 5 },
      scope,
      mode,
    )) as SearchResult
    if (result.completeness === 'partial') evidence.status = 'partial'
    for (const { citation: c } of result.hits) {
      const loc = c.locator
      if (
        loc.kind !== 'record-commit' ||
        !docs.some((d) => d.recordId === loc.recordId) ||
        (ids.length && !ids.includes(loc.recordId))
      )
        continue
      const rows = passages.get(loc.recordId) ?? []
      if (rows.length < 3)
        rows.push({
          citationId: c.id,
          ...(loc.anchor.pageNumber ? { page: loc.anchor.pageNumber } : {}),
          excerpt: c.excerpt.slice(0, 1200),
        })
      passages.set(loc.recordId, rows)
    }
  }
  const ids = matches.slice(0, 5).map((d) => d.recordId)
  try {
    if (!inventoryOnly && docs.length) {
      if (remaining.length) {
        const query = remaining.slice(0, 6).join(' ')
        await search(query, ids)
        // Lexical search ANDs every word. Navigation and background details
        // can drown out the subject of a compound question. Retry at most
        // twice, with the same source restrictions, never on a single word.
        if (!passages.size && !titleLookup) {
          const question = words(prompt.split(/[?!\n]/, 1)[0] ?? '').filter(w => !filler.has(w))
          if (question.length > 2) {
            const last = question.at(-1)!
            const pairs = new Set([question.at(-2)! + ' ' + last, question[0]! + ' ' + last])
            for (const pair of pairs) {
              if (passages.size) break
              if (pair !== query) await search(pair, ids)
            }
          }
        }
      } else if (ids[0]) await search(ids[0], [ids[0]], 'related')
    }
  } catch {
    evidence.status = 'partial'
  }
  // A title is evidence of availability even when passage extraction is incomplete.
  const candidates = matches.length
    ? matches
    : docs.filter((d) => passages.has(d.recordId) || (best === terms.length && named.includes(d)))
  if (candidates.length > 8) evidence.status = 'partial'
  for (const d of candidates.slice(0, 8)) {
    const record = await ctx.store.get(d.recordId)
    const revision = record && token(record)
    if (!record || !revision || !(await ctx.authorizationService.canAccess(actor, 'read', record))) {
      evidence.status = 'partial'
      continue
    }
    pins.push({ recordId: d.recordId, revision })
    evidence.documents.push({
      recordId: d.recordId,
      title: String((record.payload as { title?: string }).title || d.title || d.recordId).slice(0, 300),
      passages: passages.get(d.recordId) ?? [],
    })
  }
  if (pins.length) {
    const now = await ctx.sourceReads.view({ userId: actor })
    for (const { recordId } of pins) {
      if (!now.ids.has(recordId) || now.entries.get(recordId)?.hash !== view.entries.get(recordId)?.hash)
        throw Error('Document changed during search')
    }
  }
  return { pins, evidence }
}
