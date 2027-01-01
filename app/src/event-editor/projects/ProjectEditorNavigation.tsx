import { useLocation } from 'react-router-dom'
import { useAgentTask } from '../../agent/AgentTaskProvider'
import { pendingProjectCanvas, requestsProjectEditor } from '../../agent/projectEditorRequest'
import { useEffect, useRef } from 'react'
import { useSurfaceChatSession } from '../../agent/SurfaceChatSessionContext'
import { useOptionalAiPanel } from '../../shared/context/AiPanelContext'
import { useWorkspace } from '../workspace/WorkspaceContext'
import { designTabId } from './DraftLayout'

export const chatDeckPrefix = 'tab-deck-chat-'

export function ProjectEditorNavigation({studyId}: {studyId:string}) {
  const ws = useWorkspace()
  const session = useSurfaceChatSession()
  const chat = useOptionalAiPanel()?.chat
  const handled = useRef<string>()
  const last = chat?.messages.at(-1)
  const user = chat?.messages.at(-2)
  const task = useAgentTask()
  const saved = pendingProjectCanvas(session?.session.task?.view ?? task?.view, chat?.threadId)
  const live = chat?.isStreaming && user?.role === 'user' && last?.role === 'assistant' &&
    !user.clarificationAnswers?.length && requestsProjectEditor(user.content)
  const standalone = useLocation().state?.openChatDeck
  const requestId = live ? last.id : !chat?.isStreaming && saved?.studyId === studyId ? saved.id :
    typeof standalone === 'string' ? standalone : undefined
  useEffect(() => {
    if (!ws.ready || !session || session.binding.scope !== studyId || session.workspaceThreadPending ||
        !chat?.threadId || chat.isThreadLoading || !requestId) return
    const key = JSON.stringify([studyId, chat.threadId, requestId])
    if (handled.current === key) return
    handled.current = key
    const active = ws.state.tabs.find(t => t.id === ws.state.activeTabId)
    // Re-activate even a persisted chat canvas. The project landing effect
    // can queue a switch to Details in this same render.
    if (live && active?.kind === 'deck' && active.id !== designTabId && !active.id.startsWith(chatDeckPrefix)) return
    // Keep unrelated graphs and runs out of an unbound project request.
    const canvas = ws.state.tabs.find(t => t.kind === 'deck' && !t.runId && !t.eventGraphId &&
      t.id.startsWith(chatDeckPrefix))
    if (canvas) ws.activateTab(canvas.id)
    else ws.openTab({kind:'deck',id:chatDeckPrefix+requestId,title:'Plate layout',eventGraphId:''},true)
  }, [chat, live, requestId, session, studyId, ws])
  return null
}
