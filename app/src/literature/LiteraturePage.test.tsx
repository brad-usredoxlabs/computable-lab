/**
 * Phase 6 tests for the `/literature` shell.
 *
 * Verifies facet routing via `?view=`, chip selection, and that each facet
 * mounts its expected panel. Mirrors the Phase 5 ProtocolsPage tests.
 */

import { afterEach, describe, expect, it, vi } from 'vitest'
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import { ThemeProvider } from '../shared/shell'

vi.mock('../agent/useSurfaceChat', () => ({ useSurfaceChat: () => ({}) }))
vi.mock('../extensions/loadOverlay', async () => {
  const { NULL_MANIFEST } = await import('@cla-lab/ai-extension-api')
  return { NULL_OVERLAY: NULL_MANIFEST, loadManifest: async () => NULL_MANIFEST }
})
vi.mock('./paper/PaperReader', () => ({
  default: () => <div data-testid="paper-reader">Paper PDF</div>,
}))
vi.mock('../knowledge/LiteratureExplorer', () => ({
  LiteratureExplorer: () => <div data-testid="explore-panel">explore-panel</div>,
}))
vi.mock('./paper/PaperIntake',()=>({default:()=> <div data-testid="intake-panel"/>}))
vi.mock('./paper/PaperDrafts',()=>({default:()=> <div data-testid="drafts-panel"/>}))
vi.mock('../extraction/ExtractionReviewPage', () => ({
  ExtractionReviewPage: () => <div data-testid="review-panel">review-panel</div>,
}))
vi.mock('../shared/hooks/useAiChat', () => ({
  useAiChat: () => ({
    messages: [],
    isStreaming: false,
    isAccepting: false,
    previewEvents: [],
    previewLabwareAdditions: [],
    previewEventStates: new Map(),
    executingApplianceJobIds: new Set(),
    hasPreview: false,
    unresolvedRefs: [],
    inputText: '',
    sendPrompt: () => {},
    cancelStream: () => {},
    acceptPreview: () => {},
    acceptPreviewWithResolutions: () => {},
    rejectPreview: () => {},
    setPreviewEventState: () => {},
    setPreviewEvents: () => {},
    commitAcceptedPreviewEvents: async () => {},
    clearHistory: () => {},
    applyToGraph: () => {},
    executeInstrumentApplianceJob: async () => {},
    aiAvailable: null,
    recheckHealth: () => {},
    thinkingMode: false,
    setThinkingMode: () => {},
  }),
}))

import { LiteraturePage } from './LiteraturePage'

afterEach(() => {
  cleanup()
})

function renderAt(url: string) {
  return render(
    <MemoryRouter initialEntries={[url]}>
      <ThemeProvider>
        <LiteraturePage />
      </ThemeProvider>
    </MemoryRouter>,
  )
}

describe('LiteraturePage', () => {
  it('defaults to the Explore facet when no ?view is present', async () => {
    renderAt('/literature')
    await waitFor(() => expect(screen.getByTestId('explore-panel')).toBeTruthy())
    expect(screen.queryByTestId('ingest-panel')).toBeNull()
  })

  it('opens the paper reader from Literature and directly from a saved evidence URL', async () => {
    renderAt('/literature')
    fireEvent.click(screen.getByRole('tab', { name: 'Paper PDF' }))
    await waitFor(() => expect(screen.getByTestId('paper-reader')).toBeTruthy())
    cleanup()
    renderAt('/literature?view=paper&paper=PSR-test&paperVersion=REV-test&evidence=selection')
    await waitFor(() => expect(screen.getByTestId('paper-reader')).toBeTruthy())
    expect(screen.getByRole('tab', { name: 'Paper PDF' }).getAttribute('aria-selected')).toBe('true')
  })

  it('opens the dedicated intake from an existing Literature ingest link', async () => {
    renderAt('/literature?view=ingest')
    await waitFor(() => expect(screen.getByTestId('intake-panel')).toBeTruthy())
    expect(screen.queryByRole('tablist',{name:'Literature view'})).toBeNull()
  })

  it('mounts the drafts panel for ?view=drafts', async () => {
    renderAt('/literature?view=drafts')
    await waitFor(() => expect(screen.getByTestId('drafts-panel')).toBeTruthy())
  })

  it('mounts the review panel for ?view=review&recordId=…', async () => {
    renderAt('/literature?view=review&recordId=DRA-1')
    await waitFor(() => expect(screen.getByTestId('review-panel')).toBeTruthy())
  })

  it('switches facets when a chip is clicked', async () => {
    renderAt('/literature')
    await waitFor(() => expect(screen.getByTestId('explore-panel')).toBeTruthy())
    fireEvent.click(screen.getByRole('tab', { name: 'Paper drafts' }))
    await waitFor(() => expect(screen.getByTestId('drafts-panel')).toBeTruthy())
    expect(screen.queryByTestId('explore-panel')).toBeNull()
  })

  it('falls back to explore when ?view= is unknown', async () => {
    renderAt('/literature?view=garbage')
    await waitFor(() => expect(screen.getByTestId('explore-panel')).toBeTruthy())
  })

  it('marks the active facet chip with aria-selected=true', async () => {
    renderAt('/literature?view=drafts')
    await waitFor(() => expect(screen.getByTestId('drafts-panel')).toBeTruthy())
    expect(screen.getByRole('tab', { name: 'Paper drafts' }).getAttribute('aria-selected')).toBe('true')
    expect(screen.getByRole('tab', { name: 'Explore' }).getAttribute('aria-selected')).toBe('false')
  })
})
