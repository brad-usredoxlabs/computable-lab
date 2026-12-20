/**
 * DeviationAndAuditorPacket component tests — Controls & QMS Plan 5.
 *
 * Verifies:
 * - the review card renders the compiled proposal (deterministic draftId,
 *   gaps verbatim — never invented away);
 * - an incomplete draft refuses Accept until a human supplies an explicit
 *   context resolution (gaps stay gaps until a person resolves them);
 * - Accept re-sends the SAME requestId the preview used (card draftId ==
 *   accepted record id) plus the preview's sourceVersions and only the
 *   human-edited judgment fields;
 * - a policy-gated bundle (deviationDrafting: deny) renders the gate reason
 *   and offers no Accept;
 * - the auditor packet export is read-only one-click: it GETs the rendered
 *   packet and never touches a write endpoint.
 */

import { describe, it, expect, beforeEach, vi } from 'vitest'
import { render, screen, waitFor, fireEvent } from '@testing-library/react'
import { DeviationDraftPanel, AuditorPacketExport } from './DeviationAndAuditorPacket'

vi.mock('../shared/api/client', () => ({
  apiClient: {
    previewDeviationDraft: vi.fn(),
    acceptDeviationDraft: vi.fn(),
    getAuditorPacket: vi.fn(),
  },
}))

const READY_PROPOSAL = {
  sourceRecordId: 'EVD-FAIL-1',
  sourceKind: 'evidence' as const,
  draftId: 'DEV-00000000000000000000000000000000',
  ready: true,
  gaps: [] as string[],
  payload: {
    kind: 'deviation',
    summary: 'Positive control failed — ROS signal absent.',
    disposition: 'investigate',
    state: 'open',
  },
  sourceVersions: { 'EVD-FAIL-1': 'a'.repeat(64) },
}

const GAP_PROPOSAL = {
  ...READY_PROPOSAL,
  ready: false,
  gaps: ['no biological context pinned — the draft cannot stand without one'],
  payload: { ...READY_PROPOSAL.payload, context_ref: undefined },
}

describe('DeviationDraftPanel', () => {
  beforeEach(() => {
    vi.clearAllMocks()
  })

  it('renders a ready proposal with its deterministic draftId and enables Accept', async () => {
    const { apiClient } = await import('../shared/api/client')
    vi.mocked(apiClient.previewDeviationDraft).mockResolvedValue({
      gated: false,
      proposals: [READY_PROPOSAL],
    } as any)

    render(<DeviationDraftPanel evidenceId="EVD-FAIL-1" />)

    await waitFor(() => {
      expect(screen.getByTestId('deviation-draft-panel')).toBeInTheDocument()
    })
    expect(screen.getByTestId('deviation-draft-id')).toHaveTextContent(READY_PROPOSAL.draftId)
    expect(screen.getByTestId('deviation-draft-ready')).toHaveTextContent('ready')
    expect(screen.getByTestId('deviation-accept')).not.toBeDisabled()
    // No gaps → no gaps block.
    expect(screen.queryByTestId('deviation-draft-gaps')).not.toBeInTheDocument()
  })

  it('renders gaps verbatim and refuses Accept until an explicit context is supplied', async () => {
    const { apiClient } = await import('../shared/api/client')
    vi.mocked(apiClient.previewDeviationDraft).mockResolvedValue({
      gated: false,
      proposals: [GAP_PROPOSAL],
    } as any)

    render(<DeviationDraftPanel evidenceId="EVD-FAIL-1" />)

    await waitFor(() => {
      expect(screen.getByTestId('deviation-draft-panel')).toBeInTheDocument()
    })
    // Gaps stay gaps — rendered verbatim, never invented away.
    expect(screen.getByTestId('deviation-draft-gaps')).toHaveTextContent(GAP_PROPOSAL.gaps[0])
    expect(screen.getByTestId('deviation-draft-ready')).toHaveTextContent('incomplete')
    // Accept refused while the draft is incomplete.
    expect(screen.getByTestId('deviation-accept')).toBeDisabled()

    // A human-supplied explicit context resolution unlocks Accept.
    fireEvent.change(screen.getByTestId('deviation-edit-context'), { target: { value: 'CTX-PACKET-1' } })
    await waitFor(() => {
      expect(screen.getByTestId('deviation-accept')).not.toBeDisabled()
    })
  })

  it('Accept re-sends the preview requestId + sourceVersions and only edited fields', async () => {
    const { apiClient } = await import('../shared/api/client')
    vi.mocked(apiClient.previewDeviationDraft).mockResolvedValue({
      gated: false,
      proposals: [READY_PROPOSAL],
    } as any)
    vi.mocked(apiClient.acceptDeviationDraft).mockResolvedValue({
      success: true,
      deviationId: READY_PROPOSAL.draftId,
      created: true,
    } as any)

    render(<DeviationDraftPanel evidenceId="EVD-FAIL-1" />)

    await waitFor(() => {
      expect(screen.getByTestId('deviation-accept')).toBeInTheDocument()
    })

    // Edit a judgment field (suspected cause) — the drafter never fabricates it.
    fireEvent.change(screen.getByTestId('deviation-edit-cause'), { target: { value: 'ETC complex I inhibitor dosing error' } })
    fireEvent.click(screen.getByTestId('deviation-accept'))

    await waitFor(() => {
      expect(apiClient.acceptDeviationDraft).toHaveBeenCalledTimes(1)
    })
    const [acceptInput] = vi.mocked(apiClient.acceptDeviationDraft).mock.calls[0]
    const [previewInput] = vi.mocked(apiClient.previewDeviationDraft).mock.calls[0]

    // The SAME requestId folds into the deterministic DEV- id: card draftId == accepted id.
    expect(acceptInput.requestId).toBe(previewInput.requestId)
    expect(acceptInput.requestId).toBeTruthy()
    expect(acceptInput.evidenceId).toBe('EVD-FAIL-1')
    expect(acceptInput.sourceVersions).toEqual(READY_PROPOSAL.sourceVersions)
    // Only the human-edited field travels; untouched summary/disposition do not.
    expect(acceptInput.edits).toEqual({ suspectedCause: 'ETC complex I inhibitor dosing error' })

    await waitFor(() => {
      expect(screen.getByTestId('deviation-draft-accepted')).toHaveTextContent(READY_PROPOSAL.draftId)
    })
  })

  it('Reject writes nothing: no API call, banner shown, Accept removed', async () => {
    const { apiClient } = await import('../shared/api/client')
    vi.mocked(apiClient.previewDeviationDraft).mockResolvedValue({
      gated: false,
      proposals: [READY_PROPOSAL],
    } as any)

    render(<DeviationDraftPanel evidenceId="EVD-FAIL-1" />)

    await waitFor(() => {
      expect(screen.getByTestId('deviation-reject')).toBeInTheDocument()
    })
    fireEvent.click(screen.getByTestId('deviation-reject'))

    // The decision is recorded locally — the banner says so, and Accept is gone.
    await waitFor(() => {
      expect(screen.getByTestId('deviation-draft-rejected')).toHaveTextContent('nothing was written')
    })
    expect(screen.queryByTestId('deviation-accept')).not.toBeInTheDocument()
    // ZERO writes of any kind: reject has no endpoint by design.
    expect(apiClient.acceptDeviationDraft).not.toHaveBeenCalled()
    // The only API interaction was the initial PURE preview.
    expect(apiClient.previewDeviationDraft).toHaveBeenCalledTimes(1)
  })

  it('renders the gate reason and offers no Accept when the bundle denies drafting', async () => {
    const { apiClient } = await import('../shared/api/client')
    vi.mocked(apiClient.previewDeviationDraft).mockResolvedValue({
      gated: true,
      gateReason: 'POL-SANDBOX declares deviationDrafting: deny',
      proposals: [],
    } as any)

    render(<DeviationDraftPanel evidenceId="EVD-FAIL-1" />)

    await waitFor(() => {
      expect(screen.getByTestId('deviation-draft-gated')).toBeInTheDocument()
    })
    expect(screen.getByTestId('deviation-draft-gated')).toHaveTextContent('POL-SANDBOX declares deviationDrafting: deny')
    expect(screen.queryByTestId('deviation-accept')).not.toBeInTheDocument()
  })

  it('reports an idempotent re-accept as already existing', async () => {
    const { apiClient } = await import('../shared/api/client')
    vi.mocked(apiClient.previewDeviationDraft).mockResolvedValue({
      gated: false,
      proposals: [READY_PROPOSAL],
    } as any)
    vi.mocked(apiClient.acceptDeviationDraft).mockResolvedValue({
      success: true,
      deviationId: READY_PROPOSAL.draftId,
      created: false,
    } as any)

    render(<DeviationDraftPanel evidenceId="EVD-FAIL-1" />)
    await waitFor(() => {
      expect(screen.getByTestId('deviation-accept')).toBeInTheDocument()
    })
    fireEvent.click(screen.getByTestId('deviation-accept'))

    await waitFor(() => {
      expect(screen.getByTestId('deviation-draft-accepted')).toHaveTextContent('already existed')
    })
  })
})

