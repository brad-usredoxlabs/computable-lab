import { expect, it } from 'vitest'
import { parse } from 'yaml'
import yaml from '../../../schema/registry/surfaces/surfaces.yaml?raw'
import type { SurfaceSpec } from '../shared/surfaces'
import { resolveChatNavigation, resolveChatRequest, routeNavigationScope } from './chatNavigation'

const registry: SurfaceSpec[] = parse(yaml).surfaces
const resolve = (prompt: string, context = {}, path = '/', scope?: string) =>
  resolveChatNavigation(prompt, registry, path, context, scope)

it.each([
  ['Take me to the sequence library', '/sequences/library'],
  ["Let's create a material", '/ingestion/materials'],
  ['Open equipment registration', '/record/new/equipment'],
  ['Let’s find a paper', '/literature/paper-intake?runId=RUN-1'],
  ['Show results', '/runs/RUN-1?section=acquisition'],
  ['Open run plan', '/runs/RUN-1?mode=protocol-planning'],
  ['Switch to design mode', '/runs/RUN-1?mode=plan'],
  ['Open execution view', '/runs/RUN-1?mode=execute'],
])('routes %s', (command, path) => {
  expect(resolve(command, {runId:'RUN-1'})).toEqual({kind:'route',path})
})

it('uses a bound project for the plate layout', () => {
  expect(resolve('Can you open the plate layout?', {}, '/ingestion','STU-1'))
    .toEqual({kind:'editor',path:'/project/STU-1'})
})

it('honors review and typed context across the shipped registry', () => {
  for (const spec of registry) {
    if (spec.id === 'ingestion') continue // also an alias of two other surfaces
    const path = spec.params?.nodeType === 'record' ? '/record/new/material' : '/ingestion/vendor-pdf/VPDF-1'
    const context = {studyId:'STU-1', runId:'RUN-1', alignmentRunId:'AR-1',regionSetId:'RS-1',designId:'D-1'}
    expect(resolve('open '+spec.id, context, path)?.kind, spec.id)
      .toBe(spec.navigationReview ? 'review' : 'route')
  }
  expect(resolve('Show protocol workbench for the current run', {}, '/runs/RUN-1'))
    .toEqual({kind:'review',surface:'protocol-workbench',id:'RUN-1',path:'/runs/RUN-1/protocol'})
})

it('asks locally for missing, conflicting, unsafe or ambiguous targets', () => {
  for (const decision of [resolve('Open ingestion'), resolve('Show results'),
    resolve('Open project',{studyId:'../bad'}), resolve('Show results',{runId:'RUN-2'},'/runs/RUN-1')]) {
    expect(decision?.kind).toBe('question')
  }
})

it('leaves mentions, compound prompts and unsupported targets for normal chat', () => {
  for (const text of ['How do I open results?', 'Open the plate layout and do a review',
    'Open https://example.org', 'Open the sequence library and compare files']) {
    expect(resolve(text)).toBeUndefined()
  }
})

it('uses the registered reviewed destination for scoped intake', () => {
  expect(resolve('Open source intake')).toEqual({kind:'route', path:'/ingestion'})
  expect(resolve('Open source intake', {}, '/runs/RUN-1'))
    .toEqual({kind:'review',surface:'protocol-workbench',id:'RUN-1',path:'/runs/RUN-1/protocol'})
})

const workspace = {state:'resolved', studyId:'STU-A', runId:'RUN-B'}

it('follows the active project and run only where declared', () => {
  expect(resolve('open sequence library for this project', {workspace}))
    .toEqual({kind:'route', path:'/sequences/library?project=STU-A'})
  expect(resolve('open plate layout', {workspace}))
    .toEqual({kind:'editor', path:'/project/STU-A'})
  expect(resolve('open protocol workbench', {workspace}))
    .toEqual({kind:'review', surface:'protocol-workbench', id:'RUN-B', path:'/runs/RUN-B/protocol'})
  expect(resolve('open equipment registration', {workspace}))
    .toEqual({kind:'route', path:'/record/new/equipment'})
  expect(resolve('open sequence library', {}, '/ingestion', 'STU-previous'))
    .toEqual({kind:'route', path:'/sequences/library'})
})

it('uses nested routes and keeps the attached protocol on a run mode change', () => {
  expect(resolve('show results', {attachedProtocol:{recordId:'PRO-1'}}, '/runs/RUN-B/editor/deck'))
    .toEqual({kind:'route', path:'/runs/RUN-B?section=acquisition&protocol=PRO-1'})
  expect(resolve('show results', {workspace, attachedProtocol:{recordId:'PRO-1',readOnly:true}})?.kind)
    .toBe('question')
  expect(resolve('open sequence library', {}, '/project/STU-A/event-graph/EG-1'))
    .toEqual({kind:'route', path:'/sequences/library?project=STU-A'})
})

it('keeps paper revisions paired with their paper and limits document navigation to vendor PDFs', () => {
  expect(resolve('open paper intake', {workspace:{...workspace,paperId:'PAP-2',pinnedRevision:'v:3'}}))
    .toEqual({kind:'route', path:'/literature/paper-intake?studyId=STU-A&runId=RUN-B&paper=PAP-2&paperVersion=v%3A3'})
  expect(resolve('open document review', {workspace:{...workspace,recordId:'VPDF-ab'}}))
    .toEqual({kind:'route', path:'/ingestion/vendor-pdf/VPDF-ab?runId=RUN-B'})
  expect(resolve('open document review', {recordId:'STU-A'})?.kind).toBe('question')
})

