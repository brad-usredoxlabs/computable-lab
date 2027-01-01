import { loadSurfaceRegistry } from '../shared/surfaces/registry'
import { surfaceRoute } from '../shared/surfaces/surfaceRoute'
import { resolveChatNavigation } from './chatNavigation'

export type PiNavigation = { destination: string; runId?: string; recordId?: string; view?: string; requestKey?: string }

// Pi can name a surface, never a path. The app owns route patterns, query
// parameters and view names. Leave required viewer handoffs to their owner.
export async function piDestination(
  action: PiNavigation,
  pathname: string,
  context: Record<string, unknown>,
  authorize: (kind: 'run' | 'study', id: string) => Promise<boolean>,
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
  if (!spec || !nav || spec.navigationReview) return
  if (!spec.params) {
    if (action.recordId || action.view || action.requestKey) return
    const decision = resolveChatNavigation('open ' + spec.id, registry, pathname, context)
    if (decision?.kind === 'route' || decision?.kind === 'editor') return decision.path
    return
  }
  const id = action.recordId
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