describe('AuditorPacketExport', () => {
  beforeEach(() => {
    vi.clearAllMocks()
  })

  it('one-click export GETs the YAML packet and renders it (no write surface)', async () => {
    const { apiClient } = await import('../shared/api/client')
    vi.mocked(apiClient.getAuditorPacket).mockResolvedValue('kind: auditor-packet\npacketId: PKT-ABC\n')

    render(<AuditorPacketExport runId="RUN-PACKET-1" />)
    fireEvent.click(screen.getByTestId('auditor-packet-download'))

    await waitFor(() => {
      expect(apiClient.getAuditorPacket).toHaveBeenCalledTimes(1)
    })
    expect(apiClient.getAuditorPacket).toHaveBeenCalledWith('RUN-PACKET-1', 'yaml')
    await waitFor(() => {
      expect(screen.getByTestId('auditor-packet-preview')).toHaveTextContent('kind: auditor-packet')
    })
    // Read-only: the export never touches a write/preview endpoint.
    expect(apiClient.previewDeviationDraft).not.toHaveBeenCalled()
    expect(apiClient.acceptDeviationDraft).not.toHaveBeenCalled()
  })

  it('format toggle switches the rendered format', async () => {
    const { apiClient } = await import('../shared/api/client')
    vi.mocked(apiClient.getAuditorPacket).mockResolvedValue('# Auditor packet\n')

    render(<AuditorPacketExport runId="RUN-PACKET-1" />)
    fireEvent.click(screen.getByTestId('auditor-packet-format-markdown'))
    fireEvent.click(screen.getByTestId('auditor-packet-download'))

    await waitFor(() => {
      expect(apiClient.getAuditorPacket).toHaveBeenCalledWith('RUN-PACKET-1', 'markdown')
    })
  })

  it('surfaces an export error without breaking the card', async () => {
    const { apiClient } = await import('../shared/api/client')
    vi.mocked(apiClient.getAuditorPacket).mockRejectedValue(new Error('Run not found or not readable: RUN-X'))

    render(<AuditorPacketExport runId="RUN-X" />)
    fireEvent.click(screen.getByTestId('auditor-packet-download'))

    await waitFor(() => {
      expect(screen.getByTestId('auditor-packet-error')).toHaveTextContent('Run not found or not readable')
    })
  })
})
