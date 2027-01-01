import { expect, it } from 'vitest'
import { collectSurfaceContext, type DoorEntry } from './collectSurfaceContext'

it('keeps a run conversation in its declared workspace scope when its first graph appears', () => {
  const entry: DoorEntry = { id: 'test-run', surface: 'run-workspace', required_providers: ['deck'], optional_providers: [], ghost_mount: true, thread_scope: 'base' }
  const base = { context: { surface: 'run-workspace' as const, summary: 'Run', surfaceContext: { runId: 'RUN-test' } }, scope: 'RUN-test' }
  const deck = { endpoint: 'event-editor' as const, surface: 'event-editor', summary: 'Deck', contextPatch: {}, handlers: {} }
  const before = collectSurfaceContext({ host: entry.id, entry, base, slices: { deck } })
  const after = collectSurfaceContext({ host: entry.id, entry, base, slices: { deck: { ...deck, scope: 'EVG-first' } } })
  expect(before.scope).toBe('RUN-test')
  expect(after.scope).toBe(before.scope)
  expect(after.endpoint).toBe('event-editor')
  const separate = collectSurfaceContext({ host: entry.id, entry, base: { ...base, scope: 'RUN-other' }, slices: { deck } })
  expect(separate.scope).toBe('RUN-other')
})
