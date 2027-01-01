import type { AppContext } from '../server.js'
import type { ReadView } from '../security/SourceReadService.js'

// The library page and chat must count the same visible, current record versions.
export function documentInventory(ctx: AppContext, view: ReadView) {
  const index = ctx.sourceRetrieval?.index
  const pointers = new Map(index?.current().map((p) => [p.record_id, p]))
  return [...view.entries.values()]
    .filter((e) => e.kind === 'vendor-pdf' && view.ids.has(e.recordId))
    .map((e) => {
      const pointer = pointers.get(e.recordId)
      const entry =
        pointer && pointer.header_hash === e.hash ? index?.manifest(pointer.manifest_key) : undefined
      return {
        recordId: e.recordId,
        title: e.title || e.recordId,
        updated: e.updatedAt ?? e.createdAt ?? '',
        state: !index ? 'unavailable' : (entry?.state ?? 'indexing'),
        issue: entry?.diagnostic?.code,
      }
    })
    .sort((a, b) => b.updated.localeCompare(a.updated))
}
