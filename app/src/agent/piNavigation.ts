import { matchPath } from 'react-router-dom'
import type { SurfaceSpec } from '../shared/surfaces'
import { loadSurfaceRegistry } from '../shared/surfaces/registry'
import { surfaceRoute } from '../shared/surfaces/surfaceRoute'
import { registeredEntry } from './chatNavigation'

export type DestinationKind = 'run' | 'study' | 'document' | 'vendor-pdf' | 'claim' | 'material' | 'equipment' | 'artifact-pdf' | 'artifact-document' | 'record'
type DocumentLocation = { version: string; page: number; part?: string }
export type PiNavigation = Partial<DocumentLocation> & { destination: string; runId?: string; recordId?: string; view?: string; requestKey?: string }

// Reverse the same typed route when a scientist arrives by bookmark.
export function recordSelection(pathname: string, registry: SurfaceSpec[]) {
  for (const spec of registry) {
    const kind = spec.chatNavigation?.binding
    if (!kind || !spec.params) continue
    const match = matchPath(spec.path, pathname)
    const recordId = match?.params[Object.keys(spec.params)[0]!]
    if (recordId && recordId.startsWith(spec.chatNavigation?.recordPrefix ?? '')) return { kind, recordId }
  }
  return null
}

// Pi can name a surface, never a path. The app owns route patterns, query
// parameters and view names. Leave required viewer handoffs to their owner.
export async function piDestination(
  action: PiNavigation,
  pathname: string,
  context: Record<string, unknown>,
  authorize: (kind: DestinationKind, id: string, location?: DocumentLocation) => Promise<boolean>,
) {
  const registry = await loadSurfaceRegistry()
  if (action.destination === 'attach-family' || action.destination === 'attach-protocol') {
    const { runId, recordId } = action
    if (!runId || !/^[A-Za-z0-9_-]{1,160}$/.test(runId) || action.view || action.requestKey ||
        !recordId || !/^[A-Za-z0-9_-]{1,160}$/.test(recordId) ||
        (context.runId ?? pathname.match(/^\/runs\/([^/]+)/)?.[1]) !== runId) return
    const path = surfaceRoute({ surface: 'run-design', active: { objectType: 'run', objectId: runId } }, registry)
    if (path === '/runs/' + runId && await authorize('run', runId))
      return path + '?mode=plan&attachProtocol=' + recordId
    return
  }
  const spec = registry.find((s) => s.id === action.destination)
  const nav = spec?.chatNavigation
  if (!spec || !nav || spec.navigationReview || nav.requiresTask) return
  if (nav.selectionKind === 'document') {
    const { recordId, version, page, part, view } = action
    const safe = (id: unknown): id is string => typeof id === 'string' && /^[a-zA-Z0-9_-]{1,160}$/.test(id)
    if (!safe(recordId) || !safe(version) || !page || !Number.isSafeInteger(page) || page < 1 ||
        (part !== undefined && !safe(part)) || action.requestKey || action.runId ||
        (view !== undefined && !Object.hasOwn(nav.views ?? {}, view)) ||
        !/^\/[a-zA-Z0-9_-]+$/.test(spec.path)) return
    if (!(await authorize('document', recordId, { version, page, part }))) return
    const query = new URLSearchParams({ doc: recordId, version, page: String(page) })
    if (part) query.set('part', part)
    if (view && nav.viewParam) query.set(nav.viewParam, view)
    return spec.path + '?' + query.toString()
  }
  if (action.version !== undefined || action.page !== undefined || action.part !== undefined) return
  if (!spec.params) {
    if (action.recordId || action.view || action.requestKey) return
    const decision = registeredEntry(spec.id, registry, pathname, context)
    if (decision?.kind === 'route' || decision?.kind === 'editor') return decision.path
    return
  }
  const id = action.recordId
  if (nav.createKinds || nav.binding) {
    if (!id || !/^[a-zA-Z0-9_-]{1,160}$/.test(id) || action.view || action.requestKey) return
    if (nav.createKinds && (!nav.createKinds.includes(id) || spec.params.nodeType !== 'record')) return
    if (nav.binding && (!id.startsWith(nav.recordPrefix ?? '') ||
        !(await authorize(nav.binding, id)))) return
    return surfaceRoute({ surface: spec.id, active: {objectType: Object.values(spec.params)[0]!, objectId: id} }, registry) ?? undefined
  }
  const type = spec.params.runId === 'run' ? 'run' : spec.params.studyId === 'project' ? 'project' : null
  if (!id || !type || !/^[a-zA-Z0-9_-]{1,160}$/.test(id)) return
  if (action.requestKey && spec.id !== 'run-design') return
  const path = surfaceRoute({ surface: spec.id, active: { objectType: type, objectId: id } }, registry)
  if (!path || !/^\/[a-zA-Z0-9_-]+(?:\/[a-zA-Z0-9_-]+)*$/.test(path)) return
  const query = new URLSearchParams(nav.query)
  const protocolKey = nav.contextQuery?.protocolId
  if (
    path === pathname &&
    type === 'run' &&
    protocolKey &&
    typeof context.protocolId === 'string' &&
    /^[A-Za-z0-9_-]+$/.test(context.protocolId)
  )
    query.set(protocolKey, context.protocolId)
  if (action.view) {
    if (!nav.viewParam || !Object.hasOwn(nav.views ?? {}, action.view)) return
    query.set(nav.viewParam, action.view)
  }
  if (!(await authorize(type === 'project' ? 'study' : 'run', id))) return
  return path + (query.size ? '?' + query.toString() : '')
}
