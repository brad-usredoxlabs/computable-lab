import { withReadActor } from '../security/SourceReadService.js'
import { it, expect, vi } from 'vitest'
import { mkdtemp, mkdir, writeFile, symlink, rm } from 'node:fs/promises'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { fileURLToPath } from 'node:url'
import { syntheticPdf } from '../benchmark/syntheticManual.js'
import { LOCAL_ADMIN_USER_ID } from '../security/LocalIdentityService.js'

it('indexes a manually uploaded PDF in an isolated library without running protocol intake', async () => {
  const root = await mkdtemp(join(tmpdir(), 'cl-source-startup-'))
  let app: any, ctx: any
  try {
    await mkdir(join(root, 'records'))
    await symlink(fileURLToPath(new URL('../../../schema', import.meta.url)), join(root, 'schema'))
    await writeFile(
      join(root, 'config.yaml'),
      JSON.stringify({
        server: { dataDir: join(root, 'data'), workspaceDir: join(root, 'workspaces') },
        repositories: [
          {
            id: 'main',
            mode: 'embedded-git',
            default: true,
            git: { url: '', branch: 'main', auth: { type: 'none' } },
          },
        ],
        provenanceRetrieval: { stage: 'workflow-read-only', featureVersion: 'sources-v1' },
        graphQueries: { stage: 'gc-read-only', featureVersion: 'graph-queries-v2' },
      }),
    )
    vi.stubEnv('CONFIG_PATH', join(root, 'config.yaml'))
    vi.stubEnv('AI_THREADS_ROOT', join(root, 'threads'))
    vi.stubEnv('JSONLD_INDEX_PATH', join(root, 'jsonld.sqlite'))
    vi.stubEnv('GRAPH_INDEX_PATH', join(root, 'graph.sqlite'))
    const { initializeApp, createServer } = await import('../server.js')
    ctx = await initializeApp(root)
    expect(ctx.actionProvenance).toBeDefined()
    expect(ctx.sourceRetrieval.historical).toBeDefined()
    expect(ctx.dataDir.startsWith(root)).toBe(true)
    app = await createServer(ctx, { logLevel: 'silent', host: '127.0.0.1', port: 0 })
    await app.ready()
    const health = await app.inject('/api/health')
    expect(health.statusCode, health.body).toBe(200)
    const actor = LOCAL_ADMIN_USER_ID
    expect(await ctx.store.get(actor)).toBeTruthy()
    const headers = { 'x-user-id': actor }
    const upload = await app.inject({
      method: 'POST',
      url: '/api/documents/uploads',
      headers: {
        ...headers,
        'content-type': 'application/octet-stream',
        'x-upload-id': 'test-abcdefghijklmnop',
        'x-file-name': 'ferry.pdf',
      },
      payload: syntheticPdf(),
    })
    expect(upload.statusCode, upload.body).toBe(202)
    await vi.waitFor(
      async () => {
        const response = await app.inject({ url: '/api/documents/library', headers })
        expect(response.statusCode, response.body).toBe(200)
        const library = response.json()
        expect(library.jobs[0]).toMatchObject({ state: 'saved' })
        expect(library.records).toContainEqual(
          expect.objectContaining({ recordId: library.jobs[0].recordId, title: 'ferry.pdf', state: 'ready' }),
        )
      },
      { timeout: 20000, interval: 500 },
    )
    const result = await withReadActor({ userId: actor }, async () =>
      ctx.sourceRetrieval.search({ query: 'Vehicles' }),
    )
    expect(result.hits).toContainEqual(
      expect.objectContaining({
        citation: expect.objectContaining({
          excerpt: expect.stringContaining('08:45'),
          locator: expect.objectContaining({
            anchor: expect.objectContaining({ kind: 'page', pageNumber: 2 }),
          }),
        }),
      }),
    )
    const second = await app.inject({
      method: 'POST',
      url: '/api/documents/uploads',
      headers: {
        ...headers,
        'content-type': 'application/octet-stream',
        'x-upload-id': 'another-unique-12345',
        'x-file-name': 'guide.txt',
      },
      payload: Buffer.from('Aerial photography and mountain landscapes. Research question.'),
    })
    expect(second.statusCode, second.body).toBe(202)
    await vi.waitFor(
      async () => {
        const library = (await app.inject({ url: '/api/documents/library', headers })).json()
        expect(library.records.filter((r: any) => r.state === 'ready')).toHaveLength(2)
      },
      { timeout: 20000, interval: 500 },
    )
    const { ChatTaskService } = await import('../agent-runtime/ChatTaskService.js')
    const { buildVolatileContextMessage } = await import('../ai/systemPrompt.js')
    const service = new ChatTaskService(ctx, join(root, 'threads'))
    const messages: string[] = []
    const binding = { endpoint: 'browser' as const, threadId: 'library-test-1', scope: 'add-source' }
    for (const [i, prompt] of [
      'Can you see the ferry manual?',
      'What does it say about vehicles?',
      'Can  you see how to do aerial photography?',
      'How many documents are in the library?',
      'Find zeppelins',
    ].entries()) {
      const context = {
        labwares: [],
        eventSummary: '',
        vocabPackId: 'general',
        availableVerbs: [],
        journeyThread: {
          ...binding,
          messageId: 'msg-0000000000-' + i,
          originRoute: '/ingestion/vendor-pdf',
          messageMetadata: {},
        },
      }
      const answer = await service.run(
        actor,
        prompt,
        'ingestion',
        context,
        async (_emit, _instruction, effective) => {
          messages.push(buildVolatileContextMessage(effective!) ?? '')
          return { success: true, notes: ['Read saved document'] }
        },
        () => {},
      )
      expect(answer.success).toBe(true)
      if (i === 3) expect(answer.notes?.[0]).toContain('2 saved documents. 2 searchable')
      if (i >= 3) expect(answer.sourceCitations ?? []).toHaveLength(0)
      if (i === 2) expect(answer.sourceCitations?.length).toBeGreaterThan(0)
    }
    expect(messages[0]).toContain('ferry.pdf')
    expect(messages[1]).toContain('08:45')
    expect(messages[1]).toContain('"page":2')
    expect(messages[2]).toContain('guide.txt')
    expect(messages[2]).toContain('mountain landscapes')
    expect(messages[2]).not.toContain('ferry.pdf')
    expect(messages).toHaveLength(4)
    expect(messages[3]).toContain('"documents":[]')
    const { create } = await import('../contracts/recordHarness.js')
    const studyId = 'STU-archive'
    const study = await create(ctx, 'study', {
      kind: 'study',
      recordId: studyId,
      shortSlug: 'archive',
      title: 'Archive',
      inquiry: [
        {
          id: 'q',
          type: 'question',
          text: 'Why do the clocks differ?',
          recordedAt: '2026-12-20T10:00:00Z',
          recordedBy: actor,
        },
      ],
    })
    await ctx.authorizationService.ensureOwnerPolicy(study, actor)
    const project = { ...binding, scope: studyId, threadId: 'project-library-test' }
    const fresh = { ...project, threadId: 'fresh-workspace-chat' }
    const route = '/lab/labware/new'
    const workspace = {
      labwares: [],
      availableVerbs: [],
      eventSummary: '',
      route,
      candidate: 'Unrelated product',
      journeyThread: { ...fresh, messageId: 'fresh-first', originRoute: route + '?journeyMap=older-task' },
    }
    for (const [index, observation] of [{route}, {activeTabKind:'settings'}, {}].entries()) {
      const thread = {...fresh, threadId: index ? 'independent-'+index : fresh.threadId}
      const emit = vi.fn()
      let supplied = ''
      const { documentEvidence } = await import('../ai/DocumentEvidence.js')
      const first = await service.run(
        actor,
        'What is the departure time for vehicles?',
        'analysis',
        {labwares:[],availableVerbs:[],eventSummary:'',...observation,
          journeyThread:{...workspace.journeyThread,...thread,originRoute:[route+'?journeyMap=old','/settings','/'][index]!}},
        async (_emit, _instruction, effective) => {
          supplied = effective![documentEvidence]!.documents.flatMap(d => d.passages).find(p => p.page === 2)!.excerpt
          expect(buildVolatileContextMessage(effective!)).toContain('08:45')
          expect(buildVolatileContextMessage(effective!)).toContain('Why do the clocks differ?')
          return { success: true, notes: ['Workspace discussion'] }
        },
        emit,
      )
      expect(emit).toHaveBeenCalledWith({ type: 'status', message: 'Searching saved documents…' })
      expect(first.sourceCitations?.some((c) => c.locator.anchor.pageNumber === 2)).toBe(true)
      const ref = first.sourceCitations!.find(c => c.locator.anchor.pageNumber === 2)!
      expect(ref.libraryPassage).toEqual({title: 'ferry.pdf', length: supplied.length})
      expect(ref).not.toHaveProperty('excerpt')
      const saved = (await service.attach(actor, thread))?.state.tasks[0]?.chatTurn
      expect(saved?.delivery?.result.sourceCitations).toContainEqual(ref)
      const read = await app.inject({method:'POST', url:'/api/sources/read', headers,
        payload:{locator:ref.locator, length:ref.libraryPassage!.length}})
      expect(read.json().excerpt).toEqual(supplied)
      const pins = saved?.sources
      expect(pins?.map((s) => s.recordId)).toEqual([studyId, expect.stringMatching(/^VPDF-/)])
    }
    const compound = await service.run(
      actor,
      'Can you navigate to the route view and show North Pier? Here are the assumptions: manual bench and photography.',
      'analysis',
      {
        ...workspace,
        journeyThread: {
          ...workspace.journeyThread,
          threadId: 'another-fresh-thread',
          messageId: 'next-first',
        },
      },
      async (_emit, _instruction, effective) => {
        const message = buildVolatileContextMessage(effective!) ?? ''
        expect(message).toContain('North Pier')
        expect(message).not.toContain('mountain landscapes')
        return { success: true, notes: ['Route discussion'] }
      },
      vi.fn(),
    )
    expect(compound.sourceCitations?.length).toBeGreaterThan(0)
    const projectMessages: string[] = []
    for (const [i, prompt] of [
      'Can you see the ferry manual?',
      'What does it say about vehicles?',
      'Tell me about aerial photography',
      'How many documents are in the library?',
      'What is our research question?',
    ].entries()) {
      const result = await service.run(
        actor,
        prompt,
        'analysis',
        {
          labwares: [],
          availableVerbs: [],
          eventSummary: '',
          studyId,
          recordId: studyId,
          activeTabKind: 'project-details',
          journeyThread: {
            ...project,
            messageId: 'msg-archive-test-' + i,
            originRoute: '/project/' + studyId,
            messageMetadata: {},
          },
        },
        async (_emit, _instruction, effective) => {
          projectMessages.push(buildVolatileContextMessage(effective!) ?? '')
          return { success: true, notes: ['Project discussion'] }
        },
        () => {},
      )
      expect(result.success).toBe(true)
      if (i === 3) expect(result.notes?.[0]).toContain('2 saved documents')
      if (i >= 3) expect(result.sourceCitations ?? []).toHaveLength(0)
      if (i === 1) expect(result.sourceCitations?.some((c) => c.locator.anchor.pageNumber === 2)).toBe(true)
      if (i === 2) {
        const snapshot = await service.attach(actor, project)
        const pins = snapshot?.state.tasks.at(-1)?.chatTurn?.sources.map((s) => s.recordId)
        expect(pins).toHaveLength(2)
        expect(pins).toContain(studyId)
        expect(pins).toContainEqual(expect.stringMatching(/^VPDF-/))
      }
    }
    expect(projectMessages).toHaveLength(4)
    for (const message of projectMessages) expect(message).toContain('Why do the clocks differ?')
    expect(projectMessages[1]).toContain('08:45')
    expect(projectMessages[2]).toContain('mountain landscapes')
    expect(projectMessages[2]).not.toContain('ferry.pdf')
    expect(projectMessages[3]).not.toContain('SAVED DOCUMENT LIBRARY')
  } finally {
    await app?.close()
    vi.unstubAllEnvs()
    await rm(root, { recursive: true, force: true })
  }
}, 90000)
