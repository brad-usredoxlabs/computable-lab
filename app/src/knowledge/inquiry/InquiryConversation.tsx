import { ScientificMarkdown } from '../../shared/ai/ScientificMarkdown'
import { useLayoutEffect, useRef, useState } from 'react'
import { ChatLog } from '../../agent/ChatLog'
import { apiClient } from '../../shared/api/client'
import { describeApiError } from '../../shared/api/errors'
import type { ChatMessage } from '../../types/ai'
import { labels } from './history'
import type { Selection } from './InquiryConversationContext'

type Answer = Awaited<ReturnType<typeof apiClient.discussInquiry>>
type Turn = { prompt: string; citations: string[] }

// These turns live only under the selected revision, question and cutoff.
// The ordinary chat's persistence, tools and proposal pipeline never see them.
export function InquiryConversation({ selection, detach }: { selection: Selection; detach: () => void }) {
  const { studyId, sha, view, through, select } = selection
  const [messages, setMessages] = useState<ChatMessage[]>([])
  const [prompt, setPrompt] = useState('')
  const [busy, setBusy] = useState(false)
  const [answers, setAnswers] = useState<Record<string, Answer>>({})
  const previous = useRef<Turn[]>([])
  const pending = useRef<AbortController | null>(null)
  useLayoutEffect(() => () => pending.current?.abort(), [])
  const number = (id: string) => view.visible.findIndex(e => e.id === id) + 1
  function cancel() {
    pending.current?.abort()
    pending.current = null
    setBusy(false)
  }
  const [target, setTarget] = useState('')
  const gaps = view.visible.filter(e => e.type === 'gap')
  const gap = gaps.find(e => e.id === target)
  const [draftError, setDraftError] = useState('')
  async function send(propose = false, draft = prompt) {
    const instruction = gap ? 'Describe what the next investigation should clarify about this gap.'
      : target ? 'Revise this hypothesis in light of the evidence discussed.'
      : previous.current.length ? 'Draft one interpretation of the most recent comparison we discussed.' : ''
    const text = draft.trim() || (propose ? instruction : '')
    if (!text || pending.current || !view.question) return
    if (text.length > 1000) {
      setMessages(old => [...old, { id: 'limit' + old.length, role: 'system', timestamp: Date.now(),
        content: 'Shorten the question to 1,000 characters or fewer.' }])
      return
    }
    const request = new AbortController()
    pending.current = request
    setBusy(true)
    setDraftError('')
    if (propose) {
      try {
        const proposal = await apiClient.proposeInquiry(studyId, sha, view.question.id,
          gap ? { gapId: gap.id } : { reviseId: target }, text, previous.current, request.signal)
        if (!request.signal.aborted) {
          if (proposal.sha !== sha || proposal.draft.questionId !== view.question.id) throw Error('Reload the project before reviewing this suggestion.')
          selection.review(proposal)
        }
      } catch (err) {
        if (!request.signal.aborted) setDraftError(describeApiError(err))
      } finally {
        if (pending.current === request) { pending.current = null; setBusy(false) }
      }
      return
    }
    setPrompt('')
    const id = String(messages.length)
    setMessages(old => [...old, { role: 'user', id: 'q' + id, content: text, timestamp: Date.now() }])
    function respond(content: string) {
      setMessages(old => [...old, { role: 'assistant', id, content, timestamp: Date.now() }])
    }
    try {
      const answer = await apiClient.discussInquiry(studyId, sha, view.question.id, through, text, previous.current, request.signal)
      if (request.signal.aborted) return
      const points = answer.points ?? []
      const citations = [...new Set(points.flatMap(p => p.citations))]
      if (!points.length || citations.some(key => !view.byId.has(key))) {
        respond(answer.invalidAnswer
          ? 'I couldn’t verify the citations in that answer. Try asking again.'
          : 'I couldn’t find support for that in the selected history.')
        return
      }
      previous.current = [...previous.current, { prompt: text, citations }].slice(-6)
      setAnswers(old => ({ ...old, [id]: answer }))
      respond(points.map(p => p.text + ' ' + p.citations.map(key => '[' + number(key) + ']').join(' ')).join('\n\n'))
    } catch (err) {
      if (!request.signal.aborted) {
        previous.current = []
        setAnswers({})
        setMessages([])
        respond(describeApiError(err))
        setPrompt(text)
      }
    } finally {
      if (pending.current === request) { pending.current = null; setBusy(false) }
    }
  }
  const cutoff = view.byId.get(through)
  return <>
    <div className="harness-chat-pane__inquiry-history">
      <button type="button" onClick={detach}>Return to project thread</button>
      <strong>{view.question?.text}</strong>
      <small>{cutoff ? 'Through [' + number(through) + '] ' + cutoff.text : 'Current history'} · Read-only AI interpretation</small>
      <small>The configured AI receives this history and verified source labels. Changing the period or leaving clears this temporary discussion.</small>
      {!messages.length && <button type="button" onClick={() => setPrompt('Why did we change our minds?')}>Why did we change our minds?</button>}
    </div>
    {!through && view.visible.length > 1 && <div className="harness-chat-pane__draft">
      {selection.reviewing ? <small>Review the suggested entry in Project reasoning.</small> : <>
        {(!!view.hypotheses.length || !!gaps.length) && <select aria-label="Draft target" disabled={busy} value={target}
          onChange={event => setTarget(event.target.value)}>
          <option value="">Suggest an entry from context</option>
          {gaps.map(g => <option key={g.id} value={g.id}>Investigate · {g.text}</option>)}
          {view.hypotheses.map(h => <option key={h.id} value={h.id}>Revise · {h.text}</option>)}
        </select>}
        <button type="button" disabled={busy || (!target && !prompt.trim() && !previous.current.length)}
          onClick={() => void send(true)}>Draft reasoning entry</button>
        <small>{prompt.trim() ? 'Use the message below as instructions.' : gap ? 'Suggest what the next investigation should clarify.' : target ? 'Use the recorded evidence for this revision.' : previous.current.length
          ? 'Suggest an interpretation of our discussion.' : 'Type a proposed change below to draft it for review.'}</small>
        {draftError && <div role="alert">{draftError}</div>}
      </>}
    </div>}
    <ChatLog messages={messages} isStreaming={busy} prompt={prompt} onPromptChange={setPrompt}
      onSend={draft => void send(false, draft)} onCancel={cancel}
      renderContent={message => {
        const answer = answers[message.id]
        if (!answer) return null
        const references = view.visible.filter(e => answer.citations.includes(e.id) || answer.cautions.includes(e.id))
        return <>
          {answer.points?.map((point, index) => <div key={index}><ScientificMarkdown reply lead={index === 0} text={point.text}/>{' '}
            {point.citations.map(id => <button className="harness-chat-pane__citation" key={id}
              title={view.byId.get(id)?.text} type="button" onClick={() => select(id)}>[{number(id)}]</button>)}
          </div>)}
          <details>
            <summary>Check wording against {references.length} entries{answer.cautions.length > 0 && ' · Includes cautions'}</summary>
            <div className="harness-chat-pane__references">
              {references.map(e => <button key={e.id} type="button" onClick={() => select(e.id)}>
                [{number(e.id)}] {labels[e.type]} · {e.recordedBy}
                {answer.cautions.includes(e.id) && ' · Review judgment or source'}
                <span>{e.text}</span>
              </button>)}
            </div>
          </details>
        </>
      }} />
  </>
}
