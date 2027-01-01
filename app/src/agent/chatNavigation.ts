import { matchPath } from 'react-router-dom'
import type { SurfaceSpec } from '../shared/surfaces'
import { surfaceRoute } from '../shared/surfaces/surfaceRoute'

export type NavigationDecision =
  | { kind: 'route' | 'editor'; path: string }
  | { kind: 'review'; surface: string; id: string; path: string }
  | { kind: 'question'; message: string }

const normalize = (text: string) => text.trim().toLowerCase().replace(/[\s·-]+/g, ' ')
const prefix = /^(?:take (?:me|us)(?: back)? to|navigate to|go (?:back )?to|back to|open|show(?: me)?|return to|switch to) (?:the |a |an )?/
const safeId = /^[A-Za-z0-9][A-Za-z0-9_-]*$/

// A tab can retain its own conversation without inheriting the editor's
// callbacks. Supply only navigation scope declared by the current route.
export function routeNavigationScope(registry: SurfaceSpec[], pathname: string): Record<string, string> {
  const fields = new Set(registry.map(surface => surface.navigationReview?.scopeField))
  const scope: Record<string, string> = {}
  for (const surface of registry) {
    if (!surface.params) continue
    const match = matchPath(surface.path, pathname)
    if (!match) continue
    for (const field of Object.keys(surface.params)) {
      const id = match.params[field]
      if (fields.has(field) && id && safeId.test(id)) scope[field] = id
    }
  }
  return scope
}

