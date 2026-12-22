import type { AiStreamEvent } from '../types/ai'

/** Keep actual milestones. A heartbeat updates the current wait in place. */
export function ChatActivity({ events }: { events?: AiStreamEvent[] }) {
  const statuses: string[] = []
  let phase = ''
  for (const event of events ?? []) {
    if (event.type !== 'status') continue
    const message = event.message
    const next = message.replace(/… \d+s$/, '…')
      .replace(/ · \d+ updates…$/, '…')
      .replace(/ \(\d+s since last update\)…$/, '…')
      .replace(/^(AI drafting on .*?…) \d+s elapsed, waiting for (.*)\.$/, '$1 $2')
    if (phase === next && statuses.length) statuses[statuses.length - 1] = message
    else statuses.push(message)
    phase = next
  }
  if (statuses.length < 2) return null
  return <details className="chat-log__activity"><summary>Activity details</summary>
    <ol>{statuses.map((message,index) => <li key={index}>{message}</li>)}</ol>
  </details>
}
