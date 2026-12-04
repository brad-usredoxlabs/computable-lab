import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import { expect, it, vi } from 'vitest'
import type { Candidate, PaperDraftView } from '../../../../server/src/knowledge/paper/claimTypes'
import { ClaimEditor } from './PaperIntake'
vi.mock('../../agent/AgentTaskProvider', () => ({ useAgentTask: () => null }))
vi.mock('../../shared/api/client', () => ({
  request: async () => ({ results: [{ id: 'CHEBI:25413', label: 'monounsaturated fatty acid' }] }),
}))
vi.mock('./PaperReader', () => ({ default: () => null }))
it('edits the selected binding, retains a rejected wording edit and reopens its evidence', async () => {
  const c: Candidate = {
    id: 'c',
    statement: 'MUFA rose.',
    sourceStatement: 'MUFA increased.',
    qualifiers: [],
    phrase: '',
    objectType: 'defined_quantity',
    gaps: [],
    evidenceIds: ['figure'],
    bindings: [{ id: 'b', role: 'numerator', surface: 'MUFA', term: 'unsolved', members: [] }],
    mentions: { statement: [{ bindingId: 'b', start: 0, end: 4, text: 'MUFA' }], phrase: [] },
  }
  const snapshot: PaperDraftView = {
    draft: { id: 'draft', version: 2, original: 'My words', candidates: [c], gaps: [] },
    roles: { defined_quantity: { numerator: { label: 'Numerator', shape: 'term', prefixes: ['CHEBI'] } } },
    evidence: [
      {
        id: 'figure',
        quote: 'Caption',
        text: { label: 'Caption', page: 3, firstLine: 1, lastLine: 2 },
        figure: { page: 3, label: 'Liver MUFA' },
      },
    ],
  }
  const write = vi.fn().mockResolvedValue(false),
    reopen = vi.fn()
  render(<ClaimEditor candidate={c} snapshot={snapshot} write={write} busy={false} reopen={reopen} />)
  fireEvent.click(screen.getByRole('button', { name: /^MUFA$/ }))
  fireEvent.click(await screen.findByRole('button', { name: /monounsaturated fatty acid/ }))
  expect(write).toHaveBeenCalledWith(
    expect.objectContaining({ candidateId: 'c', bindingId: 'b', curie: 'CHEBI:25413' }),
    undefined,
  )
  fireEvent.change(screen.getByLabelText('Reviewed wording'), { target: { value: 'MUFA share increased.' } })
  fireEvent.click(screen.getByText('Update wording'))
  await waitFor(() =>
    expect(write).toHaveBeenCalledWith(expect.objectContaining({ statement: 'MUFA share increased.' }), 2),
  )
  expect((screen.getByLabelText('Reviewed wording') as HTMLTextAreaElement).value).toBe(
    'MUFA share increased.',
  )
  fireEvent.click(screen.getByRole('button', { name: /Open page 3/ }))
  expect(reopen).toHaveBeenCalledWith('figure')
})
