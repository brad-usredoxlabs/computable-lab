import { matchPath } from 'react-router-dom'
import type { SurfaceSpec } from '../shared/surfaces'
import { surfaceRoute } from '../shared/surfaces/surfaceRoute'

export type NavigationDecision =
  | { kind: 'route' | 'editor'; path: string }
  | { kind: 'review'; surface: string; id: string }
  | { kind: 'question'; message: string }

const normalize = (text: string) => text.trim().toLowerCase().replace(/[\s·-]+/g, ' ')
const prefix = /^(?:take me to|navigate to|go to|open|show(?: me)?|return to|switch to) (?:the |a |an )?/
const safeId = /^[A-Za-z0-9][A-Za-z0-9_-]*$/

// Resolve whole commands only. A mention, an instruction after the name, or a
// record supplied in prose belongs to the normal chat and compiler path.
export function resolveChatNavigation(
  prompt: string, registry: SurfaceSpec[], pathname: string,
  context: Record<string, unknown>, scope?: string,
): NavigationDecision | undefined {
  const command = normalize(prompt).replace(/[.!?]+$/, '').trim()
    .replace(/^(?:(?:can|could|would) you |let['’]s )?(?:please )?/, '')
  const term = prefix.test(command) ? command.replace(prefix, '') : ''
  const suffix = term.match(/ for (?:this|(?:the )?current) (run|project)$/)
  const name = suffix ? term.slice(0, suffix.index) : term
  function bindings(field: string, type: string) {
    const ids = new Set<string>()
    // Only accept typed bindings. Never construct URLs from free-form IDs.
    for (const source of registry) {
      if (source.params?.[field] !== type) continue
      const value = matchPath(source.path, pathname)?.params[field]
      if (value) ids.add(value)
    }
    const local = context[field]
    if (typeof local === 'string' && field !== 'recordId' && field !== 'nodeType') ids.add(local)
    if (type === 'project' && scope?.startsWith('STU-')) ids.add(scope)
    if (type === 'run' && scope?.startsWith('RUN-')) ids.add(scope)
    return ids
  }

  const matches = registry.flatMap(candidate => {
    let spec = candidate
    const nav = spec.chatNavigation
    if (!nav) return []
    const editor = !!name && nav.editorNames?.some(n => normalize(n) === name)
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
    if (suffix && !Object.values(spec.params ?? {}).includes(suffix[1]!)) return []
    return [{spec,editor}]
  })
  if (!matches.length) return
  if (matches.length > 1) {
    return {kind:'question',message:'Which workspace did you mean? ' + matches.map(m=>m.spec.label).join(' / ')}
  }
  const {spec,editor} = matches[0]!
  const nav = spec.chatNavigation!
  const params = Object.entries(spec.params ?? {})
  let path = nav.entryPath ?? spec.path
  if (params.length) {
    if (params.length !== 1 || nav.entryPath) return
    const [field,type] = params[0]!
    const ids = bindings(field, type)
    const id = [...ids][0]
    if (ids.size !== 1 || !id || !safeId.test(id)) {
      return {kind:'question',message:`Which ${type} should I use for ${spec.label}?`}
    }
    if (spec.navigationReview) return {kind:'review',surface:spec.id,id}
    const route = surfaceRoute({surface:spec.id,active:{objectType:type,objectId:id}},registry)
    if (!route) return
    path = route
  }
  if (spec.navigationReview || !/^\/[A-Za-z0-9_-]+(?:\/[A-Za-z0-9_-]+)*$/.test(path)) return
  if (nav.query) path += '?' + nav.query
  return {kind:editor?'editor':'route',path}
}
