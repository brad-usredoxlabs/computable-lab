import { expect, test, type Page } from '@playwright/test'

// Use the real registry and routed app with an isolated project. Never persist
// fixture conversations, workspace changes or proposals to the running server.
const study = 'STU-NAV-MATRIX'
const project = '/project/' + study
const routes: Record<string,string> = {
  'labware-create':'/lab/labware/new', 'formulation-create':'/lab/formulations/new',
  find:'/find', analysis:'/analysis', knowledge:'/literature',
  'material-acquisition':'/ingestion/materials', ingestion:'/ingestion?studyId='+study,
  'paper-intake':'/literature/paper-intake?studyId='+study,
  'sequence-library':'/sequences/library?project='+study,
  sequences:'/sequences', 'equipment-create':'/record/new/equipment',
}
const missing = ['gc-analysis','gc-review','run-plan','run-design','run-execute','results',
  'protocol-workbench','protocol-review','oligo-comparison','oligo-intake','record-create',
  'protocol-handoff','sequence-regions','primer-design','sequence-specificity']

async function openChat(page:Page) {
  const turns: {prompt:string;surface:string;context:Record<string,unknown>}[] = []
  const errors:string[] = []
  page.on('pageerror', error => errors.push(error.message))
  await page.addInitScript(scope => sessionStorage.setItem('cl.ai-active-conversation',
    JSON.stringify({endpoint:'browser',scope})),study)
  await page.route('**/api/**', async route => {
    const request = route.request()
    const path = new URL(request.url()).pathname
    if (path === '/api/session') return route.fulfill({json:{session:null}})
    if (path === '/api/records/'+study && request.method() === 'GET') return route.fulfill({json:{
      record:{recordId:study,schemaId:'https://computable-lab.com/schema/computable-lab/study.schema.yaml',
        meta:{contentSha:'v1'},payload:{recordId:study,title:'Navigation project',kind:'study'}},
    }})
    if (path.includes('/ai/threads/')) return route.fulfill({json:{threads:[],messages:[],capabilities:{projectPlanning:true}}})
    if (path.includes('/agent/chat-tasks')) return route.fulfill({json:{view:null}})
    if (path.endsWith('/stream')) {
      turns.push(request.postDataJSON())
      const done = {type:'done',result:{success:true,events:[],notes:['Navigation response']}}
      return route.fulfill({contentType:'text/event-stream',body:'data: '+JSON.stringify(done)+'\n\n'})
    }
    if (path.endsWith('/drafts/compile')) return route.fulfill({json:{
      draftId:'NAV-1',revision:1,reviewHash:'a'.repeat(64),canAccept:true,diagnostics:[],
      result:{summary:'Review navigation',sessionDocument:{tabs:[],activeTabId:null}},
    }})
    // The editor projection is a read-only POST for an empty form.
    if (request.method() === 'GET' || path.endsWith('/editor-draft')) return route.continue()
    return route.fulfill({json:{}})
  })
  const registry = page.waitForResponse(r => new URL(r.url()).pathname === '/api/surfaces')
  await page.goto(project,{waitUntil:'domcontentloaded'})
  const {surfaces} = await (await registry).json()
  const labels = new Map<string,string>(surfaces.map((s:{id:string;label:string}) => [s.id,s.label]))
  expect(surfaces.map((s:{id:string}) => s.id).sort()).toEqual(
    [...Object.keys(routes),...missing,'project','sequence-alignment'].sort())
  const input = page.getByRole('textbox',{name:'Message',exact:true}).first()
  await expect(input).toBeEnabled({timeout:15000})
  async function send(prompt:string) {
    await input.fill(prompt)
    await page.getByRole('button',{name:'Send',exact:true}).first().click()
  }
  return {send, turns, errors, input, labels}
}

for (const [id, path] of Object.entries(routes)) {
  test('open '+id+' without inference', async ({page}) => {
    const {send,turns,errors} = await openChat(page)
    await send(id === 'ingestion' ? 'Open source intake' : 'Open '+id)
    const target = new URL(path,page.url())
    await page.waitForURL(url => url.pathname === target.pathname &&
      Array.from(target.searchParams).every(([key,value]) => url.searchParams.get(key) === value))
    await expect(page.getByRole('textbox',{name:'Message',exact:true}).first()).toBeVisible()
    expect(errors).toEqual([])
    expect(turns).toEqual([])
  })
}

test('missing targets stay in the project and ask locally', async ({page}) => {
  const {send, turns, errors, labels} = await openChat(page)
  for (const id of missing) {
    await test.step(id, async () => {
      await send('Open '+id)
      await expect(page.getByTestId('honest-wall').last()).toContainText("should I use for "+labels.get(id)+"?")
      expect(new URL(page.url()).pathname).toBe(project)
    })
  }
  expect(errors).toEqual([])
  expect(turns).toEqual([])
})

test('sequence alignment requires review before leaving the project', async ({page}) => {
  const {send,turns} = await openChat(page)
  const compile = page.waitForRequest(r => r.url().endsWith('/drafts/compile'))
  await send('Open sequence alignment')
  expect((await compile).postDataJSON().intent.tabs.at(-1)).toMatchObject({
    surface:'sequence-alignment',target:{recordId:study},
  })
  await expect(page.getByText('Review navigation',{exact:true}).first()).toBeVisible()
  expect(new URL(page.url()).pathname).toBe(project)
  expect(turns).toEqual([])
})

for (const [prompt, work, surface, path] of [
  ['Review the plate layout.', 'Review the plate layout.', 'event-editor', project],
  ['Take me to the sequence library and summarize my collection.', 'summarize my collection.', 'sequences', '/sequences/library'],
  ['Find papers about microscopy.', 'Find papers about microscopy.', 'literature', '/literature/paper-intake'],
  ['Open materials and summarize this page.', 'summarize this page.', 'analysis', '/ingestion/materials'],
  ['Open equipment registration and summarize this page.', 'summarize this page.', 'analysis', '/record/new/equipment'],
] as const) {
  test('deliver once in the destination for '+prompt, async ({page}) => {
    const {send,turns,errors} = await openChat(page)
    await send(prompt)
    await expect.poll(() => turns.length,{timeout:17000}).toBe(1)
    expect(turns[0]).toMatchObject({prompt:work,surface})
    const context = turns[0]!.context
    expect(context.journeyThread).toMatchObject({originRoute:expect.stringContaining(path)})
    if (surface === 'event-editor') expect(context.activeTabKind).toBe('deck')
    if (surface === 'sequences') expect(context.studyId).toBe(study)
    if (path === '/record/new/equipment') expect(context.nodeType).toBe('equipment')
    await expect(page.getByText('Navigation response',{exact:true}).first()).toBeVisible()
    expect(turns).toHaveLength(1)
    expect(errors).toEqual([])
  })
}

test('leaving during thread hydration recovers the unsent work without replaying it', async ({page}) => {
  const {send,turns,input} = await openChat(page)
  let release!: () => void
  const pending = new Promise<void>(resolve => { release = resolve })
  await page.route('**/api/ai/threads/sequences', async route => {
    await pending
    await route.fallback()
  })
  const hydration = page.waitForRequest('**/api/ai/threads/sequences')
  try {
    await send('Open sequence library and describe this view.')
    await hydration
    await page.goBack()
    await expect(page).toHaveURL(url => url.pathname === project)
    await expect(input).toHaveValue('describe this view.')
  } finally {
    release()
  }
  await expect(input).toBeEnabled()
  expect(turns).toEqual([])
})
