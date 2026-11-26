import { renderHook } from '@testing-library/react'
import { afterEach, expect, it, vi } from 'vitest'
const mocks = vi.hoisted(() => ({ chat: vi.fn(), flow: vi.fn(), propose: vi.fn() }))
vi.mock('../shared/hooks/useAiChat', () => ({ useAiChat: mocks.chat }))
vi.mock('../shared/context/AiPanelContext', () => ({ useRegisterAiChat: vi.fn() }))
vi.mock('./AgentTaskProvider', () => ({ useAgentTask: () => null }))
vi.mock('../shared/ai/useWorkstateProposalFlow', () => ({ useWorkstateProposalFlow: mocks.flow }))
import { useOwnedSurfaceChat } from './useOwnedSurfaceChat'
afterEach(() => { vi.restoreAllMocks() })
it('compiles against the AI source revision and consumes the note receipt without replacing workspace tabs', () => {
  mocks.flow.mockReturnValue({ proposeWorkstate: mocks.propose })
  mocks.chat.mockReturnValue({})
  const notify = vi.spyOn(window, 'dispatchEvent')
  renderHook(() => useOwnedSurfaceChat({ aiContext: { surface: 'run-workspace', summary: 'Run', surfaceContext: { recordDraftTarget: { recordId: 'RUN-CURRENT' } } } }))
  const callbacks = mocks.chat.mock.lastCall![0]
  const source = { recordId: 'RUN-CURRENT', expectedSha: 'observed-revision' }
  const proposal = { operation: 'edit-record-fields', fields: { conclusion: 'An interpretation' } }
  callbacks.onRecordDraftProposal(proposal, source)
  expect(mocks.propose).toHaveBeenCalledWith('record-drafting', proposal, source)
  const accept = mocks.flow.mock.lastCall![0].onInvocationAccepted
  expect(accept({ operation: 'edit-record-fields', recordId: source.recordId, sessionDocument: { version: 1, tabs: [], activeTabId: null } })).toBe(true)
  expect(notify).toHaveBeenCalledWith(expect.objectContaining({ type: 'cl:records-changed' }))
  // Other compositions continue through the existing workspace executor.
  expect(accept({ sessionDocument: { version: 1, tabs: [{ kind: 'analysis' }] } })).toBe(false)
})
