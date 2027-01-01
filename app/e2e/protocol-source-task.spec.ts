import {readFileSync} from 'node:fs'
import {dirname,join} from 'node:path'
import {execFileSync} from 'node:child_process'
import {expect,test,type BrowserContext} from '@playwright/test'
/** Real chat, native compiled entry, source upload, extraction/drafting, and protocol-edit provider.
 * Discovery and workspace intent are controlled fixtures; an optional native-cache
 * fixture exercises reuse without source inference. AI draft revision remains live. */
test('protocol source review stays in its original conversation across desktop and phone',async({browser,request,baseURL})=>{
 test.setTimeout(360000)
 const suffix=Date.now().toString(36).toUpperCase(),actor='USR-CC07-'+suffix,runId='RUN-cc07-'+suffix,threadId='cc07-'+suffix,headers={'x-user-id':actor},ids:string[]=[],contexts:BrowserContext[]=[]
 const create=async(schema:string,payload:any,as=headers)=>{const r=await request.post('/api/records',{headers:as,data:{schemaId:`https://computable-lab.com/schema/computable-lab/${schema}.schema.yaml`,payload}});expect(r.ok(),await r.text()).toBe(true);ids.push(String(payload.recordId??payload.id))}
 const record=async(id:string)=>{const r=await request.get('/api/records/'+id,{headers});expect(r.ok(),await r.text()).toBe(true);return (await r.json()).record}
 const device=async(width:number,height:number)=>{const context=await browser.newContext({baseURL,extraHTTPHeaders:headers,viewport:{width,height},isMobile:width<500,hasTouch:width<500});contexts.push(context);await context.addInitScript(id=>{localStorage.setItem('cl.currentUserId',id);localStorage.setItem('ai-panel-open','true')},actor);const page=await context.newPage();page.on('response',async r=>{if(r.request().method()==='POST'&&r.url().endsWith('/api/drafts/compile')){const body=await r.json().catch(()=>({}));if(body.draftId)ids.push(body.draftId)}if(r.url().endsWith('/protocol-authoring')&&!r.ok())await test.info().attach('native-operation-error',{body:await r.text(),contentType:'text/plain'})});page.on('request',r=>{if(r.method()==='POST'&&r.url().endsWith('/protocol-authoring'))operations.push(r.postDataJSON().operation)});await page.route('**/api/vendors/graph-lemur/pdfs?*',route=>route.fulfill({json:{configured:true,items:[{title:'CC07 training source',url:'https://example.test/cc07-training.pdf',vendor:'Training fixture'}]}}));return page}
 let conversationId='';const operations:string[]=[];const sourceBytes=Buffer.concat([readFileSync(join(dirname(test.info().file),'fixtures/protocol-source-task.pdf')),Buffer.from('\n% CC07 '+suffix+'\n')])
 try{
  await create('user',{kind:'user',recordId:actor,username:'cc07-'+suffix.toLowerCase(),displayName:'BROWSER TEST CC07',email:'cc07-'+suffix.toLowerCase()+'@example.test',status:'active'},{'x-user-id':'USR-BRAD'})
  await create('run',{kind:'run',recordId:runId,title:'BROWSER TEST CC07 source review',status:'planned',createdBy:actor});const original=await record(runId)
  await request.put('/api/session',{headers,data:{tabs:[{kind:'run',runId,title:'CC07',conversation:{endpoint:'event-editor',scope:runId,threadId}}],activeTabId:'run:'+runId,route:'/runs/'+runId}})
  const desktop=await device(1440,1000);await desktop.goto('/runs/'+runId)
  const input=desktop.getByRole('textbox',{name:'Message',exact:true});await expect(input).toBeEnabled({timeout:45000})
  const send=async(page:any,prompt:string)=>{const response=page.waitForResponse((r:any)=>r.url().includes('/api/ai/assist/stream')&&r.request().method()==='POST',{timeout:180000});await page.getByRole('textbox',{name:'Message',exact:true}).fill(prompt);await page.getByRole('button',{name:'Send',exact:true}).click();const r=await response,stream=await r.text();await test.info().attach('live-stream',{body:stream,contentType:'text/plain'});expect(r.ok(),stream).toBe(true)}
  await send(desktop,'Our objective is to review a protocol source for this run. Please acknowledge. Do not navigate, create records, or propose events yet; I will open the workbench through its native workspace review.')
  const attached=await request.post('/api/agent/chat-tasks/attach',{headers,data:{binding:{endpoint:'event-editor',scope:runId,threadId}}});expect(attached.ok(),await attached.text()).toBe(true);const origin=(await attached.json()).view
  const compile=await request.post('/api/drafts/compile',{headers,data:{adapter:'workstate',intent:{operation:'compose-workstate',tabs:[{surface:'protocol-workbench',target:{recordId:runId}}],activeTab:{index:0}},taskOwner:{conversationId:origin.state.conversationId,taskId:origin.state.activeTaskId}}});expect(compile.ok(),await compile.text()).toBe(true);const compiled=await compile.json();expect(compiled.canAccept).toBe(true);ids.push(compiled.draftId)
  // Supply a deterministic native intent, retaining the actual compile receipt.
  // This tests the real shared review/Accept UI independently of model routing.
  await desktop.evaluate(c=>sessionStorage.setItem('cl.workstate-pending-proposal',JSON.stringify({adapter:'workstate',identity:{draftId:c.draftId,revision:c.revision,reviewHash:c.reviewHash},cardView:{adapter:'workstate',phase:'review',summary:c.result.summary,tabs:c.result.sessionDocument.tabs,draftId:c.draftId,revision:c.revision}})),compiled)
  await desktop.reload({waitUntil:'domcontentloaded',timeout:30000})
  await desktop.getByTestId('workstate-card-accept').click({timeout:90000});await desktop.waitForURL(url=>url.pathname==='/runs/'+runId+'/protocol'&&url.searchParams.has('agentConversation'),{timeout:45000});conversationId=new URL(desktop.url()).searchParams.get('agentConversation')!
  const view=async()=>{const r=await request.get('/api/agent/chat-tasks/'+conversationId,{headers});expect(r.ok(),await r.text()).toBe(true);return r.json()}
  const entry=await view(),taskId=entry.state.activeTaskId;expect(entry.state.tasks).toHaveLength(1);expect(entry.state.tasks[0].actions[0].adapterId).toBe('protocol-workbench');await expect(desktop.getByTestId('harness-chat-pane')).toHaveCount(1)
  await desktop.getByTestId('vendor-pdf-search-input').fill('CC07 source for adherent live cells');await desktop.getByTestId('vendor-pdf-search-submit').click();await expect(desktop.getByRole('heading',{name:'CC07 training source'})).toBeVisible()
  const phone=await device(390,844);await phone.goto(desktop.url());await expect(phone.getByTestId('vendor-pdf-search-input')).toHaveValue('CC07 source for adherent live cells',{timeout:30000});await expect(phone.getByRole('heading',{name:'CC07 training source'})).toBeVisible();await expect(phone.getByTestId('harness-chat-pane')).toHaveCount(1)
  await phone.getByLabel('Protocol source file').setInputFiles({name:'cc07-source-'+suffix+'.pdf',mimeType:'application/pdf',buffer:sourceBytes})
  await phone.getByRole('link',{name:'Continue to extraction'}).click({timeout:90000})
  if(process.env.CC07_NATIVE_CACHE_ROOT){
   const saved=await(await request.get('/api/runs/'+runId+'/protocol-source',{headers})).json()
   const output=execFileSync(process.execPath,[process.env.CC07_TSX!,join(dirname(test.info().file),'fixtures/seed-protocol-cache.mts'),JSON.stringify({root:process.env.CC07_NATIVE_CACHE_ROOT,actor,runId,sourceId:saved.workbench.sourceId})],{encoding:'utf8',timeout:60000})
   const cache=JSON.parse(output.trim().split('\n').at(-1)!);ids.push(cache.candidateId,cache.familyDraftId);expect((await request.get('/api/records/'+cache.candidateId,{headers})).ok()).toBe(true)
   await test.info().attach('cached-native-outputs',{body:JSON.stringify(cache),contentType:'application/json'})
  }
  const extract=phone.getByRole('button',{name:'Extract source',exact:true});await extract.click({timeout:30000})
  await expect(phone.getByTestId('protocol-branch-choices')).toBeVisible({timeout:150000})
  await test.info().attach('extracted-native-view',{body:JSON.stringify(await(await request.get('/api/runs/'+runId+'/protocol-authoring',{headers})).json(),null,2),contentType:'application/json'})
  for(let i=0;i<8;i++){
   const radios=phone.locator('fieldset').filter({has:phone.locator('input[type="radio"]:not(:checked)')});let acted=false
   for(const fieldset of await radios.all()){
    if(await fieldset.locator('input:checked').count())continue
    const preferred=fieldset.getByLabel(/adherent|live cells|skip fixation|no fixation|omit fixation/i).first(),fallback=fieldset.locator('input[type="radio"]').first();const chosen=await preferred.count()?preferred:fallback;await chosen.click();await expect(chosen).toBeChecked({timeout:30000});acted=true;await expect(phone.getByTestId('protocol-drafting-panel')).not.toContainText('Compiling the draft…',{timeout:30000});break
   }
   if(!acted)break
  }
  await phone.getByRole('button',{name:'Draft protocol',exact:true}).click({timeout:30000});await expect(phone.getByTestId('protocol-branch-draft')).toBeVisible({timeout:150000})
  const authoring=async()=>{const r=await request.get('/api/runs/'+runId+'/protocol-authoring',{headers});expect(r.ok(),await r.text()).toBe(true);return r.json()}
  console.log('CC07: native draft ready');const drafted=await authoring();expect(Object.values(drafted.choices).join(' ')).toMatch(/adherent/i);expect(Object.values(drafted.choices).join(' ')).toMatch(/live|no|skip|omit/i)
  await expect(phone.getByTestId('protocol-branch-draft')).toContainText('Working draft retained in this conversation.');await expect(phone.getByRole('button',{name:'Review save'})).toHaveCount(1)
  await send(phone,'Revise the first step of the current attached working protocol draft: set its description to exactly "CC07 reviewed buffer preparation". Propose a protocol_edit with step_update using its actual stepId; leave every other step and choice unchanged. Do not save or attach a canonical protocol.')
  const hideChat=phone.getByRole('button',{name:'Hide panel',exact:true})
  const revision=phone.getByTestId('protocol-task-edit-review');await expect(revision).toBeVisible({timeout:90000});await expect(revision.getByRole('button',{name:'Accept',exact:true})).toBeVisible({timeout:45000});await hideChat.click({timeout:30000})
  await expect.poll(async()=>(await authoring()).preview.draft.steps[0].description).not.toBe('CC07 reviewed buffer preparation')
  const service=process.env.CC07_RESTART_SERVICE
  if(service){expect(service).toMatch(/^computable-(5174|5193)-api\.service$/);execFileSync('systemctl',['--user','restart',service]);await expect.poll(async()=>{try{return (await request.get('/api/health')).status()}catch{return 0}},{timeout:90000}).toBe(200)}
  console.log('CC07: server restarted');const blob=await request.get('/api/vendor-pdfs/'+drafted.source.id+'/pdf',{headers,timeout:30000});expect(blob.ok(),await blob.text()).toBe(true);expect(await blob.body()).toEqual(sourceBytes)
  await phone.reload({waitUntil:'domcontentloaded',timeout:30000});await expect(revision.getByRole('button',{name:'Accept',exact:true})).toBeVisible({timeout:45000});await hideChat.click({timeout:30000});await expect(phone.getByRole('button',{name:'Show panel',exact:true})).toHaveAttribute('aria-expanded','false')
  console.log('CC07: cold native review restored');let dropped=false
  await phone.route('**/protocol-authoring',async route=>{const r=route.request();if(r.method()==='POST'&&r.postDataJSON().operation==='edit'&&r.postDataJSON().task?.proposalDeliveryId){const response=await route.fetch();expect(response.ok(),await response.text()).toBe(true);dropped=true;await route.abort('failed')}else await route.continue()})
  await revision.getByRole('button',{name:'Accept',exact:true}).click({timeout:15000});await expect.poll(()=>dropped,{timeout:45000}).toBe(true)
  await expect.poll(async()=>(await authoring()).preview.draft.steps[0].description,{timeout:45000}).toBe('CC07 reviewed buffer preparation')
  console.log('CC07: accepted edit persisted after dropped response');await desktop.reload({waitUntil:'domcontentloaded',timeout:30000});await expect(desktop.getByTestId('protocol-branch-draft')).toContainText('CC07 reviewed buffer preparation',{timeout:45000});const after=await authoring();expect(after.source.id).toBe(drafted.source.id);expect(after.authoring.candidateId).toBe(drafted.authoring.candidateId);expect(after.authoring.familyDraftId).toBe(drafted.authoring.familyDraftId);expect(after.choices).toEqual(drafted.choices);expect(after.family).toEqual(drafted.family);expect((await record(runId)).payload).toEqual(original.payload)
  expect(operations.filter(op=>op==='extract')).toHaveLength(1);expect(operations.filter(op=>op==='draft')).toHaveLength(1);expect(operations.filter(op=>op==='edit')).toHaveLength(1)
  const state=await view();expect(state.state.tasks).toHaveLength(1);expect(state.state.activeTaskId).toBe(taskId);expect(state.state.binding).toEqual(entry.state.binding);await phone.screenshot({path:test.info().outputPath('protocol-task-phone.png')});await test.info().attach('final-task',{body:JSON.stringify(state,null,2),contentType:'application/json'})
 }catch(error){await test.info().attach('primary-failure',{body:String(error),contentType:'text/plain'});for(const context of contexts)for(const page of context.pages()){await test.info().attach('failure-page',{body:await page.locator('body').innerText({timeout:2000}).catch(()=>''),contentType:'text/plain'});await page.screenshot({timeout:5000,path:test.info().outputPath('failure-'+contexts.indexOf(context)+'.png')}).catch(()=>{})}throw error}finally{
  const checkpoint=await request.get('/api/runs/'+runId+'/protocol-source',{headers});if(checkpoint.ok()){const saved=(await checkpoint.json()).workbench;if(saved){ids.push(saved.recordId);if(saved.sourceId)ids.push(saved.sourceId);if(saved.authoring?.candidateId)ids.push(saved.authoring.candidateId);if(saved.authoring?.familyDraftId)ids.push(saved.authoring.familyDraftId)}}
  if(conversationId){const r=await request.get('/api/agent/chat-tasks/'+conversationId,{headers});if(r.ok())for(const task of (await r.json()).state.tasks)for(const action of task.actions){if(action.input.entryReview)ids.push(action.input.entryReview.draftId)}}
  for(const context of contexts)await context.close()
  let pending=[...new Set(ids)].filter(id=>id!==actor).reverse();for(let pass=0;pass<6&&pending.length;pass++){const rest:string[]=[];for(const id of pending){const r=await request.delete('/api/records/'+id,{headers});if(!r.ok()&&r.status()!==404)rest.push(id)}pending=rest}expect(pending,'Scientific fixtures before actor cleanup').toEqual([])
  if(ids.includes(actor)){const r=await request.delete('/api/records/'+actor,{headers:{'x-user-id':'USR-BRAD'}});expect(r.ok(),await r.text()).toBe(true)}
 }
})
