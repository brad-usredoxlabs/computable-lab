import { useLayoutEffect, useRef } from 'react'
import type { UseAiChatOptions } from '../shared/hooks/useAiChat'
import { useOptionalAiPanel } from '../shared/context/AiPanelContext'
import { useProtocolSelection } from '../event-editor/protocol/ProtocolSelectionContext'
import { useSurfaceChatSession } from './SurfaceChatSessionContext'
import { useOwnedSurfaceChat, type SurfaceChat } from './useOwnedSurfaceChat'
export type { AiProposalDraft, SurfaceChat } from './useOwnedSurfaceChat'

/** Routed hosts publish live context and handlers; the app owns the conversation.
 * Isolated editors and fixtures without the app session retain their local owner. */
export function useSurfaceChat(options: UseAiChatOptions, priority = 1): SurfaceChat {
  const shared = useSurfaceChatSession()
  if (!shared) return useOwnedSurfaceChat(options)
  return usePublishedSurfaceChat(options, shared, priority)
}
function usePublishedSurfaceChat(options: UseAiChatOptions, shared: NonNullable<ReturnType<typeof useSurfaceChatSession>>, priority: number): SurfaceChat {
  // Subscribe direct chat consumers (legacy editors) without making the app
  // provider re-render its whole routed tree for each streaming token.
  useOptionalAiPanel()
  const owner = useRef(Symbol('chat-surface')).current
  const selection = useProtocolSelection()
  const { publish, release } = shared
  useLayoutEffect(() => { publish(owner, options, selection?.setFocusedStep, priority) })
  useLayoutEffect(() => () => release(owner), [owner, release])
  return shared.session
}
