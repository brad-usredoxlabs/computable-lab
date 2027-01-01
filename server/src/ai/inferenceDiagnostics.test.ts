import { it, expect, vi, afterEach } from 'vitest'
import { createAIHandlers } from '../api/handlers/AIHandlers.js'
import { createInferenceClient } from './InferenceClient.js'
import { completionText } from './completionText.js'
import { withInferenceDiagnostics } from './inferenceDiagnostics.js'
import { JobDiagnostics } from '../workspace/JobDiagnostics.js'

const config = {
  provider: 'openai-compatible' as const,
  model: 'qwen-test',
  liveQwenOutput: true,
  baseUrl: 'http://localhost:9999',
  apiKey: 'secret-header',
}
function completion(reasoning = 'private-fragment', enabled = true) {
  const input = { ...config, liveQwenOutput: enabled }
  const fetch = vi.fn(
    async () =>
      new Response(
        [{ reasoning_content: reasoning, content: reasoning }, { content: '{"ok":true}' }]
          .map((delta) => 'data: ' + JSON.stringify({ choices: [{ delta }] }) + '\n\n')
          .join('') + 'data: [DONE]\n\n',
      ),
  )
  vi.stubGlobal('fetch', fetch)
  return completionText(
    createInferenceClient(input),
    {
      model: input.model,
      response_format: { type: 'json_object' },
      messages: [{ role: 'user', content: 'source fixture' }],
    },
    input,
    'Draft · attempt 1',
  )
}
afterEach(() => {
  vi.unstubAllGlobals()
  vi.unstubAllEnvs()
  vi.useRealTimers()
})
it.each(['assistStream', 'draftEventsStream'] as const)(
  'routes nested completions to %s outside the saved task result',
  async (endpoint) => {
    vi.stubEnv('CL_PROMPT_INSPECTORS', 'alice')
    const tasks = {
      async run() {
        const { content } = await completion()
        return { success: true, notes: [content] }
      },
    }
    const api = createAIHandlers({} as never, undefined, async () => 'alice', undefined, tasks as never)
    const body = { prompt: 'test', context: { journeyThread: { messageId: 'turn-a' } }, surface: 'analysis' }
    const lines: string[] = []
    const reply = { raw: { writeHead: vi.fn(), write: (line: string) => lines.push(line), end: vi.fn() } }
    for (const optIn of ['1', '0']) {
      lines.length = 0
      await api[endpoint](
        { body, headers: { 'x-cl-live-model': optIn, 'x-cl-prompt-inspection': '1' } } as never,
        reply as never,
      )
      const sent = JSON.parse(vi.mocked(fetch).mock.calls[0]![1]!.body as string)
      if (optIn === '1') {
        expect(sent.response_format).toBeUndefined()
        expect(sent.messages[0].content).toContain('exactly one JSON object')
      } else expect(sent.response_format).toEqual({ type: 'json_object' })
      const events = lines.map((line) => JSON.parse(line.slice(6)))
      const trace = events
        .filter((e) => e.type === 'thinking')
        .map((e) => e.text)
        .join('')
      expect(events.at(-1)).toEqual({ type: 'done', result: { success: true, notes: ['{"ok":true}'] } })
      expect(trace.match(/private-fragment/g)?.length ?? 0).toBe(optIn === '1' ? 1 : 0)
      if (optIn === '1') expect(trace).toContain('turn-a')
      expect(events.some((e) => e.type === 'prompt_inspection')).toBe(optIn === '1')
      expect(lines.join('')).not.toContain('secret-header')
    }
  },
)
it('keeps simultaneous attempts isolated, reports missing reasoning, and honors the local output switch', async () => {
  const streams = ['', '']
  await Promise.all(
    streams.map((_, i) =>
      withInferenceDiagnostics(
        {
          onLocalModelOutput: (text) => {
            streams[i] += text
          },
        },
        'turn-' + i,
        () => completion(i ? '' : 'first-only'),
      ),
    ),
  )
  expect(streams[0]).toContain('first-only')
  expect(streams[1]).not.toContain('first-only')
  expect(streams[1]).toContain('No reasoning stream')
  const output = vi.fn()
  await withInferenceDiagnostics({ onLocalModelOutput: output }, 'disabled', () => completion('disabled', false))
  expect(output).not.toHaveBeenCalled()
})
it('retains retries locally for the job owner and expires them together', async () => {
  vi.useFakeTimers()
  const jobs = new JobDiagnostics()
  for (const n of [1, 2]) {
    await jobs.run('alice', 'one', n, ['source'], () => {
      expect(jobs.get('alice', 'one')?.expiry).toBeUndefined()
      return completion()
    })
  }
  expect(jobs.get('bob', 'one')).toBeUndefined()
  expect(jobs.get('alice', 'one')?.output).toContain('Job one · attempt 2')
  expect(jobs.get('alice', 'one')?.output).toContain('Job one · attempt 1')
  vi.advanceTimersByTime(20 * 60_000)
  expect(jobs.get('alice', 'one')).toBeUndefined()
})

it('delivers the first diagnostic chunk before the answer exists without changing the original request', async () => {
  const transcript: string[] = []
  const request = {
    model: config.model,
    messages: [{ role: 'system' as const, content: 'Original instructions' }],
    response_format: { type: 'json_object' as const },
  }
  const client = {
    complete: vi.fn(),
    async *completeStream() {
      yield { id: '1', choices: [{ index: 0, delta: { reasoning: 'first token' }, finish_reason: null }] }
      expect(transcript.join('')).toContain('first token')
      expect(transcript.join('')).not.toContain('Response')
      yield { id: '2', choices: [{ index: 0, delta: { content: '{}' }, finish_reason: 'stop' as const }] }
    },
  }
  const result = await withInferenceDiagnostics(
    { onLocalModelOutput: (text) => transcript.push(text) },
    'test',
    () => completionText(client, request, config, 'draft'),
  )
  expect(request.messages[0]?.content).toBe('Original instructions')
  expect(request.response_format.type).toBe('json_object')
  expect(result.content).toBe('{}')
})

it.each(['openai','openai-compatible'] as const)('supports %s text-only JSON and generic model diagnostics', async provider=>{
  const input={provider,baseUrl:'http://localhost:9999',model:'test-model',liveModelOutput:true,supportsJsonObject:false}
  const fetch=vi.fn(async()=>new Response('data: '+JSON.stringify({choices:[{delta:{content:'{"ok":true}'},finish_reason:'stop'}]})+'\n\ndata: [DONE]\n\n'))
  vi.stubGlobal('fetch',fetch)
  const output=vi.fn()
  const response=await withInferenceDiagnostics({onLocalModelOutput:output},'Check',()=>completionText(createInferenceClient(input),{model:input.model,response_format:{type:'json_object'},messages:[{role:'user',content:'test'}]},input,'Draft'))
  expect(response.content).toBe('{"ok":true}')
  expect(JSON.parse(vi.mocked(globalThis.fetch).mock.calls[0]![1]!.body as string)).not.toHaveProperty('response_format')
  expect(output).toHaveBeenCalledWith(expect.stringContaining('test-model'))
})
