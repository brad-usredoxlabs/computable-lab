import { createContext, useContext } from 'react'
import type { Dispatch, SetStateAction } from 'react'
import type { UseAiChatOptions } from '../shared/hooks/useAiChat'
import type { SurfaceChat } from './useOwnedSurfaceChat'

export type FocusProtocolStep = (step: { stepId: string; label: string; ordinal?: number } | null) => void
export const ChatProtocolFocusContext = createContext<FocusProtocolStep | undefined>(undefined)
export const SurfaceChatSessionContext = createContext<{
  session: SurfaceChat
  publish: (owner: symbol, options: UseAiChatOptions, focus?: FocusProtocolStep, priority?: number) => void
  release: (owner: symbol) => void
  binding: Pick<UseAiChatOptions, 'endpoint' | 'scope' | 'scopeStatus'>
  workspaceThreadPending?: boolean
  selectWorkspaceThread?: ((threadId: string) => void) | undefined
  hasSurface: boolean
  canApplyPreview: boolean
  prompt: string
  setPrompt: Dispatch<SetStateAction<string>>
} | null>(null)
export const useSurfaceChatSession = () => useContext(SurfaceChatSessionContext)
