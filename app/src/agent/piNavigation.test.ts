import { expect, it, vi } from 'vitest'
import { parse } from 'yaml'
import yaml from '../../../schema/registry/surfaces/surfaces.yaml?raw'
import { piDestination } from './piNavigation'

vi.mock('../shared/surfaces/registry', () => ({ loadSurfaceRegistry: async () => parse(yaml).surfaces }))

it('binds a new editor to the verified run and preserves a protocol only within that run', async () => {
  const authorize = vi.fn(async () => true)
  const target = { destination: 'run-design', recordId: 'RUN-A' }
  const context = { protocolId: 'PRT-X' }
  expect(await piDestination({ ...target, requestKey: 'key' }, '/runs/RUN-B', context, authorize)).toBe(
    '/runs/RUN-A?mode=plan',
  )
  expect(authorize).toHaveBeenCalledWith('run', 'RUN-A')
  expect(await piDestination({ ...target, view: 'timeline' }, '/runs/RUN-A', context, authorize)).toBe(
    '/runs/RUN-A?mode=plan&protocol=PRT-X&runView=timeline',
  )
  expect(await piDestination(target, '/projects', {}, async () => false)).toBeUndefined()
})
it('uses the shared registry and rejects arbitrary destinations, views and required review bypasses', async () => {
  const allow = async () => true
  expect(await piDestination({ destination: 'sequence-library' }, '/projects', {}, allow)).toBe(
    '/sequences/library',
  )
  for (const action of [
    { destination: 'https://invalid.example' },
    { destination: 'run-design', recordId: '../other' },
    { destination: 'run-design', recordId: 'RUN-A', view: 'unknown' },
    { destination: 'gc-review', recordId: 'RUN-A' },
    { destination: 'run-execute', recordId: 'RUN-A', requestKey: 'key' },
  ])
    expect(await piDestination(action, '/projects', {}, allow)).toBeUndefined()
})
it('opens family review only for the authorized current run', async () => {
  const action = { destination: 'attach-family', runId: 'RUN-A', recordId: 'PRT-family-123' }
  const allow = async () => true
  expect(await piDestination(action, '/runs/RUN-A', {}, allow)).toBe('/runs/RUN-A?mode=plan&attachProtocol=PRT-family-123')
  expect(await piDestination({ ...action, destination: 'attach-protocol', recordId: 'PRT-123' }, '/runs/RUN-A', {}, allow)).toBe('/runs/RUN-A?mode=plan&attachProtocol=PRT-123')
  expect(await piDestination({ destination: 'protocol-workbench', recordId: 'RUN-A' }, '/runs/RUN-A', {}, allow)).toBeUndefined()
  expect(await piDestination(action, '/runs/RUN-B', {}, allow)).toBeUndefined()
  expect(await piDestination(action, '/runs/RUN-A', {}, async () => false)).toBeUndefined()
  expect(await piDestination({ ...action, recordId: 'PRT-family-1&x' }, '/runs/RUN-A', {}, allow)).toBeUndefined()
})

it('opens only verified document locations at the requested version', async () => {
  const action = { destination: 'document-viewer', recordId: 'PSR-A', version: 'REV-3', page: 5, part: 'PART-B', view: 'pdf' }
  const allow = vi.fn(async () => true)
  expect(await piDestination(action, '/library', {}, allow)).toBe('/library?doc=PSR-A&version=REV-3&page=5&part=PART-B&mode=pdf')
  expect(allow).toHaveBeenCalledWith('document', 'PSR-A', { version: 'REV-3', page: 5, part: 'PART-B' })
  expect(await piDestination(action, '/', {}, async () => false)).toBeUndefined()
  for (const bad of [{page:0}, {version:'../other'}, {part:'a&doc=B'}, {view:'unknown'}, {requestKey:'save'}])
    expect(await piDestination({...action, ...bad}, '/', {}, allow)).toBeUndefined()
  expect(allow).toHaveBeenCalledTimes(1)
})

it('uses canonical IDs from a fresh Library session, preserving project scope', async () => {
  const allow = async () => true
  for (const destination of ['ingestion','paper-intake','gather'])
    expect(await piDestination({destination}, '/library', {studyId:'STU-A'}, allow)).toBe('/gather?project=STU-A')
  for (const destination of ['knowledge','library'])
    expect(await piDestination({destination}, '/find', {}, allow)).toBe('/library')
  expect(await piDestination({destination:'protocol-handoff',recordId:'RUN-A'}, '/library',{},allow)).toBeUndefined()
})
