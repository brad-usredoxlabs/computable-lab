import { expect, it } from 'vitest'
import type { ProtocolAuthoringView, ProtocolAcceptanceView } from '../types/protocolWorkbench'
import { protocolDestination } from './protocolJourney'

const view = { source: { id: 'source' }, authoring: { familyDraftId: 'draft' }, preview: {}, stale: false } as ProtocolAuthoringView
const accepted = { status: 'accepted', attached: true, compiled: { result: {
  sourceId: 'source', runId: 'run', localProtocolId: 'local'
} } } as ProtocolAcceptanceView

it('binds the destination to the native draft, source, run and acceptance', () => {
  const next = protocolDestination('run', 'source', 'draft', view, accepted)
  expect(next?.href).toContain('/runs/run/protocol?')
  expect(next?.inspect).toBe('/runs/run?protocol=local')
  expect(protocolDestination('run', 'other', 'draft', view, accepted)).toBeNull()
  expect(protocolDestination('run', 'source', 'other', view, accepted)).toBeNull()
  expect(protocolDestination('other', 'source', 'draft', view, accepted)?.inspect).toBeNull()
  expect(protocolDestination('run', 'source', 'draft', { ...view, stale: true }, accepted)?.inspect).toBeNull()
  expect(protocolDestination('run', 'source', 'draft', view, { ...accepted, attached: false })?.inspect).toBeNull()
})
