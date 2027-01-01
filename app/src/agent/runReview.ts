import type { AgentTaskView } from '../types/agentTask'
import type { SurfaceSpec } from '../shared/surfaces'
import { surfaceRoute } from '../shared/surfaces/surfaceRoute'

// A conversation owns the transcript. A publisher supplies editing capabilities
// for its scoped object, independent of any one proposal's lifetime.
export function eventEditorTarget(registry: SurfaceSpec[], scope: string | undefined, route: {pathname: string} | {origin: string}) {
  if (!scope || !/^[a-z0-9_-]+$/i.test(scope)) return
  const matches = registry.flatMap(spec => {
    const field = spec.chatNavigation?.scopeField
    const objectType = field && spec.params?.[field]
    if (!field || !objectType || !spec.chatNavigation?.eventReviewView || !spec.selectableKinds.includes('event')) return []
    const path = surfaceRoute({surface: spec.id, active: {objectId: scope, objectType}}, registry)
    if (!path) return []
    const active = {objectId: scope, objectType}
    const matchesRoute = 'pathname' in route
      ? path === route.pathname
      : registry.some(source => source.navigationReview?.scopeField === field &&
          source.navigationReview.returnSurface &&
          surfaceRoute({surface: source.navigationReview.returnSurface, active}, registry) === path &&
          surfaceRoute({surface: source.id, active}, registry) === route.origin)
    return matchesRoute ? [{path, field, navigation: spec.chatNavigation}] : []
  })
  return matches.length === 1 ? matches[0] : undefined
}

// Redirect only a pending event proposal from a declared review surface
// whose return destination is the editor for this very same object.
export function pendingRunReview(view: AgentTaskView, registry: SurfaceSpec[]) {
  const {state, projection} = view
  const {binding} = state
  const scope = binding?.scope
  if (!scope || binding?.endpoint !== 'browser' ||
      !state.activeTaskId || projection?.taskId !== state.activeTaskId) return
  const task = state.tasks.find(t => t.taskId === state.activeTaskId)
  const delivery = projection.delivery
  const result = delivery?.payload.result
  if (task?.status !== 'active' || task.currentActionId || delivery?.mode !== 'preview' ||
      !result?.events?.length || result.assurance?.decision === 'CONFIRM' ||
      delivery.payload.nativeSelection || result.recordCreations?.length ||
      !delivery.payload.originRecordRevisions?.some(r => r.record_id === scope)) return
  return eventEditorTarget(registry, scope, {origin: projection.originRoute.split('?')[0]!})
}
