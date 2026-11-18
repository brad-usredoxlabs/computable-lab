import { afterEach, expect, it, vi } from 'vitest'
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { apiClient } from '../shared/api/client'
import { LabwareResumeButton } from './LabwareResumeButton'
import { labwareCreationIds, labwareCreationRequest } from './labwareCreation'

afterEach(() => { cleanup(); vi.restoreAllMocks(); history.replaceState(null, '', '/') })

it('keeps the original question unanswered when saved geometry cannot render a placement', async () => {
  const request = { id: 'missing-plate', kind: 'labware' as const, origin: 'harness' as const,
    prompt: 'Pick the plate.', menuProvider: '/l' as const, options: [], absence: { mention: 'Test imaging plate', reason: 'Missing' } }
  const attempt = labwareCreationRequest(request.absence.mention, 'original-turn', request.id)
  const { definitionId, productId } = labwareCreationIds(attempt)
  history.replaceState(null, '', `/runs/test?labwareReturn=${attempt}&definitionRevision=r1&productRevision=r1`)
  const pick = vi.fn()
  const definition = { kind: 'labware-definition', display_name: 'Test imaging plate', topology: { addressing: 'grid', rows: 16, columns: 24 } }
  const read = vi.spyOn(apiClient, 'getRecord').mockImplementation(async id => ({
    recordId: id, schemaId: 'fixture', meta: { contentSha: 'r1' }, payload: id === productId
      ? { kind: 'vendor-product', name: 'Test product', labware_definition_ref: { kind: 'record', id: definitionId } }
      : definition,
  }))
  render(<LabwareResumeButton request={request} turnId="original-turn" onPick={pick} />)
  fireEvent.click(screen.getByRole('button', { name: 'Preview original instruction' }))
  expect(await screen.findByRole('alert')).toHaveTextContent('maximum well volume')
  expect(pick).not.toHaveBeenCalled()
  expect(screen.getByRole('button', { name: 'Preview original instruction' })).toBeEnabled()
  // A reviewed, complete synthetic definition can retry the same question.
  read.mockImplementation(async id => ({ recordId: id, schemaId: 'fixture', meta: { contentSha: 'r1' },
    payload: id === productId ? { kind: 'vendor-product', name: 'Test product', labware_definition_ref: { kind: 'record', id: definitionId } }
      : { ...definition, capacity: { max_well_volume_uL: 100 } },
  }))
  fireEvent.click(screen.getByRole('button', { name: 'Preview original instruction' }))
  await waitFor(() => expect(pick).toHaveBeenCalledTimes(1))
})
