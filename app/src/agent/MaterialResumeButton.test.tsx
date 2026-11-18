import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, expect, it, vi } from 'vitest'
import { apiClient } from '../shared/api/client'
import { MaterialResumeButton } from './MaterialResumeButton'
import type { AiClarificationRequest } from '../types/ai'
const checkpoint = { checkpointId: 'cp:turn1', endpoint: 'run-workspace', threadId: 'thread1' }
const request: AiClarificationRequest = { id: 'material-fact', kind: 'material', prompt: 'DMEM?', menuProvider: '/m', options: [], pendingCheckpoint: checkpoint, absence: { mention: 'DMEM', reason: 'Missing' } }
const returned = { checkpoint, materialId: 'MAT-dmem', materialRevision: 'mat-r1' }
afterEach(() => { cleanup(); vi.restoreAllMocks(); history.replaceState(null, '', '/') })
it('rechecks the exact committed concept and sends its identity on explicit preview', async () => {
  history.replaceState(null, '', `/runs/R?materialReturn=${encodeURIComponent(JSON.stringify(returned))}`)
  vi.spyOn(apiClient, 'getRecord').mockResolvedValue({ recordId: 'MAT-dmem', schemaId: 'material', payload: { kind: 'material' }, meta: { contentSha: 'mat-r1' } })
  const pick = vi.fn()
  render(<MaterialResumeButton request={request} onPick={pick} />)
  expect(pick).not.toHaveBeenCalled()
  fireEvent.click(screen.getByRole('button', { name: 'Preview original instruction' }))
  await waitFor(() => expect(pick).toHaveBeenCalledWith(expect.objectContaining({ requestId: request.id, ref: { kind: 'record', type: 'material', id: 'MAT-dmem' } }), returned))
})
it('refuses changed revisions and never offers another clarification’s return', async () => {
  history.replaceState(null, '', `/runs/R?materialReturn=${encodeURIComponent(JSON.stringify(returned))}`)
  vi.spyOn(apiClient, 'getRecord').mockResolvedValue({ recordId: 'MAT-dmem', schemaId: 'material', payload: { kind: 'material' }, meta: { contentSha: 'mat-r2' } })
  const pick = vi.fn()
  const view = render(<MaterialResumeButton request={request} onPick={pick} />)
  fireEvent.click(screen.getByRole('button', { name: 'Preview original instruction' }))
  await screen.findByRole('alert')
  expect(pick).not.toHaveBeenCalled()
  view.rerender(<MaterialResumeButton request={{ ...request, pendingCheckpoint: { ...checkpoint, checkpointId: 'cp:other' } }} onPick={pick} />)
  expect(screen.queryByRole('button')).toBeNull()
})
