import { expect, it, vi } from 'vitest'
import { parse } from 'yaml'
import yaml from '../../../schema/registry/surfaces/surfaces.yaml?raw'
import { navigationTargets, resolveNavigationTarget } from '../../../pi-lab/client.js'
import { piDestination, recordSelection } from './piNavigation'

const registry = parse(yaml).surfaces
vi.mock('../shared/surfaces/registry', () => ({ loadSurfaceRegistry: async () => registry }))
const targets = navigationTargets(registry)
const route = async (input, allow = true) => {
  const { spec, ...action } = resolveNavigationTarget(targets, input)
  expect(spec).toBeTruthy()
  return piDestination({...input,...action}, '/library', {}, async () => allow)
}

for (const target of targets) {
  it('routes or explains ' + target.id, async () => {
    const input = { destination: target.id }
    if (target.prerequisite) {
      expect(() => resolveNavigationTarget(targets, input)).toThrow(target.prerequisite)
      expect(await piDestination({...input, recordId:'RUN-A'}, '/', {}, async () => true)).toBeUndefined()
      return
    }
    if (target.kind) input.recordId = target.createKinds?.[0] ?? (target.kind === 'vendor-pdf' ? 'VPDF-A' : 'A')
    if (target.kind === 'document') Object.assign(input, {version:'REV-1',page:1})
    const path = await route(input)
    if (registry.find(s => s.id === target.id)?.chatNavigation?.binding)
      expect(recordSelection(path, registry)).toEqual({kind:target.kind,recordId:input.recordId})
    expect(path).toMatch(/^\/[a-z]/)
    if (target.kind && !target.createKinds) expect(await route(input, false)).toBeUndefined()
    for (const view of target.views) expect(await route({...input,view})).toMatch(/^\/[a-z]/)
    for (const kind of target.createKinds ?? []) {
      expect(await route({...input,recordId:kind})).toBe('/record/new/' + kind)
    }
  })
}
it('preserves old links and rejects conflicting presets', async () => {
  for (const [destination, expected] of Object.entries({
    ingestion:'/gather', 'paper-intake':'/gather', knowledge:'/library', 'equipment-create':'/record/new/equipment',
  })) expect(await route({destination})).toBe(expected)
  for (const [view, destination] of Object.entries(targets.find(t => t.id === 'run').modes)) {
    expect(await route({destination,recordId:'RUN-A'})).toBe(await route({destination:'run',recordId:'RUN-A',view}))
  }
  await expect(route({destination:'equipment-create',recordId:'claim'})).rejects.toThrow()
  await expect(route({destination:'record-create',recordId:'arbitrary'})).rejects.toThrow()
})
