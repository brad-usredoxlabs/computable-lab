import {expect,test,type BrowserContext} from '@playwright/test'
import {execFileSync} from 'node:child_process'
import {dirname,join} from 'node:path'
import {writeFileSync} from 'node:fs'
test('publishes a controller-owned method, restores its review on a phone and explicitly instantiates a fresh run',async({browser,request,baseURL})=>{
 test.setTimeout(360000)
 const root=process.env.CC08C_DATA_ROOT!,service=process.env.CC08C_SERVICE!,suffix=Date.now().toString(36).toUpperCase()
 expect(root).toMatch(/computable-(5174|5193)\/preview-data\/worktrees\/main$/);expect(service).toMatch(/^computable-(5174|5193)-api.service$/)
 const output=execFileSync(process.execPath,[process.env.CC08_TSX!,join(dirname(test.info().file),'fixtures/seed-protocol-library.mts'),JSON.stringify({root,suffix})],{encoding:'utf8',timeout:90000,cwd:join(dirname(test.info().file),'../..')})
 const fixture=JSON.parse(output.trim().split('\n').at(-1)!),{actor,runId,graphId,freshRunId,freshGraphId,methodId}=fixture,headers={'x-user-id':actor},contexts:BrowserContext[]=[]
 writeFileSync(test.info().outputPath('fixture.json'),JSON.stringify(fixture,null,2))
 const get=async(path:string)=>{const r=await request.get('/api/'+path,{headers});expect(r.ok(),await r.text()).toBe(true);return r.json()}
 const health=async()=>expect.poll(async()=>{try{return(await request.get('/api/health')).status()}catch{return 0}},{timeout:90000}).toBe(200)
 const restart=async()=>{execFileSync('systemctl',['--user','restart',service],{timeout:30000});await health()}
 const device=async(width:number)=>{const c=await browser.newContext({baseURL,viewport:{width,height:900},isMobile:width<500,hasTouch:width<500,extraHTTPHeaders:headers});contexts.push(c);await c.addInitScript(actor=>{localStorage.setItem('cl.currentUserId',actor);localStorage.setItem('ai-panel-open','true')},actor);const page=await c.newPage();page.setDefaultTimeout(25000);return page}
 try{
  await restart()
  const protectedIds=[runId,graphId,fixture.sourceId,fixture.sourceGraphId,methodId],before=await Promise.all(protectedIds.map(async id=>(await get('records/'+id)).record.payload))
  const session=await request.put('/api/session',{headers,data:{tabs:[{kind:'run',runId,title:'CC08C',activeProtocolId:methodId,conversation:{endpoint:'event-editor',scope:runId,threadId:fixture.threadId}}],activeTabId:'run:'+runId,route:'/runs/'+runId}});expect(session.ok(),await session.text()).toBe(true)
  const page=await device(1440);await page.goto('/runs/'+runId)
  const panel=page.getByTestId('protocol-library-surface');await expect(panel).toBeVisible({timeout:60000});await expect(panel.getByTestId('workstate-card-accept')).toBeEnabled({timeout:60000})
  await expect(panel.getByLabel('Library method name')).toHaveValue(fixture.intent.title)
  const drafts=await get('records?kind=form-draft'),draft=drafts.records.find((r:any)=>r.payload.input.adapter==='protocol-publication');expect(draft).toBeTruthy()
  const identity={draftId:draft.recordId,revision:draft.payload.revision,reviewHash:draft.payload.compiled.reviewHash};expect((await get('protocol-library')).methods).toEqual([])
  await expect.poll(async()=>JSON.stringify((await get('session')).session?.tabs)).toContain(identity.draftId)
  console.log('CC08C: native publication review ready',identity.draftId)
  await restart()
  const phone=await device(390);await phone.goto('/runs/'+runId);await expect(phone.getByTestId('harness-chat-pane')).toHaveCount(1)
  await phone.getByRole('button',{name:'Hide panel',exact:true}).tap({timeout:60000})
  const mobile=phone.getByTestId('protocol-library-surface');await expect(mobile).toBeVisible({timeout:60000});await expect(mobile.getByTestId('workstate-card-accept')).toBeEnabled({timeout:60000})
  expect((await get('drafts/'+identity.draftId)).compiled.reviewHash).toBe(identity.reviewHash)
  await expect(mobile.getByLabel('Library method name')).toHaveValue(fixture.intent.title);const review=mobile.getByRole('button',{name:'Accept publication',exact:true});await review.scrollIntoViewIfNeeded();await expect(review).toBeInViewport()
  await mobile.screenshot({path:test.info().outputPath('phone-publication.png')})
  // Simulate a response lost after the authoritative Accept has completed.
  let dropped=false
  await phone.route('**/api/drafts/accept',async route=>{if(!dropped){dropped=true;await route.fetch({timeout:90000});await route.abort('connectionfailed')}else await route.continue()})
  await mobile.getByRole('button',{name:'Accept publication',exact:true}).tap()
  await expect.poll(async()=>(await get('drafts/'+identity.draftId)).status,{timeout:60000}).toBe('accepted')
  await phone.reload();await expect(phone.getByTestId('protocol-library-surface').getByTestId('workstate-card-applied')).toBeVisible({timeout:60000})
  const library=await get('protocol-library');expect(library.methods).toHaveLength(1);const published=library.methods[0]
  const version=await get(`protocol-library/${published.methodId}?revisionId=${published.revisionRef.id}`);expect(JSON.stringify(version.graphs)).not.toContain('origin-plate')
  expect(await Promise.all(protectedIds.map(async id=>(await get('records/'+id)).record.payload))).toEqual(before)
  console.log('CC08C: phone publication accepted; original source and run unchanged');await phone.context().close()
  // A later mutable graph head must not replace the published graph pin.
  const sourceGraph=(await get('records/'+fixture.sourceGraphId)).record
  const head=await request.put('/api/records/'+fixture.sourceGraphId,{headers,data:{payload:{...sourceGraph.payload,name:'Later private source head'}}});expect(head.ok(),await head.text()).toBe(true)
  await page.goto('/runs/'+freshRunId+'?protocol='+fixture.freshLeadId);await expect(page.getByRole('button',{name:'Reusable methods',exact:true})).toBeVisible({timeout:60000});await page.getByRole('button',{name:'Reusable methods',exact:true}).click()
  const use=page.getByTestId('protocol-library-surface');await use.getByLabel('Method action').selectOption('instantiate-method');await use.getByLabel('Published method',{exact:true}).selectOption(published.methodId)
  const initialRun=(await get('records/'+freshRunId)).record.payload,initialGraph=(await get('records/'+freshGraphId)).record.payload
  await use.getByRole('button',{name:'Review attachment',exact:true}).click();await expect(use.getByTestId('workstate-card-accept')).toBeEnabled();await use.getByTestId('workstate-card-accept').click()
  await expect(use.getByTestId('workstate-card-applied')).toBeVisible();const attached=(await get('records/'+freshRunId)).record.payload
  expect(attached.methodEventGraphId).toBe(freshGraphId);expect(attached.localProtocolRefs[0]).toEqual(initialRun.localProtocolRefs[0]);expect((await get('records/'+freshGraphId)).record.payload).toEqual(initialGraph)
  await use.getByLabel('Bind sample-plate',{exact:true}).selectOption('fresh-plate');await use.getByLabel('Value for dose',{exact:true}).fill('25')
  await use.getByRole('button',{name:'Review plan',exact:true}).click();await expect(use.getByTestId('workstate-card-accept')).toBeEnabled();expect((await get('records/'+freshGraphId)).record.payload.events).toEqual([])
  await use.getByTestId('workstate-card-accept').click();await expect(use.getByTestId('workstate-card-applied')).toBeVisible()
  const graph=(await get('records/'+freshGraphId)).record.payload;expect(graph.events).toHaveLength(1);expect(graph.events[0].details.labwareId).toBe('fresh-plate');expect(graph.events[0].details.volume.value).toBe(25);expect(graph.methodInstances).toHaveLength(1)
  expect((await get('records/'+freshRunId)).record.payload).toEqual(attached)
  await use.getByRole('button',{name:'Back to deck',exact:true}).click();await expect(page.locator('.tile__name',{hasText:'fresh-plate'})).toBeVisible()
  await expect.poll(async()=>JSON.stringify((await get('session')).session?.tabs)).toContain('\"open\":false');await page.goto('/runs/'+freshRunId+'?protocol='+published.methodId);await page.getByRole('button',{name:'Inspect protocol steps',exact:true}).click({timeout:60000})
  await expect(page.getByTestId('protocol-replay-controls')).toContainText('Add buffer');await page.locator('.tile').filter({has:page.locator('.tile__name',{hasText:'fresh-plate'})}).click()
  await page.getByRole('button',{name:'Inspect A1',exact:true}).focus();await expect(page.getByRole('tooltip')).toContainText('25')
  await page.screenshot({path:test.info().outputPath('instantiated-plan.png')})
  writeFileSync(test.info().outputPath('native-proof.json'),JSON.stringify({identity,published,attached,graph},null,2));console.log('CC08C: fresh run instantiated exact pin, bound plate and dose 25; inspection confirmed')
 }finally{for(const c of contexts){for(const page of c.pages()){await test.info().attach('last-page',{body:await page.locator('body').innerText().catch(()=>''),contentType:'text/plain'});await page.screenshot({path:test.info().outputPath('last-'+contexts.indexOf(c)+'.png')}).catch(()=>{})}await c.close()}}
})
