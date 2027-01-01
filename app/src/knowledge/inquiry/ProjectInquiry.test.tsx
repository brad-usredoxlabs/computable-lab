import { describe, expect, it, vi, afterEach } from 'vitest'
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react'
import { apiClient } from '../../shared/api/client'
import { ProjectInquiry } from './ProjectInquiry'
import { projectHistory } from './history'
import { twoSites } from './example'

vi.mock('../../shared/api/client', () => ({ apiClient: { getRecord: vi.fn(), updateRecord: vi.fn() } }))
const study = { recordId: 'STU-a', schemaId: 'study', payload: { kind: 'study', title: 'Original' }, meta: { contentSha: 'v1' } }
afterEach(() => { cleanup(); vi.resetAllMocks() })

describe('Project reasoning', () => {
  it('reconstructs competing hypotheses and never leaks a later judgment through a backdated observation', () => {
    const then = projectHistory(twoSites, 'sites', 'b-result')
    expect(then.hypotheses.map(e => e.id)).toEqual(['site', 'reporting'])
    expect(then.byId.has('c')).toBe(false)
    expect(then.dependents.get('site')?.map(e => e.id)).not.toContain('narrow')
    expect(then.decision).toBeUndefined()
    const now = projectHistory(twoSites, 'sites')
    expect(now.hypotheses.map(e => e.id)).toEqual(['reporting', 'narrow'])
    expect(now.byId.get('site')).toBe(then.byId.get('site'))
    expect(now.dependents.get('gap')).toContain(now.intent)
  })

  it('follows a decision back to evidence, changes the cutoff and leaves the example without writes', async () => {
    vi.mocked(apiClient.getRecord).mockResolvedValue(study)
    render(<ProjectInquiry studyId={study.recordId} />)
    fireEvent.click(await screen.findByText('Explore example'))
    fireEvent.click(screen.getByText(/^Withdraw the original/))
    const detail = screen.getByLabelText('Reasoning detail')
    fireEvent.click(within(detail).getByText(/^The export discrepancy/))
    fireEvent.click(within(detail).getByText(/^Experiment C/))
    expect(within(detail).getByText(/Occurred 2026-03-05/)).toBeTruthy()
    fireEvent.change(screen.getByLabelText('As understood'), { target: { value: 'a-result' } })
    expect(screen.queryByText(/^Experiment C/)).toBeNull()
    expect(screen.queryByText(/^Withdraw the original/)).toBeNull()
    expect(screen.getByText('The site alone explains the difference.')).toBeTruthy()
    fireEvent.click(screen.getByText('Return to project'))
    expect(screen.getByText('Start a question')).toBeTruthy()
    expect(apiClient.updateRecord).not.toHaveBeenCalled()
  })

  it('retains a draft on conflict, refreshes the revision and saves the original wording', async () => {
    const load = vi.mocked(apiClient.getRecord)
    load.mockResolvedValueOnce(study).mockResolvedValue({ ...study, meta: { contentSha: 'v2' } })
    const update = vi.mocked(apiClient.updateRecord)
    update.mockRejectedValueOnce(Error('stale')).mockImplementation(async (_, payload) => ({
      record: { ...study, payload, meta: { contentSha: 'v3' } },
    } as Awaited<ReturnType<typeof apiClient.updateRecord>>))
    render(<ProjectInquiry studyId={study.recordId} />)
    fireEvent.click(await screen.findByText('Start a question'))
    fireEvent.change(screen.getByLabelText('Research question'), { target: { value: 'Why here?' } })
    fireEvent.click(screen.getByText('Save entry'))
    fireEvent.click(await screen.findByText('Refresh project and keep draft'))
    await screen.findByText('Save entry')
    expect(screen.getByDisplayValue('Why here?')).toBeTruthy()
    fireEvent.click(screen.getByText('Save entry'))
    await screen.findByRole('heading', { name: 'Why here?' })
    expect(update.mock.calls[1][2]?.expectedSha).toBe('v2')
    expect(update.mock.calls[1][1]).toMatchObject({ title: 'Original', inquiry: [{ type: 'question', text: 'Why here?' }] })
  })
})
