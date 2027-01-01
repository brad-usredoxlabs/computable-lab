import {expect,test,type BrowserContext} from '@playwright/test'
import {execFileSync} from 'node:child_process'
import {dirname,join} from 'node:path'
import {writeFileSync} from 'node:fs'
test('saved method replay is scoped, cumulative, read only and restored on a phone',async({browser,request,baseURL})=>{
 test.setTimeout(360000)
 const root=process.env.CC08B_DATA_ROOT!,service=process.env.CC08B_SERVICE!,suffix=Date.now().toString(36).toUpperCase()
 expect(root).toMatch(/computable-(5174|5193)\/preview-data\/worktrees\/main$/);expect(service).toMatch(/^computable-(5174|5193)-api.service$/)
 const output=execFileSync(process.execPath,[process.env.CC08_TSX!,join(dirname(test.info().file),'fixtures/seed-protocol-inspection.mts'),JSON.stringify({root,suffix})],{encoding:'utf8',timeout:90000})
 const fixture=JSON.parse(output.trim().split('\n').at(-1)!),{actor,runId,graphId,methods}=fixture,headers={'x-user-id':actor},contexts:BrowserContext[]=[],writes:string[]=[]
 writeFileSync(test.info().outputPath('fixture.json'),JSON.stringify(fixture,null,2))
 execFileSync('systemctl',['--user','restart',service],{timeout:30000})
 const get=async(path:string)=>{const r=await request.get('/api/'+path,{headers});expect(r.ok(),await r.text()).toBe(true);return r.json()}
 const device=async(width:number)=>{const c=await browser.newContext({baseURL,viewport:{width,height:900},isMobile:width<500,hasTouch:width<500,extraHTTPHeaders:headers});contexts.push(c);await c.addInitScript(actor=>{localStorage.setItem('cl.currentUserId',actor);localStorage.setItem('ai-panel-open','true')},actor);const page=await c.newPage();page.setDefaultTimeout(25000);page.on('request',r=>{if(!['GET','HEAD','OPTIONS'].includes(r.method())&&/\/api\/(records|execution|hardware)/.test(r.url()))writes.push(r.method()+' '+r.url())});return page}
 try{
  await expect.poll(async()=>{try{return(await request.get('/api/health')).status()}catch{return 0}},{timeout:90000}).toBe(200)
  const protectedIds=[runId,graphId,...methods.flatMap((m:any)=>[m.id,m.sourceId])],before=await Promise.all(protectedIds.map(async(id:string)=>(await get('records/'+id)).record))
  const first=await get(`runs/${runId}/protocol-view?protocolId=${methods[0].id}`),second=await get(`runs/${runId}/protocol-view?protocolId=${methods[1].id}`)
  expect(first.inspection.steps.map((s:any)=>s.status)).toEqual(['reviewed','reviewed','reviewed','reviewed','reviewed','documentation-only','needs-realization']);expect(first.inspection.scopeKey).not.toBe(second.inspection.scopeKey)
  expect(first.inspection.steps[0].graph.events[0].eventId).not.toBe(second.inspection.steps[0].graph.events[0].eventId)
  await request.put('/api/session',{headers,data:{tabs:[{kind:'run',runId,title:'CC08B',activeProtocolId:methods[0].id,conversation:{endpoint:'event-editor',scope:runId,threadId:'cc08b-'+suffix}}],activeTabId:'run:'+runId,route:'/runs/'+runId}})
  const page=await device(1440);await page.goto('/runs/'+runId)
  await expect(page.getByRole('textbox',{name:'Message',exact:true})).toBeEnabled({timeout:60000});console.log('CC08B: run hydrated')
  // The native controller restores its unaccepted, deterministic model result.
  // No scientific read, writer, review or controller endpoint is intercepted.
  await page.getByRole('button',{name:'Inspect protocol steps',exact:true}).click({timeout:30000})
  const controls=page.getByTestId('protocol-replay-controls');await expect(controls).toContainText('AI proposal remains pending',{timeout:30000})
  const select=page.getByLabel('Inspect protocol step',{exact:true});await select.selectOption('step-2')
  for(const name of ['plate1','target'])await expect(page.locator('.tile').filter({has:page.locator('.tile__name',{hasText:name})}).locator('[data-protocol-step-status="current"]')).toHaveCount(1)
  await select.selectOption('step-3')
  await page.locator('.tile').filter({has:page.locator('.tile__name',{hasText:'plate1'})}).click()
  await page.getByRole('button',{name:'Inspect A1',exact:true}).focus()
  const tooltip=page.getByRole('tooltip');await expect(tooltip).toContainText('Before step');await expect(tooltip).toContainText('150');await expect(tooltip).toContainText('125')
  await controls.getByRole('button',{name:'Before',exact:true}).click();await expect(controls.getByRole('button',{name:'Before',exact:true})).toHaveAttribute('aria-pressed','true')
  await expect.poll(async()=>JSON.stringify((await get('session')).session?.tabs)).toContain('"stepId":"step-3","boundary":"before"')
  execFileSync('systemctl',['--user','restart',service],{timeout:30000})
  await expect.poll(async()=>{try{return(await request.get('/api/health')).status()}catch{return 0}},{timeout:90000}).toBe(200)
  await page.reload();await expect(page.getByLabel('Inspect protocol step',{exact:true})).toHaveValue('step-3',{timeout:60000});await expect(page.getByRole('button',{name:'Before',exact:true})).toHaveAttribute('aria-pressed','true')
  await expect(page.getByTestId('protocol-replay-controls')).toContainText('AI proposal remains pending')
  const phone=await device(390);await phone.goto('/runs/'+runId);await expect(phone.getByLabel('Inspect protocol step',{exact:true})).toHaveValue('step-3',{timeout:60000})
  await expect(phone.getByRole('button',{name:'Before',exact:true})).toHaveAttribute('aria-pressed','true');await expect(phone.getByTestId('harness-chat-pane')).toHaveCount(1)
  await expect(phone.getByTestId('protocol-replay-controls')).toContainText('AI proposal remains pending')
  await phone.getByRole('button',{name:'Hide panel',exact:true}).tap()
  await phone.getByRole('button',{name:'After',exact:true}).tap();await phone.locator('.tile').filter({has:phone.locator('.tile__name',{hasText:'plate1'})}).tap()
  await phone.getByRole('button',{name:'Inspect A1',exact:true}).tap();await expect(phone.getByRole('tooltip')).toContainText('125');await phone.screenshot({path:test.info().outputPath('phone-step-inspection.png')})
  await phone.getByLabel('Inspect protocol step',{exact:true}).selectOption('step-5');await phone.getByRole('button',{name:'Inspect A1',exact:true}).tap();await expect(phone.getByRole('tooltip')).toContainText('400');await expect(phone.locator('.well-grid [data-protocol-step-status="current"]')).toHaveCount(96)
  await phone.getByLabel('Inspect protocol step',{exact:true}).selectOption('missing');await expect(phone.getByTestId('protocol-replay-controls')).toContainText('needs realization');await expect(phone.getByTestId('protocol-replay-controls')).toContainText('reviewed event realization')
  await page.goto('/runs/'+runId+'?protocol='+methods[1].id);await expect(page.getByRole('button',{name:'Inspect protocol steps',exact:true})).toBeVisible({timeout:60000});await expect(page.getByTestId('protocol-replay-controls')).toContainText('saved cursor belongs to an earlier method')
  await page.getByRole('button',{name:'Inspect protocol steps',exact:true}).click();await expect(page.getByLabel('Inspect protocol step',{exact:true})).toHaveValue('step-1');await expect(page.locator('.tile [data-protocol-step-status="current"]')).toHaveCount(1)
  expect(writes).toEqual([])
  const after=await Promise.all(protectedIds.map(async(id:string)=>(await get('records/'+id)).record));expect(after).toEqual(before)
  await test.info().attach('read-only-proof',{body:JSON.stringify({protectedIds,writes,scopes:[first.inspection.scopeKey,second.inspection.scopeKey]}),contentType:'application/json'})
 }finally{for(const c of contexts){for(const page of c.pages()){await test.info().attach('last-page',{body:await page.locator('body').innerText().catch(()=>''),contentType:'text/plain'});await page.screenshot({path:test.info().outputPath('last-'+contexts.indexOf(c)+'.png')}).catch(()=>{})}await c.close()}}
})
