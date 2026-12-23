import { expect, it, vi } from 'vitest'
import { ObjectiveLoop } from './ObjectiveLoop.js'
import type { ChatTurn } from './types.js'
import type { AgentResult } from '../ai/types.js'

const steps = ['Inspect', 'Draft', 'Review']
const capture = (): NonNullable<ChatTurn['capture']> => ({ tools: [] })
const draft: AgentResult = {
  success: true,

  shorthand: 'sample draft',
  events: [{eventId:'sample',event_type:'sample',verb:'sample',vocabPackId:'general',details:{},
      provenance:{actor:'ai-agent',timestamp:'2026-01-01T00:00:00Z',method:'automated',actionGroupId:'draft'}}],
  requirementsReview: {
    operation: 'project-preview',
    intendedUse: 'design',
    requirements: [],
    containers: [{ id: 'a', label: 'Sample', mentions: [] }],
  },
}
it('resumes the blocked objective with the prior finding and carries a reviewable preview forward', () => {
  const first = capture(),
    next = capture()
  const loop = new ObjectiveLoop('Inspect then draft', first, vi.fn())
  loop.checks = ['answer', 'preview', 'answer']
  loop.begin(steps)
  expect(loop.finish({ success: true }, 'One record', 'answer', false)).toBe(true)
  expect(loop.begin(steps)).toContain('One record')
  expect(loop.finish({ success: true, clarificationNeeded: 'Which record?' }, '', 'answer', false)).toBe(
    false,
  )
  const resumed = new ObjectiveLoop(loop.goal, next, vi.fn(), first)
  expect(resumed.begin(steps)).toContain('"current":"Draft"')
  expect(resumed.finish(draft, '', 'event_shorthand', false)).toBe(true)
  expect(resumed.begin(steps)).toContain('sample draft')
  expect(resumed.finish({ success: true }, 'Ready for review', 'answer', false)).toBe(false)
  expect(next.objectives?.map((o) => o.status)).toEqual(['answered', 'drafted', 'answered'])
  expect(first.objectives?.map((o) => o.status)).toEqual(['answered', 'waiting'])
})
it('only advances a compiled navigation with a matching queued surface', () => {
  for (const surface of ['a', 'b', undefined]) {
    const data = capture()
    const loop = new ObjectiveLoop('Open then inspect', data, vi.fn())
    loop.begin(steps)
    loop.navigation('a')
    expect(loop.finish({ success: true }, '', 'workspace_action', false, surface)).toBe(surface === 'a')
    if (surface === 'a') expect(loop.begin(steps)).toContain('Browser state is unconfirmed')
  }
})
it('pauses on a repeated answer, unverified change, failed call or review boundary', () => {
  for (const mode of ['repeat', 'change', 'failed', 'review']) {
    const data = capture()
    const loop = new ObjectiveLoop('Review', data, vi.fn())
    loop.checks = ['answer', mode === 'change' ? 'preview' : 'answer', 'answer']
    loop.begin(steps)
    expect(loop.finish({ success: true }, 'Same', 'answer', false)).toBe(true)
    loop.begin(steps)
    expect(
      loop.finish(
        { success: mode !== 'failed' },
        mode === 'repeat' ? 'Same' : 'Done',
        'answer',
        mode === 'review',
      ),
    ).toBe(false)
    expect(data.objectives?.at(-1)?.status).toBe(mode === 'failed' || mode === 'review' ? mode : 'blocked')
  }
})

it('delivers a final summary that repeats a concise finding without another call', () => {
  const data = capture()
  const loop = new ObjectiveLoop('Report', data, vi.fn())
  loop.checks = ['answer', 'answer']
  const plan = ['Identify colors', 'Summarize colors']
  loop.begin(plan)
  expect(loop.finish({ success: true }, 'Green and blue', 'answer', false)).toBe(true)
  loop.begin(plan)
  expect(loop.finish({ success: true }, 'Green and blue', 'answer', false)).toBe(false)
  expect(data.objectives?.at(-1)?.status).toBe('answered')
  expect(loop.pauseReason).toBe('')
})

it('blocks an empty event preview before the summary can claim completion',()=>{
  const data=capture(),loop=new ObjectiveLoop('Preview then report',data,vi.fn())
  loop.checks=['preview','answer']
  loop.begin(['Preview','Report'])
  expect(loop.finish({...draft,events:[],proseDeliverable:true},'Ready','event_shorthand',false)).toBe(false)
  expect(data.objectives?.[0]?.status).toBe('blocked')
  expect(loop.pauseReason).toContain('incomplete')
})
