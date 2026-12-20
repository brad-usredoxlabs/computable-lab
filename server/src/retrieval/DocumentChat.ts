import type { AppContext } from '../server.js'
import type { DocumentEvidence } from '../ai/DocumentEvidence.js'
import type { SearchResult } from './types.js'
import { retrievalAdmission } from './SourceRollout.js'
import { executeSourceTool } from './SourceTools.js'
import { token } from '../revisions/RecordRevisionService.js'

const scope = { transport: 'native', component: 'add-source', componentVersion: '1.0.0' } as const
const words = (s: string): string[] =>
  s
    .normalize('NFKC')
    .toLowerCase()
    .match(/[\p{L}\p{N}]+/gu) ?? []
const filler = new Set(
  'a an the do does have has we i you can could would please see show me my us our in about find what how why is was are there any it this that its from on of for to and tell say says read list library saved uploaded document documents file files pdf manual manuals'.split(
    ' ',
  ),
)

export async function documentChat(
  ctx: AppContext,
  actor: string,
  prompt: string,
  openId: string | null,
  previous?: string,
) {
  const pins: { recordId: string; revision: string }[] = []
  const evidence: DocumentEvidence = { status: 'unavailable', documents: [] }
  if (!ctx.sourceReads || !ctx.sourceRetrieval || !retrievalAdmission(ctx, scope).indexEnabled)
    return { pins, evidence }
  const view = await ctx.sourceReads.view({ userId: actor })
  const docs = [...view.entries.values()].filter((e) => e.kind === 'vendor-pdf' && view.ids.has(e.recordId))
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
  const focused = docs.find((d) => d.recordId === openId) ?? docs.find((d) => d.recordId === previous)
  const inventory = /\b(list|which|what|all)\b.*\b(documents|files|manuals|pdfs|library)\b/i.test(prompt)
  const matches = named.length ? named : focused && !inventory ? [focused] : []
  const remaining = terms.filter((w) => !matches.some((d) => words(d.title ?? '').includes(w)))
  const passages = new Map<string, DocumentEvidence['documents'][number]['passages']>()
  evidence.status = 'available'
  evidence.total = docs.length
  async function search(query: string, ids: string[]) {
    const result = (await executeSourceTool(
      ctx,
      'lab.search',
      { query, scope: ids.length ? { recordIds: ids } : { adapterIds: ['extracted-documents'] }, limit: 5 },
      scope,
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
    if (docs.length && remaining.length) await search(remaining.slice(0, 6).join(' '), ids)
    if (ids[0] && !passages.size) await search(ids[0], [ids[0]])
  } catch {
    evidence.status = 'partial'
  }
  // A title is evidence of availability even when passage extraction is incomplete.
  const candidates = matches.length
    ? matches
    : passages.size
      ? docs.filter((d) => passages.has(d.recordId))
      : docs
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
