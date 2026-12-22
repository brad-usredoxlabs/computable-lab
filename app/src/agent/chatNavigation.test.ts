import { expect, it } from 'vitest'
import { parse } from 'yaml'
import yaml from '../../../schema/registry/surfaces/surfaces.yaml?raw'
import type { SurfaceSpec } from '../shared/surfaces'
import { resolveChatNavigation } from './chatNavigation'

const registry: SurfaceSpec[] = parse(yaml).surfaces
const resolve = (prompt: string, context = {}, path = '/', scope?: string) =>
  resolveChatNavigation(prompt, registry, path, context, scope)

it.each([
  ['Take me to the sequence library', '/sequences/library'],
  ["Let's create a material", '/ingestion/materials'],
  ['Open equipment registration', '/record/new/equipment'],
  ['Let’s find a paper', '/literature/paper-intake'],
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
    .toEqual({kind:'review',surface:'protocol-workbench',id:'RUN-1'})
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
    .toEqual({kind:'review',surface:'protocol-workbench',id:'RUN-1'})
})
