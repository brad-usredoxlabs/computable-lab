// CI checks the checkout. Pass an API base instead to inspect a running deployment.
import { readFileSync } from 'node:fs'
import { isDeepStrictEqual } from 'node:util'
import { parse } from 'yaml'
import { matchRoutes } from 'react-router-dom'
import { navigationTargets } from '../../pi-lab/client.js'

const read = path => readFileSync(new URL(path, import.meta.url), 'utf8')
const api = process.argv[2] || 'http://127.0.0.1:3223/api'
const { surfaces } = api === '--check'
  ? parse(read('../../schema/registry/surfaces/surfaces.yaml'))
  : await (await fetch(api.replace(/\/$/, '') + '/surfaces')).json()
const baseline = JSON.parse(read('./surfaces-baseline.json'))
const targets = navigationTargets(surfaces)
const paths = [...read('../src/App.tsx').matchAll(/<Route\b[^>]*?\bpath\s*=\s*["'](\/[^"']*)["']/g)].map(m => ({path:m[1]}))
const remaining = new Set(paths.map(p => p.path))
const failures = []
for (const old of baseline) {
  const current = surfaces.find(s => s.id === old.id)
  if (!current || ['path','taskAdapter','navigationReview'].some(k => !isDeepStrictEqual(old[k],current[k])))
    failures.push('Changed durable link or review contract ' + old.id)
}
const ids = new Map()
for (const target of targets) {
  for (const id of [target.id, ...target.aliases ?? []]) {
    if (ids.has(id)) failures.push('Ambiguous destination ' + id)
    ids.set(id,target)
  }
}
const groups = { direct: [], prerequisites: [], compatibility: [], nativeReview: [] }
for (const s of surfaces) {
  for (const path of new Set([s.path,s.chatNavigation?.entryPath].filter(Boolean))) {
    const route = matchRoutes(paths, path.replace(/:\w+\??/g,'sample'))?.at(-1)?.route.path
    if (route) remaining.delete(route)
    else failures.push('No browser route for ' + s.id + ' at ' + path)
  }
  const target = ids.get(s.id)
  if (!target && s.navigationReview && !s.chatNavigation) groups.nativeReview.push(s.id)
  else if (!target) failures.push('Unreachable destination ' + s.id)
  else if (s.navigationReview && !target.prerequisite) failures.push('Missing review for ' + s.id)
  else if (target.id !== s.id) groups.compatibility.push(s.id + ' → ' + target.id)
}
for (const target of targets) groups[target.prerequisite ? 'prerequisites' : 'direct'].push(target.id)

// These routes are children or retained entry points. This list classifies
// browser ownership for review only. It never grants access or builds URLs.
const owners = {
  redirect: ['/', '/browser','/protocols','/protocol-builder','/project/:studyId/run/:runId'],
  utility: ['/cll','/cll/author','/agent/inspect/:conversationId/:taskId/:actionId','/splash','/chat','/registry','/settings'],
  lab: ['/lab/:category','/lab/materials/new','/labware-editor'],
  gather: ['/ingestion/vendor-pdf','/ingestion/literature','/intake','/intake/:treeId','/extraction','/extraction/review/:recordId'],
  project: ['/create/study','/project/:studyId/event-graph/:eventGraphId'],
  run: ['/event-editor','/event-editor/fixit','/event-editor/:eventGraphId','/runs/:runId/event-editor','/runs/:runId/bindings','/deck/:eventGraphId/:runId?','/runs/:runId/editor/:mode'],
  'gc-review': ['/gc-run/:runId'],
  sequences: ['/ingestion/dna','/lab/sequences'],
}
for (const [owner, routes] of Object.entries(owners)) {
  if (!['utility','redirect'].includes(owner) && !ids.has(owner)) failures.push('Unknown owner ' + owner)
  for (const route of routes) if (!remaining.delete(route)) failures.push('Stale or duplicate classification ' + route)
}
for (const route of remaining) failures.push('Unclassified browser route ' + route)
console.log(paths.length,'route patterns,', surfaces.length,'registered surfaces,', surfaces.filter(s=>s.taskAdapter).length,'adapter links')
for (const [key, values] of Object.entries(groups)) console.log(key, values.length, values.join(', '))
for (const problem of failures) console.error(problem)
if (failures.length) process.exitCode = 1
