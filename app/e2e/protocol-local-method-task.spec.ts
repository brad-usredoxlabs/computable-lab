import {readFileSync} from 'node:fs'
import {dirname,join} from 'node:path'
import {execFileSync} from 'node:child_process'
import {expect,test,type BrowserContext} from '@playwright/test'
/** Real initial chat, native workspace entry, stored PDF and source-only save,
 * attachment and controller-owned return across desktop/phone. Discovery and
 * workspace intent are fixtures; optional cached extraction uses the real store. */
test('reviewed local method survives phone restore and returns the conversation to its pinned run steps',async({browser,request,baseURL})=>{
 test.setTimeout(360000)
 const suffix=Date.now().toString(36).toUpperCase(),actor='USR-CC08A-'+suffix,runId='RUN-cc08a-'+suffix,threadId='cc08a-'+suffix,headers={'x-user-id':actor},ids:string[]=[],contexts:BrowserContext[]=[]
 const create=async(schema:string,payload:any,as=headers)=>{const r=await request.post('/api/records',{headers:as,data:{schemaId:`https://computable-lab.com/schema/computable-lab/${schema}.schema.yaml`,payload}});expect(r.ok(),await r.text()).toBe(true);ids.push(String(payload.recordId??payload.id))}
 const record=async(id:string)=>{const r=await request.get('/api/records/'+id,{headers});expect(r.ok(),await r.text()).toBe(true);return (await r.json()).record}
 const device=async(width:number,height:number)=>{const context=await browser.newContext({baseURL,extraHTTPHeaders:headers,viewport:{width,height},isMobile:width<500,hasTouch:width<500});contexts.push(context);await context.addInitScript(id=>{localStorage.setItem('cl.currentUserId',id);localStorage.setItem('ai-panel-open','true')},actor);const page=await context.newPage();page.on('response',async r=>{if(r.request().method()==='POST'&&r.url().endsWith('/api/drafts/compile')){const body=await r.json().catch(()=>({}));if(body.draftId)ids.push(body.draftId)}if(r.url().endsWith('/protocol-authoring')&&!r.ok())await test.info().attach('native-operation-error',{body:await r.text(),contentType:'text/plain'})});page.on('request',r=>{if(r.method()==='POST'&&r.url().endsWith('/protocol-authoring'))operations.push(r.postDataJSON().operation)});await page.route('**/api/vendors/graph-lemur/pdfs?*',route=>route.fulfill({json:{configured:true,items:[{title:'CC08A training source',url:'https://example.test/cc08a-training.pdf',vendor:'Training fixture'}]}}));return page}
 let conversationId='';const operations:string[]=[];const sourceBytes=Buffer.concat([readFileSync(join(dirname(test.info().file),'fixtures/protocol-local-method-source.pdf')),Buffer.from('\n% CC08A '+suffix+'\n')])
 try{
  await expect.poll(async()=>{try{return (await request.get('/api/health')).status()}catch{return 0}},{timeout:90000}).toBe(200)
  await create('user',{kind:'user',recordId:actor,username:'cc08a-'+suffix.toLowerCase(),displayName:'BROWSER TEST CC08A',email:'cc08a-'+suffix.toLowerCase()+'@example.test',status:'active'},{'x-user-id':'USR-BRAD'})
  await create('run',{kind:'run',recordId:runId,title:'BROWSER TEST CC08A source review',status:'planned',createdBy:actor});const original=await record(runId)
  await request.put('/api/session',{headers,data:{tabs:[{kind:'run',runId,title:'CC08A',conversation:{endpoint:'event-editor',scope:runId,threadId}}],activeTabId:'run:'+runId,route:'/runs/'+runId}})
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
  await desktop.getByTestId('vendor-pdf-search-input').fill('CC08A source for adherent live cells');await desktop.getByTestId('vendor-pdf-search-submit').click();await expect(desktop.getByRole('heading',{name:'CC08A training source'})).toBeVisible()
  const phone=await device(390,844);await phone.goto(desktop.url());await expect(phone.getByTestId('vendor-pdf-search-input')).toHaveValue('CC08A source for adherent live cells',{timeout:30000});await expect(phone.getByRole('heading',{name:'CC08A training source'})).toBeVisible();await expect(phone.getByTestId('harness-chat-pane')).toHaveCount(1)
  await phone.getByLabel('Protocol source file').setInputFiles({name:'cc08a-source-'+suffix+'.pdf',mimeType:'application/pdf',buffer:sourceBytes})
  await phone.getByRole('link',{name:'Continue to extraction'}).click({timeout:90000})
  if(process.env.CC08_NATIVE_CACHE_ROOT){
   const saved=await(await request.get('/api/runs/'+runId+'/protocol-source',{headers})).json()
   const output=execFileSync(process.execPath,[process.env.CC08_TSX!,join(dirname(test.info().file),'fixtures/seed-local-method-cache.mts'),JSON.stringify({root:process.env.CC08_NATIVE_CACHE_ROOT,actor,runId,sourceId:saved.workbench.sourceId})],{encoding:'utf8',timeout:60000})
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
  console.log('CC08A: native draft ready');const drafted=await authoring();expect(Object.values(drafted.choices).join(' ')).toMatch(/adherent/i);expect(Object.values(drafted.choices).join(' ')).toMatch(/live|no|skip|omit/i)
  const hideChat=phone.getByRole('button',{name:'Hide panel',exact:true});if(await hideChat.isVisible())await hideChat.click()
  // Saved formulation is a concept, while actual bottles remain run bindings.
  await create('material',{kind:'material',id:'MAT-cc08a-'+suffix,name:'CC08A in-house binding buffer '+suffix,domain:'reagent'})
  const structural=phone.getByText('Reorder, add or omit local steps',{exact:true});await structural.click()
  await phone.getByLabel('New step label',{exact:true}).fill('Additional local wash')
  await phone.getByLabel('New step instructions',{exact:true}).fill('Wash using the reviewed local buffer. Compatibility remains unresolved.')
  await phone.getByRole('button',{name:'Add local step',exact:true}).click()
  await expect(phone.getByRole('button',{name:'Move Additional local wash up'})).toBeEnabled({timeout:30000})
  await phone.getByRole('button',{name:'Move Additional local wash up'}).click()
  await expect(phone.getByRole('button',{name:'Move Additional local wash up'})).toBeEnabled({timeout:30000})
  const local=phone.getByTestId('local-method-fields');await expect(local).toBeVisible()
  await local.getByLabel('Reason for the local changes').fill('Our lab buffer and additional wash; compatibility needs review.')
  await local.getByLabel('Find a saved formulation or material').fill('CC08A in-house binding buffer '+suffix)
  await local.getByRole('button',{name:'Search local materials'}).click()
  await local.getByRole('button',{name:'Use CC08A in-house binding buffer '+suffix,exact:true}).click({timeout:30000})
  await local.getByLabel('Reason for substitution').fill('Use the saved in-house formulation.')
  await local.getByLabel('Exact quantity (optional)').fill('10')
  await local.getByLabel('Quantity dimension').selectOption('volume')
  await local.getByLabel('Quantity unit').selectOption('mL',{timeout:15000})
  await local.getByLabel('Composition and compatibility assumptions').fill('Composition and binding suitability require confirmation.')
  await expect(phone.getByTestId('protocol-drafting-panel')).not.toContainText('Saving local method review…',{timeout:30000})
  await phone.reload({waitUntil:'domcontentloaded'})
  await expect(phone.getByLabel('Reason for the local changes')).toHaveValue('Our lab buffer and additional wash; compatibility needs review.',{timeout:45000})
  await expect(phone.getByLabel('Exact quantity (optional)')).toHaveValue('10')
  await expect(phone.getByLabel('Quantity unit')).toHaveValue('mL')
  await expect(phone.getByLabel('Reason for substitution')).toHaveValue('Use the saved in-house formulation.')
  await expect(phone.getByLabel('Composition and compatibility assumptions')).toHaveValue('Composition and binding suitability require confirmation.')
  const formBounds=await phone.getByTestId('local-method-fields').boundingBox();expect(formBounds!.x+formBounds!.width).toBeLessThan(390*0.912+1)
  await phone.screenshot({path:test.info().outputPath('local-method-form-phone.png')})
  const finalDraft=await authoring();expect(finalDraft.preview.draft.steps).toHaveLength(drafted.preview.draft.steps.length+1)

  if(await hideChat.isVisible())await hideChat.click()
  await phone.getByRole('checkbox',{name:/I reviewed the source context/}).check()
  await phone.getByRole('button',{name:'Review save',exact:true}).click()
  await expect(phone.getByRole('button',{name:'Accept and save',exact:true})).toBeEnabled({timeout:45000})
  await phone.getByRole('button',{name:'Accept and save',exact:true}).click()
  await phone.waitForURL(url=>url.pathname==='/runs/'+runId+'/protocol/handoff',{timeout:45000})
  const saved=await view(),savedAction=saved.state.tasks[0].actions[0],sourcePlan=savedAction.resolvedResult
  expect(savedAction.boundResult.references.familyRevision.recordKind).toBe('record-revision');expect(savedAction.boundResult.references.procedureRevision.recordKind).toBe('record-revision')
  expect((await record(runId)).payload).toEqual(original.payload)
  expect((await record(sourcePlan.procedureRevisionRef.id)).payload.snapshot.steps).toEqual(drafted.preview.draft.steps)
  expect(savedAction.boundResult.references.localProtocol.recordKind).toBe('local-protocol')
  // Restart between source save and attachment; GET restoration makes no run write.
  const service=process.env.CC08_RESTART_SERVICE
  if(service){expect(service).toMatch(/^computable-(5174|5193)-api\.service$/);execFileSync('systemctl',['--user','restart',service]);await expect.poll(async()=>{try{return (await request.get('/api/health')).status()}catch{return 0}},{timeout:90000}).toBe(200)}
  await phone.reload({waitUntil:'domcontentloaded',timeout:30000})
  await expect(phone.getByRole('button',{name:'Review attachment',exact:true})).toBeVisible({timeout:45000})
  if(await hideChat.isVisible())await hideChat.click()
  const inspected=phone.locator('details').filter({has:phone.getByText('Inspect the reviewed local steps',{exact:true})});await inspected.locator('summary').click();await expect(inspected.getByRole('listitem')).toHaveCount(sourcePlan.localProtocolStepCount,{timeout:30000})
  await phone.getByRole('button',{name:'Review attachment',exact:true}).click()
  await expect(phone.getByRole('button',{name:'Attach and return',exact:true})).toBeEnabled({timeout:45000})
  await expect(phone.getByTestId('protocol-task-save')).toContainText('Attach the saved procedure to BROWSER TEST CC08A source review. Existing methods and events stay in place.')
  await expect(phone.getByTestId('protocol-task-save')).not.toContainText('Workstate proposal')
  await phone.screenshot({path:test.info().outputPath('protocol-attachment-review-phone.png')})
  expect((await record(runId)).payload).toEqual(original.payload)
  const beforeAttach=await view();expect(beforeAttach.state.tasks).toHaveLength(1);expect(beforeAttach.state.activeTaskId).toBe(taskId)
  // Simulate a dropped acknowledgement after the native attach/selection commit.
  let dropped=false
  await phone.route('**/api/agent/interactions/*/save',async route=>{const response=await route.fetch();expect(response.ok(),await response.text()).toBe(true);dropped=true;await route.abort('failed')})
  await phone.getByRole('button',{name:'Attach and return',exact:true}).click({timeout:15000});await expect.poll(()=>dropped,{timeout:45000}).toBe(true)
  const expectedPath='/runs/'+runId
  await phone.reload({waitUntil:'domcontentloaded',timeout:30000})
  await phone.waitForURL(url=>url.pathname===expectedPath&&url.searchParams.get('protocol')===sourcePlan.localProtocolId,{timeout:60000})
  await expect(phone.getByTestId('harness-chat-pane')).toHaveCount(1)
  await expect(phone.getByTestId('harness-chat-pane')).toContainText('Saved the local method and attached its reviewed revision to the original run.',{timeout:45000})
  // The other device resumes from its older source URL through the same controller.
  await desktop.reload({waitUntil:'domcontentloaded',timeout:30000});await desktop.waitForURL(url=>url.pathname===expectedPath&&url.searchParams.get('protocol')===sourcePlan.localProtocolId,{timeout:60000})
  const final=await view(),payload=(await record(runId)).payload;expect(final.state.tasks).toHaveLength(1);expect(final.state.tasks[0].status).toBe('completed');expect(final.state.binding).toEqual(entry.state.binding)
  expect(payload.localProtocolRefs).toHaveLength(1);expect(payload.localProtocolRefs[0]).toMatchObject({id:sourcePlan.localProtocolId,revisionRef:sourcePlan.localProtocolRevisionRef});expect({...payload,localProtocolRefs:undefined}).toEqual({...original.payload,localProtocolRefs:undefined})
  const nativeView=await request.get('/api/runs/'+runId+'/protocol-view?protocolId='+sourcePlan.localProtocolId,{headers});expect(nativeView.ok(),await nativeView.text()).toBe(true);const selected=await nativeView.json();expect(selected.revisionRef).toEqual(sourcePlan.localProtocolRevisionRef);expect(selected.protocol.payload.steps).toEqual(finalDraft.preview.draft.steps);expect(selected.localMethod.materials[0]).toMatchObject({label:'CC08A in-house binding buffer '+suffix,quantity:{value:10,unit:'mL'},compatibility:{status:'unresolved'}})
  await expect(desktop.getByTestId('protocol-nav-list').locator(':scope > li')).toHaveCount(sourcePlan.localProtocolStepCount,{timeout:45000})
  await expect(desktop.getByTestId('protocol-nav')).toContainText(sourcePlan.localProtocolTitle)
  const blob=await request.get('/api/vendor-pdfs/'+drafted.source.id+'/pdf',{headers});expect(await blob.body()).toEqual(sourceBytes)
  await phone.screenshot({path:test.info().outputPath('protocol-handoff-phone.png')});await test.info().attach('final-task',{body:JSON.stringify(final,null,2),contentType:'application/json'})
 }catch(error){await test.info().attach('primary-failure',{body:String(error),contentType:'text/plain'});for(const context of contexts)for(const page of context.pages()){await test.info().attach('failure-page',{body:await page.locator('body').innerText({timeout:2000}).catch(()=>''),contentType:'text/plain'});await page.screenshot({timeout:5000,path:test.info().outputPath('failure-'+contexts.indexOf(context)+'.png')}).catch(()=>{})}throw error}finally{
  const checkpoint=await request.get('/api/runs/'+runId+'/protocol-source',{headers});if(checkpoint.ok()){const saved=(await checkpoint.json()).workbench;if(saved){ids.push(saved.recordId);if(saved.sourceId)ids.push(saved.sourceId);if(saved.authoring?.candidateId)ids.push(saved.authoring.candidateId);if(saved.authoring?.familyDraftId)ids.push(saved.authoring.familyDraftId)}}
  if(conversationId){const r=await request.get('/api/agent/chat-tasks/'+conversationId,{headers});if(r.ok())for(const task of (await r.json()).state.tasks)for(const action of task.actions){if(action.input.entryReview)ids.push(action.input.entryReview.draftId);if(action.review){ids.push(action.review.draftId);const native=await record(action.review.draftId);for(const write of native.payload.compiled.writes??[])ids.push(write.recordId)}}}
  for(const context of contexts)await context.close()
  await request.delete('/api/records/'+runId,{headers})
  let pending=[...new Set(ids)].filter(id=>id!==actor).reverse();for(let pass=0;pass<6&&pending.length;pass++){const rest:string[]=[];for(const id of pending){const r=await request.delete('/api/records/'+id,{headers});if(!r.ok()&&r.status()!==404)rest.push(id)}pending=rest}
  if(pending.length){
   // Immutable snapshots correctly resist ordinary deletion. The test harness
   // archives only this private disposable actor's evidence, then rebuilds the
   // preview process; no application authorization or retention gate changes.
   expect(process.env.CC08_NATIVE_CACHE_ROOT,'Explicit fixture data root').toBeTruthy();expect(process.env.CC08_RESTART_SERVICE,'Explicit preview service').toBeTruthy()
   const proof=execFileSync('python3',[join(dirname(test.info().file),'fixtures/archive-protocol-fixtures.py'),JSON.stringify({actor,root:process.env.CC08_NATIVE_CACHE_ROOT,service:process.env.CC08_RESTART_SERVICE,archive:test.info().outputPath('fixture-archive')})],{encoding:'utf8',timeout:30000})
   await test.info().attach('fixture-archive-proof',{body:proof,contentType:'application/json'})
   await expect.poll(async()=>{try{return (await request.get('/api/health')).status()}catch{return 0}},{timeout:90000}).toBe(200)
  }else if(ids.includes(actor)){const r=await request.delete('/api/records/'+actor,{headers:{'x-user-id':'USR-BRAD'}});expect(r.ok(),await r.text()).toBe(true)}
 }
})
