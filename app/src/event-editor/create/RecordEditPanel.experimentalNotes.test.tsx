import React from 'react'
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, expect, it, vi } from 'vitest'
const api = vi.hoisted(() => ({ getRecord: vi.fn(), getRecordEditorProjection: vi.fn(), updateRecord: vi.fn(), listRecordRevisions: vi.fn() }))
vi.mock('../../shared/api/client', () => ({ apiClient: api }))
vi.mock('../../editor/taptab', async () => {
  const real = await vi.importActual<typeof import('../../editor/taptab/recordSerializer')>('../../editor/taptab/recordSerializer')
  return { serializeDocument: real.serializeDocument, ProjectionTapTabEditor: React.forwardRef((_props, ref) => {
    React.useImperativeHandle(ref, () => ({ getEditor: () => ({ getJSON: () => ({ type: 'doc', content: [] }) }) }))
    return null
  }) }
})
import { RecordEditPanel } from './RecordEditPanel'
afterEach(() => { cleanup(); vi.resetAllMocks() })
it.each(['study', 'run'])('shares the four note inputs in the ordinary %s editor and preserves existing fields', async kind => {
  const payload = { kind, recordId: kind === 'study' ? 'STU-NOTES' : 'RUN-NOTES', title: 'Existing title', ...(kind === 'run' ? { status: 'planned', notes: 'General run notes' } : { shortSlug: 'notes', description: 'Project description' }) }
  api.getRecord.mockResolvedValue({ payload, meta: { contentSha: 'source-revision' } })
  api.getRecordEditorProjection.mockResolvedValue({ slots: [], blocks: [] })
  api.updateRecord.mockImplementation(async (_id, updated) => ({ record: { payload: updated, meta: { contentSha: 'new-revision' } } }))
  render(<RecordEditPanel recordId={payload.recordId} title="Notes record" />)
  fireEvent.change(await screen.findByLabelText('Experimental Design'), { target: { value: 'A design' } })
  fireEvent.change(screen.getByLabelText('Experimental Conclusion'), { target: { value: 'An interpretation' } })
  expect(screen.getAllByRole('textbox')).toHaveLength(4)
  fireEvent.click(screen.getByRole('button', { name: /Save/ }))
  await waitFor(() => expect(api.updateRecord).toHaveBeenCalledWith(payload.recordId, { ...payload, experimentalNotes: { design: 'A design', conclusion: 'An interpretation', deviations: '', openQuestions: '' } }, { expectedSha: 'source-revision' }))
  api.updateRecord.mockRejectedValueOnce(new Error('SHA mismatch'))
  fireEvent.change(screen.getByLabelText('Experimental Design'), { target: { value: 'Unsaved revision' } })
  fireEvent.click(screen.getByRole('button', { name: /Save/ }))
  await screen.findByText(/SHA mismatch/)
  expect(screen.getByLabelText('Experimental Design')).toHaveValue('Unsaved revision')
})
