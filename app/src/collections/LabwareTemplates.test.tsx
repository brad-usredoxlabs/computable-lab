import { afterEach, expect, it, vi } from 'vitest'
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { apiClient } from '../shared/api/client'
import { LABWARE_DEFINITION_SCHEMA, TemplateAnswer } from './LabwareTemplates'
import type { AiClarificationRequest } from '../types/ai'

afterEach(() => {
  cleanup()
  vi.restoreAllMocks()
})
const definition = {
  id: 'sample',
  recordId: 'def-example',
  display_name: 'Generic Example Vessel',
  topology: { addressing: 'single' },
  capacity: { max_well_volume_uL: 500 },
}
const request = { id: 'q1', kind: 'labware', query: 'example vessel' } as AiClarificationRequest
it.each([true, false])(
  'answers with a saved definition and only creates an absent one (local=%s)',
  async (local) => {
    vi.spyOn(apiClient, 'labwareTemplates').mockResolvedValue({ templates: [{ definition, local }] })
    const write = vi
      .spyOn(apiClient, 'createRecord')
      .mockResolvedValue({ record: { recordId: definition.recordId } } as never)
    const pick = vi.fn()
    render(<TemplateAnswer request={request} onPick={pick} />)
    const button = await screen.findByRole('button')
    expect(write).not.toHaveBeenCalled()
    fireEvent.click(button)
    await waitFor(() =>
      expect(pick).toHaveBeenCalledWith({
        requestId: 'q1',
        label: definition.display_name,
        ref: { kind: 'record', type: 'labware-definition', id: definition.recordId },
      }),
    )
    expect(write).toHaveBeenCalledTimes(local ? 0 : 1)
    if (!local) expect(write).toHaveBeenCalledWith(LABWARE_DEFINITION_SCHEMA, definition)
  },
)
it('does not answer after a failed adoption', async () => {
  vi.spyOn(apiClient, 'labwareTemplates').mockResolvedValue({ templates: [{ definition, local: false }] })
  vi.spyOn(apiClient, 'createRecord').mockRejectedValue(new Error('Save declined'))
  const pick = vi.fn()
  render(<TemplateAnswer request={request} onPick={pick} />)
  fireEvent.click(await screen.findByRole('button'))
  expect(await screen.findByRole('alert')).toHaveTextContent('Save declined')
  expect(pick).not.toHaveBeenCalled()
})
