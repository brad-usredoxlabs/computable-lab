import { useEffect, useState } from 'react'
import { request } from '../shared/api/client'
import { getSessionToken } from '../shared/api/base'

type Suggestion = { source: string; title: string; destination_field: string; question: string }
export function UsePrompt({ id, revision, kind }: { id: string; revision: string; kind?: string | undefined }) {
  const [items, setItems] = useState<Suggestion[]>([])
  useEffect(() => {
    let live = true
    setItems([])
    if (
      !revision ||
      !getSessionToken() ||
      ![
        'run',
        'planned-run',
        'protocol',
        'local-protocol',
        'experiment',
        'controlled-document',
        'gc-method',
        'claim',
        'study',
      ].includes(kind ?? '')
    )
      return
    request<Suggestion[]>('/governance/library?observe=' + encodeURIComponent(id))
      .then((list) => {
        if (live) setItems(list)
      })
      .catch(() => {})
    return () => {
      live = false
    }
  }, [id, revision, kind])
  if (!items.length) return null
  return (
    <aside aria-label="Source use">
      {items.map((i) => (
        <p key={i.source + i.destination_field}>
          <strong>{i.title}</strong> · {i.question}{' '}
          <a
            href={
              '/governance/library?' +
              new URLSearchParams({ source: i.source, destination: id, field: i.destination_field })
            }
            target="_blank"
            rel="noopener noreferrer"
          >
            Check this use ↗
          </a>
        </p>
      ))}
    </aside>
  )
}
