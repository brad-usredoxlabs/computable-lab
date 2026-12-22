import { useLayoutEffect, useRef } from 'react'
import { useSurfaceChatSession } from '../../agent/SurfaceChatSessionContext'
import { useOptionalAiPanel } from '../../shared/context/AiPanelContext'
import { useWorkspace } from '../workspace/WorkspaceContext'
import { designTabId } from './DraftLayout'

export const chatDeckPrefix = 'tab-deck-chat-'

// Only an explicit request at the start of a message changes the workspace.
// Explanations, quoted examples and clarification answers stay in place.
const editorRequest = /^(?:(?:can|could|would) you )?(?:please )?(?:navigate to|go to|open|show(?: me)?|return to|switch to) (?:the )?(?:plate[ -]layout(?: view)?|event[ -]editor)\b/i

export function ProjectEditorNavigation({studyId}: {studyId:string}) {
  const ws = useWorkspace()
  const session = useSurfaceChatSession()
  const chat = useOptionalAiPanel()?.chat
  const handled = useRef<string>()
  const last = chat?.messages.at(-1)
  const user = chat?.messages.at(-2)
  useLayoutEffect(() => {
    if (!ws.ready || !session || session.binding.scope !== studyId || session.workspaceThreadPending ||
        !chat?.threadId || chat.isThreadLoading || user?.role !== 'user' || last?.role !== 'assistant' ||
        user.clarificationAnswers?.length || !editorRequest.test(user.content.trim().replace(/\s+/g,' '))) return
    const key = JSON.stringify([studyId, chat.threadId, user.id])
    if (handled.current === key) return
    // On reload the task bridge can deliver a pending canvas once an editor
    // registers. Never reopen a finished task from transcript text alone.
    if (!chat.isStreaming) {
      const view = session.session.task?.view
      const delivery = view?.projection.delivery
      if (!view?.state.activeTaskId || view.state.activeTaskId !== view.projection.taskId ||
          view.state.binding.threadId !== chat.threadId || delivery?.mode !== 'preview' ||
          delivery.payload.deliveryId !== last.id || !delivery.payload.result.events?.length ||
          !delivery.payload.result.events.every(e => e.event_type === 'create_container')) return
    }
    handled.current = key
    const active = ws.state.tabs.find(t => t.id === ws.state.activeTabId)
    if (active?.kind === 'deck' && active.id !== designTabId) return
    // Keep unrelated graphs and runs out of an unbound project request.
    const canvas = ws.state.tabs.find(t => t.kind === 'deck' && !t.runId && !t.eventGraphId &&
      t.id.startsWith(chatDeckPrefix))
    if (canvas) ws.activateTab(canvas.id)
    else ws.openTab({kind:'deck',id:chatDeckPrefix+user.id,title:'Plate layout',eventGraphId:''},true)
  }, [chat, last, user, session, studyId, ws])
  return null
}
