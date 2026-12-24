import { useEffect, useState } from 'react'
import { request } from '../shared/api/client'
import { ModelOutput } from '../shared/ai/liveOutput'
import { PromptList } from '../shared/ai/PromptInspector'
import type { PromptCapture, PromptFrame } from '../types/ai'

type Update = { text: string; frames: PromptFrame[]; active: boolean }
const retention = 'for up to 20 minutes after the attempt ends'

export function JobOutput({ id, state }: { id: string; state: string }) {
  const [open, setOpen] = useState(false)
  return (
    <details onToggle={(e) => setOpen(e.currentTarget.open)}>
      <summary>Model diagnostics</summary>
      {open && <JobStream key={id} id={id} state={state} />}
    </details>
  )
}

function JobStream({ id, state }: { id: string; state: string }) {
  const [trace, setTrace] = useState<{ text: string; prompts: PromptCapture[]; active: boolean }>()
  const [error, setError] = useState(false)
  useEffect(() => {
    const controller = new AbortController()
    let timer: ReturnType<typeof setTimeout>
    let output = '',
      frames = 0
    const prompts = new Map<string, PromptCapture>()
    async function refresh() {
      try {
        const result = await request<Update>(
          '/workspace/jobs/' +
            encodeURIComponent(id) +
            '/diagnostics?offset=' +
            output.length +
            '&frames=' +
            frames,
          {
            signal: controller.signal,
            cache: 'no-store',
            headers: { 'x-cl-prompt-inspection': '1' },
          },
        )
        if (controller.signal.aborted) return
        output += result.text
        frames += result.frames.length
        for (const frame of result.frames) {
          const existing = prompts.get(frame.id)
          if ('body' in frame) prompts.set(frame.id, frame)
          else if (existing) prompts.set(frame.id, { ...existing, ...frame })
        }
        setError(false)
        setTrace({ text: output, prompts: [...prompts.values()], active: result.active })
        if (result.active) timer = setTimeout(refresh, 1000)
      } catch {
        if (controller.signal.aborted) return
        setError(true)
        setTrace(undefined)
        if (state === 'running') timer = setTimeout(refresh, 3000)
      }
    }
    void refresh()
    return () => {
      controller.abort()
      clearTimeout(timer)
    }
  }, [id, state])
  if (error) return <p>Diagnostics unavailable. Local traces expire after 20 minutes or a server restart.</p>
  if (!trace) return <p>Loading model diagnostics…</p>
  return (
    <>
      {!trace.text && <p>{trace.active ? 'Waiting for model output…' : 'No model output was captured.'}</p>}
      <ModelOutput text={trace.text} snapshot={() => trace.text} streaming={trace.active} retention={retention} />
      <PromptList entries={trace.prompts} retention={retention} />
    </>
  )
}
