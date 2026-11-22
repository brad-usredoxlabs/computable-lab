import {useState} from 'react'
import type {UseAiChatReturn} from '../shared/hooks/useAiChat'
import type {AgentTaskView} from '../types/agentTask'

/** Export the original messages, before presentation filters remove cards.
 * Controller diagnostics live outside the transcript and belong in the bundle. */
export function ChatSessionExport({chat, controller, controllerError, promptMessageId}: {
  chat: UseAiChatReturn
  controller?: AgentTaskView | null
  controllerError?: string
  promptMessageId?: string
}) {
  const [status, setStatus] = useState('')
  const [manualJson, setManualJson] = useState('')
  const matches = Boolean(chat.threadId && controller?.state.binding.threadId === chat.threadId)
  const promptIndex = promptMessageId ? chat.messages.findIndex(message => message.id === promptMessageId && message.role === 'user') : -1
  const nextPrompt = promptIndex >= 0 ? chat.messages.findIndex((message, index) => index > promptIndex && message.role === 'user') : -1
  const messages = promptMessageId ? (promptIndex >= 0 ? chat.messages.slice(promptIndex, nextPrompt >= 0 ? nextPrompt : undefined) : []) : chat.messages
  const owningTask = matches && promptMessageId ? controller?.state.tasks.find(task => task.chatTurn?.messageId === promptMessageId || task.turns?.some(turn => turn.messageId === promptMessageId)) : undefined
  // Historical prompts retain their recorded task evidence; live preview state
  // belongs only to the most recent prompt. Never attach a later objective.
  const controllerSnapshot = promptMessageId ? (owningTask && controller ? {
    conversationId: controller.state.conversationId,
    binding: controller.state.binding,
    revision: controller.state.revision,
    task: owningTask,
  } : null) : matches ? controller : null
  const snapshot = () => JSON.stringify({
    format: 'computable-lab-chat',
    version: 1,
    exportedAt: new Date().toISOString(),
    location: {origin: window.location.origin, pathname: window.location.pathname},
    threadId: chat.threadId ?? null,
    ...(promptMessageId ? {scope: 'prompt', promptMessageId} : {}),
    messages,
    controller: controllerSnapshot,
    review: promptMessageId && nextPrompt >= 0 ? null : {
      isStreaming: chat.isStreaming,
      isAccepting: chat.isAccepting,
      honestWall: chat.honestWall ?? null,
      adoptionError: chat.adoptionError ?? null,
      threadUnreadable: chat.threadUnreadable ?? null,
      recoveredFrom: chat.statusRecoveredFrom ?? null,
      controllerError: matches ? controllerError ?? null : null,
      previewEvents: chat.previewEvents,
      previewLabwareAdditions: chat.previewLabwareAdditions,
      previewEventStates: Object.fromEntries(chat.previewEventStates),
      executingApplianceJobIds: [...chat.executingApplianceJobIds],
    },
  }, null, 2)

  const copy = async () => {
    const json = snapshot()
    setManualJson('')
    try {
      if (!navigator.clipboard?.writeText) throw new Error('Clipboard unavailable')
      await navigator.clipboard.writeText(json)
      setStatus(promptMessageId ? 'Copied prompt JSON.' : 'Copied chat JSON.')
      return
    } catch { /* HTTP lab hosts need the browser's selection-based copy path. */ }
    const focused = document.activeElement
    const selection = (focused instanceof HTMLTextAreaElement || focused instanceof HTMLInputElement) && focused.selectionStart !== null
      ? {start: focused.selectionStart, end: focused.selectionEnd} : null
    const field = document.createElement('textarea')
    field.value = json
    field.setAttribute('readonly', '')
    field.style.cssText = 'position:fixed;left:-10000px;top:0'
    document.body.append(field)
    let copied = false
    try {
      field.select()
      copied = document.execCommand('copy')
    } catch { /* Leave selectable JSON and the download option available. */ }
    finally {
      field.remove()
      if (focused instanceof HTMLElement) focused.focus({preventScroll: true})
      if (selection && (focused instanceof HTMLTextAreaElement || focused instanceof HTMLInputElement)) {
        focused.setSelectionRange(selection.start, selection.end)
      }
    }
    if (copied) setStatus(promptMessageId ? 'Copied prompt JSON.' : 'Copied chat JSON.')
    else {
      setStatus('Clipboard access failed. Select the JSON below to copy it, or download the file.')
      setManualJson(json)
    }
  }

  const download = () => {
    const url = URL.createObjectURL(new Blob([snapshot()], {type: 'application/json'}))
    const link = document.createElement('a')
    link.href = url
    link.download = `computable-lab-chat-${(chat.threadId ?? 'session').replace(/[^a-zA-Z0-9_-]/g, '_')}.json`
    document.body.append(link)
    link.click()
    link.remove()
    setTimeout(() => URL.revokeObjectURL(url), 1000)
    setManualJson('')
    setStatus('Downloaded chat JSON.')
  }

  if (promptMessageId) return <div className="chat-log-message-actions">
    <button type="button" disabled={chat.isThreadLoading || !messages.length} onClick={() => void copy()} title="Copy this prompt, its responses and task diagnostics">Copy prompt JSON</button>
    {status && <p role={manualJson ? 'alert' : 'status'}>{status}</p>}
    {manualJson && <textarea aria-label="Prompt JSON" readOnly value={manualJson} rows={6} onFocus={event => event.currentTarget.select()} />}
  </div>

  return <details className="harness-chat-pane__history harness-chat-pane__export">
    <summary aria-label="Export conversation JSON" title="Export conversation JSON">Export JSON</summary>
    <div className="harness-chat-pane__history-popup">
      <p>Prompts, responses, review data and controller diagnostics from this conversation.</p>
      <div className="harness-chat-pane__export-actions">
        <button type="button" disabled={chat.isThreadLoading || !chat.messages.length} onClick={() => void copy()}>Copy JSON</button>
        <button type="button" disabled={chat.isThreadLoading || !chat.messages.length} onClick={download}>Download JSON</button>
      </div>
      {status && <p role={manualJson ? 'alert' : 'status'}>{status}</p>}
      {manualJson && <textarea aria-label="Conversation JSON" readOnly value={manualJson} rows={6} onFocus={event => event.currentTarget.select()} />}
    </div>
  </details>
}
