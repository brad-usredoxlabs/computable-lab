import { afterEach, describe, expect, it, vi } from 'vitest'
import { cleanup, render, screen } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import { OpenTabsProvider } from '../shared/shell/OpenTabsContext'
import { AiPanelProvider, useRegisterAiChat } from '../shared/context/AiPanelContext'
import { WorkspaceProvider } from '../event-editor/workspace/WorkspaceContext'
import { defaultWorkspaceState } from '../event-editor/workspace/types'
import type { WorkspaceTab } from '../event-editor/workspace/types'
import type { UseAiChatReturn } from '../shared/hooks/useAiChat'
import type { ChatMessage } from '../types/ai'
import { HarnessChatPane } from './HarnessChatPane'

vi.mock('pdfjs-dist', () => ({
  getDocument: vi.fn(() => ({ promise: Promise.resolve({ numPages: 0, fingerprints: [''], getPage: () => Promise.resolve(null), destroy: () => undefined }), destroy: () => undefined })),
  GlobalWorkerOptions: { workerSrc: '' },
  TextLayer: class { render() { return Promise.resolve() } },
}))
vi.mock('pdfjs-dist/build/pdf.worker.min.mjs?url', () => ({ default: 'worker.mjs' }))

// A registered chat stub (the pane is a pure consumer).
function stubChat(): UseAiChatReturn {
  const base = {
    messages: [] as ChatMessage[],
    isStreaming: false,
    isAccepting: false,
    previewEvents: [],
    previewLabwareAdditions: [],
    previewEventStates: new Map(),
    executingApplianceJobIds: new Set<string>(),
    hasPreview: false,
    unresolvedRefs: [],
    inputText: '',
    sendPrompt: vi.fn(),
    cancelStream: vi.fn(),
    acceptPreview: vi.fn(),
    acceptPreviewWithResolutions: vi.fn(),
    rejectPreview: vi.fn(),
    setPreviewEventState: vi.fn(),
    setPreviewEvents: vi.fn(),
    commitAcceptedPreviewEvents: vi.fn(async () => {}),
    clearHistory: vi.fn(),
    applyToGraph: vi.fn(),
    executeInstrumentApplianceJob: vi.fn(async () => {}),
    aiAvailable: true,
    recheckHealth: vi.fn(),
    thinkingMode: false,
    setThinkingMode: vi.fn(),
  }
  return base as unknown as UseAiChatReturn
}

/** Registers a chat (the seam the pane consumes) and renders the pane. */
function Register({ chat }: { chat: UseAiChatReturn }) {
  useRegisterAiChat(chat)
  return null
}

function renderChromeHost(tab: WorkspaceTab) {
  const chat = stubChat()
  const base = defaultWorkspaceState('STU-000001')
  render(
    <MemoryRouter>
      <OpenTabsProvider>
        <AiPanelProvider>
          <WorkspaceProvider
            studyId="STU-000001"
            saveDebounceMs={0}
            loadFn={async () => ({
              state: { ...base, tabs: [tab], activeTabId: tab.id } as ReturnType<typeof defaultWorkspaceState>,
            })}
            saveFn={async (_id, s) => ({ state: s })}
          >
            <Register chat={chat} />
            <HarnessChatPane />
          </WorkspaceProvider>
        </AiPanelProvider>
      </OpenTabsProvider>
    </MemoryRouter>,
  )
  return { chat }
}

afterEach(cleanup)

describe('HarnessChatPane — conversation space', () => {
  it.each(['deck', 'pdf'] as const)('keeps source intake out of the conversation header on a %s viewer', async (kind) => {
    renderChromeHost(kind === 'deck' ? { id: 't1', kind, eventGraphId: 'EVG-1', title: 'Deck' } : { id: 't1', kind, artifactId: 'ART-1', title: 'Vendor protocol' })
    await screen.findByRole('log', { name: 'Conversation' })
    expect(screen.queryByTestId('harness-chat-sources')).toBeNull()
    expect(screen.queryByTestId('sources-strip-add')).toBeNull()
    expect(screen.queryByText(/Open a viewer in/)).toBeNull()
    expect(screen.queryByTestId('run-in-event-editor')).toBeNull()
    expect(screen.queryByText(/No surface has registered/)).toBeNull()
  })
})
