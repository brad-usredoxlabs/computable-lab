import { matchPath } from 'react-router-dom'
import { describe, expect, it } from 'vitest'
import { parse } from 'yaml'
import registryYaml from '../../../schema/registry/surfaces/surfaces.yaml?raw'
import appSource from '../App.tsx?raw'
import type { SurfaceSpec } from '../shared/surfaces'
import { resolveChatRequest, type NavigationDecision } from './chatNavigation'

// Expectations are independent of the resolver and registry. Adding a surface
// requires choosing an anchor, expected entry URL and review policy here.
const registry: SurfaceSpec[] = parse(registryYaml).surfaces
const destinations: Record<string, {path:string; review?:string; command?:string}> = {
  'gc-analysis': {path:'/runs/RUN-1/analysis', review:'RUN-1'},
  'gc-review': {path:'/runs/RUN-1/gc', review:'RUN-1'},
  'labware-create': {path:'/lab/labware/new'},
  'formulation-create': {path:'/lab/formulations/new'},
  find: {path:'/find'},
  'run-plan': {path:'/runs/RUN-1?mode=protocol-planning'},
  'run-design': {path:'/runs/RUN-1?mode=plan'},
  'run-execute': {path:'/runs/RUN-1?mode=execute'},
  results: {path:'/runs/RUN-1?section=acquisition'},
  analysis: {path:'/analysis'},
  knowledge: {path:'/literature'},
  project: {path:'/project/STU-1'},
  'material-acquisition': {path:'/ingestion/materials'},
  ingestion: {path:'/ingestion?studyId=STU-1', command:'Open source intake'},
  'protocol-review': {path:'/ingestion/vendor-pdf/VPDF-1?runId=RUN-1'},
  'oligo-comparison': {path:'/sequences/oligo-comparison/AR-1', review:'AR-1'},
  'oligo-intake': {path:'/sequences/oligo-comparison/AR-1/intake'},
  'dashboard': {path:'/workspace'},
  'projects': {path:'/projects'},
  'runs': {path:'/runs'},
  'claims': {path:'/claims'},
  'lab': {path:'/lab'},
  'governance': {path:'/governance'},
  'my-access': {path:'/my-access'},
  'pi-analysis': {path:'/pi-analysis'},
  'claim-detail': {path:'/claims/CLM-1'},
  'material-detail': {path:'/lab/materials/MAT-1'},
  'equipment-detail': {path:'/lab/equipment/MAT-1'},
  'record-detail': {path:'/record/REC-1'},
  'pdf-artifact': {path:'/artifact/pdf/ART-1'},
  'document-artifact': {path:'/artifact/document/ART-1'},
  library: {path:'/library'},
  gather: {path:'/gather?project=STU-1'},
  'document-viewer': {path:'/library'},
  'paper-intake': {path:'/literature/paper-intake?studyId=STU-1&runId=RUN-1'},
  'sequence-library': {path:'/sequences/library?project=STU-1'},
  'sequence-alignment': {path:'/ingestion/dna/STU-1', review:'STU-1'},
  sequences: {path:'/sequences'},
  'equipment-create': {path:'/record/new/equipment'},
  'record-create': {path:'/record/new/material'},
  'protocol-handoff': {path:'/runs/RUN-1/protocol/handoff'},
  'sequence-regions': {path:'/sequences/regions/AR-1', review:'AR-1'},
  'primer-design': {path:'/sequences/design/RS-1', review:'RS-1'},
  'sequence-specificity': {path:'/sequences/specificity/D-1', review:'D-1'},
}
const ids = Object.keys(destinations)
const appRoutes = Array.from(appSource.matchAll(/<Route\s+path="(\/[^"]*)"/g), m => m[1]!)
const context = {
  workspace:{state:'resolved', studyId:'STU-1', runId:'RUN-1', recordId:'VPDF-1'},
  claimId:'CLM-1',entityId:'MAT-1',objectId:'REC-1',artifactId:'ART-1',alignmentRunId:'AR-1', regionSetId:'RS-1', designId:'D-1',
}
const instruction = 'Summarize this view.\nKeep IDs and titles.'

it('covers the entire registry and reaches concrete app routes', () => {
  expect(registry.filter(s => s.chatNavigation).map(s => s.id).sort()).toEqual([...ids].sort())
  for (const {path} of Object.values(destinations)) {
    expect(appRoutes.some(pattern => matchPath(pattern, path.split('?')[0]!)), path).toBe(true)
  }
})

function expected(origin: string, destination: string): NavigationDecision | 'question' {
  if (destination === 'record-create') {
    // A generic creator needs an existing route-bound node type.
    return origin.startsWith('/record/new/') ? {kind:'route', path:origin} : 'question'
  }
  const {path, review} = destinations[destination]!
  return review ? {kind:'review', surface:destination, path, id:review} : {kind:'route', path}
}

describe.each(ids)('from %s', source => {
  const origin = destinations[source]!.path.split('?')[0]!
  it.each(ids)('to %s with and without a follow-up', destination => {
    const command = destinations[destination]!.command ?? 'Open ' + destination
    const target = expected(origin, destination)
    const bindings = destination === 'ingestion' ? {studyId:'STU-1'} : context
    for (const work of ['', instruction]) {
      const request = resolveChatRequest(work ? command + ', then ' + work : command, registry, origin, bindings)
      expect(request?.instruction).toBe(work)
      if (target === 'question') expect(request?.decision.kind).toBe('question')
      else expect(request?.decision).toEqual(target)
    }
  })
})

for (const spec of registry) {
  if (!spec.chatNavigation) continue
  const nav = spec.chatNavigation
  const id: string = spec.id
  const origin = id === 'record-create' ? '/record/new/material' : '/find'
  const bindings = id === 'ingestion' ? {studyId:'STU-1'} : context
  const target = expected(origin, id)
  const names = [spec.label, ...spec.aliases ?? [], ...nav.names ?? []]
  const commands = new Set([...names.map(name => 'Open ' + name), ...nav.commands ?? []])
  for (const command of commands) {
    it(id + ' resolves ' + command, () => {
      const request = resolveChatRequest(command, registry, origin, bindings)
      if (command.toLowerCase() === 'open ingestion') expect(request?.decision.kind).toBe('question')
      else expect(request?.decision).toEqual(target)
      expect(request?.instruction).toBe('')
    })
  }
  for (const phrase of [...nav.workPrefixes ?? [], ...nav.editorWorkPrefixes ?? []]) {
    it(id + ' preserves the original task for ' + phrase, () => {
      const prompt = 'Could you ' + phrase + ' Example-1?'
      const decision = nav.editorWorkPrefixes?.includes(phrase) ? {kind:'editor',path:destinations[id]!.path} : target
      expect(resolveChatRequest(prompt, registry, origin, bindings)).toEqual({decision, instruction:prompt, implicit:true})
    })
  }
  if (spec.params) {
    it(id + ' refuses to guess missing or inaccessible context', () => {
      for (const state of ['unscoped', 'loading', 'inaccessible', 'unknown-relationship']) {
        const workspace = state === 'unscoped' ? {state} : {...context.workspace, state}
        const request = resolveChatRequest('Open ' + id, registry, '/find', {workspace})
        expect(request?.decision.kind, state).toBe('question')
      }
    })
  }
}