it('does not mix stale or conflicting bindings', () => {
  for (const state of ['loading','unknown-relationship','inaccessible']) {
    expect(resolve('show results',{workspace:{...workspace,state}},'/', 'RUN-B')?.kind).toBe('question')
  }
  expect(resolve('open sequence library',{workspace},'/project/STU-other')?.kind).toBe('question')
  expect(resolve('show results',{workspace},'/runs/RUN-other')?.kind).toBe('question')
  expect(resolve('open sequence library for this project')?.kind).toBe('question')
})

it.each([' and ', ', then ', ' and then ', '; ', '. ', '\n'])('splits an explicit command at %j', separator => {
  const instruction = 'Compare Report-A and Report-B.\nKeep the IDs.'
  expect(resolveChatRequest('Open the sequence library'+separator+instruction, registry, '/', {}))
    .toEqual({decision:{kind:'route',path:'/sequences/library'}, instruction})
})

it('keeps review and ambiguity gates and ignores navigation mentions', () => {
  expect(resolveChatRequest('Open the protocol workbench and summarize it', registry, '/runs/RUN-B', {})?.decision.kind).toBe('review')
  expect(resolveChatRequest('Show results and summarize them', registry, '/', {})?.decision.kind).toBe('question')
  expect(resolveChatRequest('How do I open results and export?', registry, '/', {})).toBeUndefined()
})

it.each([
  ['Please summarize this run’s results.', '/runs/RUN-B?section=acquisition'],
  ["Can you summarize this run's protocol?", '/runs/RUN-B/protocol'],
  ['Find papers about microscopy', '/literature/paper-intake?studyId=STU-A&runId=RUN-B'],
  ['Register an instrument named Scope-1', '/record/new/equipment'],
  ['Create a material named Example', '/ingestion/materials'],
  ['Summarize my sequence library', '/sequences/library?project=STU-A'],
  ['Review the plate layout', '/project/STU-A'],
])('routes work without a navigation command and keeps the complete request: %s', (prompt,path) => {
  expect(resolveChatRequest(prompt, registry, '/', {workspace})).toMatchObject({
    implicit:true, instruction:prompt, decision:{path},
  })
})

it('preserves the workspace and review checks for inferred work', () => {
  expect(resolveChatRequest('Review the plate layout', registry, '/', {workspace})?.decision.kind).toBe('editor')
  expect(resolveChatRequest('Review this run’s protocol', registry, '/', {workspace})?.decision.kind).toBe('review')
  expect(resolveChatRequest("Summarize this run's results", registry, '/', {})?.decision.kind).toBe('question')
  for (const prompt of ['How do I review the plate layout?', 'Do not review the plate layout',
    'Find papers about microscopy but stay here', 'I might register an instrument named X',
    'Review the plate layout for STU-other', 'Review the plate layout without leaving this pane']) {
    expect(resolveChatRequest(prompt, registry, '/', {workspace})).toBeUndefined()
  }
})

it('uses registered navigation parameters from the current route only', () => {
  expect(routeNavigationScope(registry, '/runs/RUN-2026-12-24-run-qlk1')).toEqual({runId:'RUN-2026-12-24-run-qlk1'})
  expect(routeNavigationScope(registry, '/runs/RUN-two/protocol')).toEqual({runId:'RUN-two'})
  expect(routeNavigationScope(registry, '/splash')).toEqual({})
  expect(routeNavigationScope(registry, '/runs/RUN-two/unknown')).toEqual({})
  expect(routeNavigationScope(registry, '/runs/invalid%2Fid')).toEqual({})
})

it('keeps plate shortcuts on the current run without borrowing an unrelated open run', () => {
  const prompt = 'Take me to the plate layout view'
  const target = { kind: 'editor', path: '/runs/RUN-B?mode=plan' }
  expect(resolve(prompt, {}, '/runs/RUN-B')).toEqual(target)
  expect(resolveChatRequest('Review the plate layout', registry, '/runs/RUN-B', {workspace})?.decision).toEqual(target)
  expect(resolve(prompt, {workspace}, '/project/STU-A')).toEqual({kind:'editor',path:'/project/STU-A'})
  expect(resolve('Open project deck', {workspace}, '/runs/RUN-B')).toEqual({kind:'editor',path:'/project/STU-A'})
  expect(resolve(prompt, {runId:'RUN-other'}, '/runs/RUN-B')?.kind).toBe('question')
})

it.each([
  ['Take us back to the plate view.', 'plate'],
  ['Go back to the robot deck', 'deck'],
  ['Show me everything on the bench', 'bench'],
  ['Open the event timeline', 'timeline'],
])('returns from a protocol workbench for %s', (prompt,view) => {
  const context = {workspace, attachedProtocol:{recordId:'PRT-1',readOnly:true,revisionRef:{id:'REV-1'}}}
  expect(resolveChatRequest(prompt,registry,'/runs/RUN-B/protocol',context)).toEqual({
    decision:{kind:'editor',path:'/runs/RUN-B?mode=plan&runView='+view+'&protocol=PRT-1'}, instruction:''
  })
  expect(resolve(prompt, {}, '/')).toMatchObject({kind:'question'})
  expect(resolve(prompt, {runId:'RUN-Z'}, '/runs/RUN-B/protocol')).toMatchObject({kind:'question'})
})

it('continues the original work only with a run and no instruction to stay', () => {
  const prompt = "Let's work on the next step."
  expect(resolveChatRequest(prompt, registry, '/runs/RUN-B/protocol',{})).toMatchObject({
    decision:{path:'/runs/RUN-B?mode=plan'},instruction:prompt,implicit:true,
  })
  expect(resolveChatRequest(prompt,registry,'/',{})).toBeUndefined()
  expect(resolveChatRequest("Let's work on the next step but stay here",registry,'/',{workspace})).toBeUndefined()
})