function commandText(prompt: string) {
  return normalize(prompt).replace(/[.!?]+$/, '').trim().replace(/’/g, "'")
    .replace(/^(?:(?:can|could|would) you |let's )?(?:please )?/, '')
}

function fields(value: unknown): Record<string, unknown> {
  return value && typeof value === 'object' && !Array.isArray(value) ? value as Record<string, unknown> : {}
}

// Resolve whole commands only. A mention, an instruction after the name, or a
// record supplied in prose belongs to the normal chat and compiler path.
export function resolveChatNavigation(
  prompt: string, registry: SurfaceSpec[], pathname: string,
  context: Record<string, unknown>, scope?: string,
): NavigationDecision | undefined {
  return resolveDestination(prompt, registry, pathname, context, scope)
}

// IDs that have already been selected must never pass through alias matching.
export function registeredEntry(id: string, registry: SurfaceSpec[], pathname: string, context: Record<string, unknown>, view?: string) {
  const candidate = registry.find(s => s.id === id)
  const target = candidate?.chatNavigation?.canonical ?? id
  return resolveDestination('', registry, pathname, context, undefined, target, view)
}

function resolveDestination(prompt: string, registry: SurfaceSpec[], pathname: string,
  context: Record<string, unknown>, scope?: string, exact?: string, selectedView?: string): NavigationDecision | undefined {
  const command = commandText(prompt)
  const term = prefix.test(command) ? command.replace(prefix, '') : ''
  const suffix = term.match(/ for (?:this|(?:the )?current) (run|project)$/)
  const name = suffix ? term.slice(0, suffix.index) : term
  const workspace = fields(context.workspace)
  const settled = workspace.state === 'resolved'
  const unavailable = workspace.state === 'inaccessible' || workspace.state === 'unknown-relationship'

  // Compare independent sources. A thread can anchor a required destination
  // but cannot file a new object under a project or attach it to a run.
  function bindings(field: string, type: string, recordPrefix?: string, includeScope = true) {
    const ids = new Set<string>()
    for (const source of registry) {
      if (source.params?.[field] !== type) continue
      const value = matchPath({path: source.path, end: !!source.chatNavigation?.binding}, pathname)?.params[field]
      if (value) ids.add(value)
    }
    for (const owner of settled ? [context, workspace] : [context]) {
      const value = owner[field]
      if (typeof value !== 'string' || !value || field === 'nodeType') continue
      if (field === 'recordId' && (!recordPrefix || !value.startsWith(recordPrefix))) continue
      ids.add(value)
    }
    if (includeScope && !unavailable && workspace.state !== 'loading') {
      if (type === 'project' && scope?.startsWith('STU-')) ids.add(scope)
      if (type === 'run' && scope?.startsWith('RUN-')) ids.add(scope)
    }
    return ids
  }

  const candidates = registry.flatMap(candidate => {
    let spec = candidate
    const nav = spec.chatNavigation
    if (!nav) return []
    if (exact) return candidate.id === exact && (!selectedView || Object.hasOwn(nav.views ?? {}, selectedView))
      ? [{spec,editor:!!selectedView,local:false,view:selectedView}] : []
    const view = Object.entries(nav.views ?? {}).find(([id, names]) =>
      [id, ...names].some(alias => normalize(alias) === name))?.[0]
    const local = !!name && !!matchPath({path:candidate.path, end:false}, pathname) &&
      nav.localEditorNames?.some(n => normalize(n) === name)
    const editor = !!view || local || (!!name && nav.editorNames?.some(n => normalize(n) === name))
    const named = name && [spec.id,spec.label,spec.path,...spec.aliases ?? [],...nav.names ?? []]
      .some(n => normalize(n) === name)
    if (!editor && !named && !nav.commands?.some(n => normalize(n) === command)) return []
    const scoped = spec.scopedSurface
    if (scoped) {
      const destination = registry.find(s => s.id === scoped.surface)
      const type = destination?.params?.[scoped.scopeField]
      if (!destination?.chatNavigation || !type) return []
      if (bindings(scoped.scopeField, type).size) spec = destination
    }
    const query = spec.chatNavigation?.contextQuery
    if (suffix && !Object.values(spec.params ?? {}).includes(suffix[1]!) &&
        !query?.[suffix[1] === 'run' ? 'runId' : 'studyId']) return []
    return [{spec,editor,local,view}]
  })
  const local = candidates.filter(item => item.local)
  const matches = local.length ? local : candidates
  if (!matches.length) return
  if (matches.length > 1) {
    return {kind:'question',message:'Which workspace did you mean? ' + matches.map(m=>m.spec.label).join(' / ')}
  }
  const {spec,editor,view} = matches[0]!
  const nav = spec.chatNavigation!
  if (workspace.state === 'loading' && (spec.params || nav.contextQuery)) {
    return {kind:'question', message:'The workspace is still loading. Try again when it opens.'}
  }
  if (unavailable && (spec.params || suffix)) {
    return {kind:'question', message:'I couldn’t verify the active workspace. Select an accessible target first.'}
  }
  const params = Object.entries(spec.params ?? {})
  let path = nav.entryPath ?? spec.path
  if (params.length) {
    if (params.length !== 1 || nav.entryPath) return
    const [field,type] = params[0]!
    const ids = bindings(field, type, nav.recordPrefix)
    const id = [...ids][0]
    if (ids.size !== 1 || !id || !safeId.test(id)) {
      return {kind:'question',message:`Which ${type} should I use for ${spec.label}?`}
    }
    const route = surfaceRoute({surface:spec.id,active:{objectType:type,objectId:id}},registry)
    if (!route) return
    if (spec.navigationReview) return {kind:'review',surface:spec.id,id,path:route}
    path = route
  }
  if (spec.navigationReview || !/^\/[A-Za-z0-9_-]+(?:\/[A-Za-z0-9_-]+)*$/.test(path)) return
  const query = new URLSearchParams(nav.query)
  if (view && nav.viewParam) query.set(nav.viewParam, view)
  const protocol = fields(context.attachedProtocol)
  for (const [field, key] of Object.entries(nav.contextQuery ?? {})) {
    if (unavailable) continue
    if (field === 'studyId' || field === 'runId') {
      const type = field === 'studyId' ? 'project' : 'run'
      const ids = bindings(field, type, undefined, false)
      const id = [...ids][0]
      if (ids.size > 1 || (id && !safeId.test(id)) || (!id && suffix?.[1] === type)) {
        return {kind:'question', message:`Which ${type} should I use for ${spec.label}?`}
      }
      if (id) query.set(key, id)
    } else if (field === 'protocolId') {
      // The run editor reloads the pinned revision through getRunProtocolView.
      // Other destinations must explicitly support a pin before we carry it.
      if ((protocol.readOnly || protocol.revisionRef) && nav.scopeField !== 'runId') {
        return {kind:'question', message:'This run view cannot keep the pinned protocol revision. Open the run without it?'}
      }
      if (typeof protocol.recordId === 'string' &&
          safeId.test(protocol.recordId) && bindings('runId', 'run', undefined, false).size === 1) {
        query.set(key, protocol.recordId)
      }
    } else if (settled && (field === 'paperId' || field === 'pinnedRevision') &&
        typeof workspace.paperId === 'string' && safeId.test(workspace.paperId)) {
      const value = workspace[field]
      if (typeof value === 'string' && value) query.set(key, value)
    }
  }
  if (query.size) path += '?' + query.toString()
  return {kind:editor?'editor':'route',path}
}

// Match the longest complete registry command before a connector. Splitting
// the original text keeps casing, punctuation and line breaks in the work.
export function resolveChatRequest(...args: Parameters<typeof resolveChatNavigation>) {
  const [prompt, ...context] = args
  const [registry, pathname, editorContext] = context
  const whole = resolveChatNavigation(...args)
  if (whole) return {decision: whole, instruction: ''}
  // An implicit request is work in its own right. Preserve every word,
  // including any subsequent clauses, and only match declared leading verbs.
  const text = commandText(prompt)
  const stay = /\b(?:do not|don't|without|never) (?:open|navigat|switch|go|leav|chang|mov)|\b(?:stay here|stay on|stay in|instead of)\b/.test(text)
  const otherScope = /\b(?:STU|RUN)-[a-z0-9_-]+|\b(?:another|different|other) (?:run|project)\b/i.test(prompt)
  if (!stay && !otherScope) {
    const targets = registry.flatMap(spec => {
      const nav = spec.chatNavigation
      const starts = (phrases?: string[]) => phrases?.some(phrase => {
        const key = commandText(phrase)
        return text === key || text.startsWith(key + ' ') || text.startsWith(key + ',')
      })
      if (starts(nav?.editorWorkPrefixes) && nav?.editorNames?.[0]) return [nav.editorNames[0]]
      if (nav?.scopeField && !editorContext[nav.scopeField] && !fields(editorContext.workspace)[nav.scopeField] &&
          !matchPath({path:spec.path,end:false}, pathname)) return []
      return starts(nav?.workPrefixes) ? [spec.id] : []
    })
    if (targets.length > 1) {
      return {decision:{kind:'question' as const, message:'Which workspace did you mean? ' + targets.join(' / ')}, instruction:prompt}
    }
    if (targets[0]) {
      const decision = resolveChatNavigation('open ' + targets[0], ...context)
      if (decision) return {decision, instruction:prompt, implicit:true}
    }
  }
  const separators = prompt.slice(0, 200).matchAll(/(?:(?:[;,:]|\.(?=\s))\s*(?:(?:and\s+)?then\s+|and\s+)?|\s+(?:and(?:\s+then)?|then)\s+|\n+)/gi)
  for (const match of Array.from(separators).reverse()) {
    const before = prompt.slice(0, match.index).trim()
    if (!before || before.length > 160) continue
    const instruction = prompt.slice(match.index! + match[0].length).trim()
    if (!instruction || !/\p{L}/u.test(instruction)) continue
    const decision = resolveChatNavigation(before, ...context)
    if (decision) return {decision, instruction}
  }
}
