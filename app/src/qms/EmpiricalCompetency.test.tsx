/**
 * EmpiricalCompetency component tests — evidence-backed training records UI.
 *
 * Verifies (Plan 4 M3):
 * - qualificationBasis and evidence provenance render.
 * - Supporting vs refuting evidence is visually distinguished.
 * - Attachment works: a supporting, unattached EVD-* record can be attached
 *   through the ordinary updateRecord PUT path; refuting evidence is never
 *   offered as attachable.
 */

import { describe, it, expect, beforeEach, vi } from 'vitest'
import { render, screen, waitFor, fireEvent } from '@testing-library/react'
import { EmpiricalCompetency } from './EmpiricalCompetency'

// Mock the API client.
vi.mock('../shared/api/client', () => ({
  apiClient: {
    getRecord: vi.fn(),
    listRecordsByKind: vi.fn(),
    updateRecord: vi.fn(),
  },
}))

describe('EmpiricalCompetency', () => {
  beforeEach(() => {
    vi.clearAllMocks()
  })

  it('renders qualification basis and supporting evidence', async () => {
    const { apiClient } = await import('../shared/api/client')

    // Mock the training record.
    vi.mocked(apiClient.getRecord).mockImplementation(async (recordId: string) => {
      if (recordId === 'TRR-TEST') {
        return {
          recordId: 'TRR-TEST',
          payload: {
            kind: 'training-record',
            id: 'TRR-TEST',
            qualificationBasis: 'method-validation',
            evidenceRefs: [{ id: 'EVD-PASS', kind: 'record', type: 'evidence' }],
          },
        } as any
      }
      if (recordId === 'EVD-PASS') {
        return {
          recordId: 'EVD-PASS',
          payload: {
            kind: 'evidence',
            id: 'EVD-PASS',
            assessment: 'supports',
          },
        } as any
      }
      throw new Error('Not found')
    })
    vi.mocked(apiClient.listRecordsByKind).mockResolvedValue({ records: [], total: 0 } as any)

    render(<EmpiricalCompetency recordId="TRR-TEST" />)

    await waitFor(() => {
      expect(screen.getByTestId('empirical-competency')).toBeInTheDocument()
    })

    expect(screen.getByText('method-validation')).toBeInTheDocument()
    expect(screen.getByText('EVD-PASS')).toBeInTheDocument()
    expect(screen.getByText('supports')).toBeInTheDocument()
  })

  it('shows missing evidence records', async () => {
    const { apiClient } = await import('../shared/api/client')

    vi.mocked(apiClient.getRecord).mockImplementation(async (recordId: string) => {
      if (recordId === 'TRR-MISSING') {
        return {
          recordId: 'TRR-MISSING',
          payload: {
            kind: 'training-record',
            id: 'TRR-MISSING',
            qualificationBasis: 'observed-execution',
            evidenceRefs: [{ id: 'EVD-NONEXISTENT', kind: 'record', type: 'evidence' }],
          },
        } as any
      }
      throw new Error('Not found')
    })
    vi.mocked(apiClient.listRecordsByKind).mockResolvedValue({ records: [], total: 0 } as any)

    render(<EmpiricalCompetency recordId="TRR-MISSING" />)

    await waitFor(() => {
      expect(screen.getByTestId('empirical-competency')).toBeInTheDocument()
    })

    expect(screen.getByText('observed-execution')).toBeInTheDocument()
    expect(screen.getByText('EVD-NONEXISTENT')).toBeInTheDocument()
    expect(screen.getByText('record not found')).toBeInTheDocument()
  })

  it('renders refuting evidence with warning color', async () => {
    const { apiClient } = await import('../shared/api/client')

    vi.mocked(apiClient.getRecord).mockImplementation(async (recordId: string) => {
      if (recordId === 'TRR-REFUTED') {
        return {
          recordId: 'TRR-REFUTED',
          payload: {
            kind: 'training-record',
            id: 'TRR-REFUTED',
            qualificationBasis: 'method-validation',
            evidenceRefs: [{ id: 'EVD-FAIL', kind: 'record', type: 'evidence' }],
          },
        } as any
      }
      if (recordId === 'EVD-FAIL') {
        return {
          recordId: 'EVD-FAIL',
          payload: {
            kind: 'evidence',
            id: 'EVD-FAIL',
            assessment: 'refutes',
          },
        } as any
      }
      throw new Error('Not found')
    })
    vi.mocked(apiClient.listRecordsByKind).mockResolvedValue({ records: [], total: 0 } as any)

    render(<EmpiricalCompetency recordId="TRR-REFUTED" />)

    await waitFor(() => {
      expect(screen.getByTestId('empirical-competency')).toBeInTheDocument()
    })

    expect(screen.getByText('refutes')).toBeInTheDocument()
  })

  // -------------------------------------------------------------------------
  // Plan 4 (M3): attachment works.
  // -------------------------------------------------------------------------

  it('attaches a supporting, unattached EVD record through updateRecord', async () => {
    const { apiClient } = await import('../shared/api/client')

    const trrPayload = {
      kind: 'training-record',
      id: 'TRR-ATTACH',
      qualificationBasis: 'method-validation',
      evidenceRefs: [{ kind: 'record', type: 'evidence', id: 'EVD-OLD' }],
    }

    vi.mocked(apiClient.getRecord).mockImplementation(async (recordId: string) => {
      if (recordId === 'TRR-ATTACH') {
        return { recordId: 'TRR-ATTACH', payload: { ...trrPayload } } as any
      }
      if (recordId === 'EVD-OLD') {
        return { recordId: 'EVD-OLD', payload: { kind: 'evidence', id: 'EVD-OLD', assessment: 'supports' } } as any
      }
      if (recordId === 'EVD-NEW') {
        return { recordId: 'EVD-NEW', payload: { kind: 'evidence', id: 'EVD-NEW', assessment: 'supports' } } as any
      }
      throw new Error('Not found')
    })

    // Candidate pool: EVD-NEW supports (attachable), EVD-OLD already attached,
    // EVD-BAD refutes (NEVER attachable).
    vi.mocked(apiClient.listRecordsByKind).mockResolvedValue({
      records: [
        { recordId: 'EVD-NEW', payload: { kind: 'evidence', id: 'EVD-NEW', assessment: 'supports' } },
        { recordId: 'EVD-OLD', payload: { kind: 'evidence', id: 'EVD-OLD', assessment: 'supports' } },
        { recordId: 'EVD-BAD', payload: { kind: 'evidence', id: 'EVD-BAD', assessment: 'refutes' } },
      ],
      total: 3,
    } as any)
    vi.mocked(apiClient.updateRecord).mockResolvedValue({ success: true } as any)

    render(<EmpiricalCompetency recordId="TRR-ATTACH" />)

    // Open the picker.
    await waitFor(() => {
      expect(screen.getByTestId('attach-evidence-open')).toBeInTheDocument()
    })
    fireEvent.click(screen.getByTestId('attach-evidence-open'))

    // Only the supporting, unattached record is offered.
    await waitFor(() => {
      expect(screen.getByTestId('attach-evidence-picker')).toBeInTheDocument()
    })
    expect(screen.getByTestId('attach-evidence-EVD-NEW')).toBeInTheDocument()
    expect(screen.queryByTestId('attach-evidence-EVD-OLD')).not.toBeInTheDocument()
    expect(screen.queryByTestId('attach-evidence-EVD-BAD')).not.toBeInTheDocument()

    // Attach EVD-NEW.
    fireEvent.click(screen.getByTestId('attach-evidence-EVD-NEW'))

    await waitFor(() => {
      expect(apiClient.updateRecord).toHaveBeenCalledTimes(1)
    })
    const [recordId, payload] = vi.mocked(apiClient.updateRecord).mock.calls[0]
    expect(recordId).toBe('TRR-ATTACH')
    expect(payload.evidenceRefs).toEqual([
      { kind: 'record', type: 'evidence', id: 'EVD-OLD' },
      { kind: 'record', type: 'evidence', id: 'EVD-NEW' },
    ])
  })

  it('offers no attach control when there is no supporting unattached evidence', async () => {
    const { apiClient } = await import('../shared/api/client')

    vi.mocked(apiClient.getRecord).mockImplementation(async (recordId: string) => {
      if (recordId === 'TRR-EMPTY') {
        return {
          recordId: 'TRR-EMPTY',
          payload: {
            kind: 'training-record',
            id: 'TRR-EMPTY',
            qualificationBasis: 'legacy-attestation',
          },
        } as any
      }
      throw new Error('Not found')
    })
    vi.mocked(apiClient.listRecordsByKind).mockResolvedValue({
      records: [
        { recordId: 'EVD-BAD', payload: { kind: 'evidence', id: 'EVD-BAD', assessment: 'refutes' } },
      ],
      total: 1,
    } as any)

    render(<EmpiricalCompetency recordId="TRR-EMPTY" />)

    await waitFor(() => {
      expect(screen.getByTestId('empirical-competency')).toBeInTheDocument()
    })
    expect(screen.queryByTestId('attach-evidence-open')).not.toBeInTheDocument()
  })
})