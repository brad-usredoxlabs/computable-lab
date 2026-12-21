import {expect,test,type BrowserContext} from '@playwright/test'
import {execFileSync} from 'node:child_process'

for(const specimen of ['materials','mixed'])test(`live AI composition: ${specimen}, phone handoff and one native Apply`,async({browser,request,baseURL})=>{
 test.setTimeout(300000)
 const suffix=Date.now().toString(36).toUpperCase(),actor='USR-CC05B-'+suffix,runId='RUN-cc05b-'+suffix,graphId='EVG-cc05b-'+suffix,headers={'x-user-id':actor}
 const ids:string[]=[],devices:BrowserContext[]=[]
 let conversationId=''
 const graphRecord=async()=>{const r=await request.get('/api/records/'+graphId,{headers});expect(r.ok(),await r.text()).toBe(true);return(await r.json()).record}
 const view=async()=>{const r=await request.get('/api/agent/chat-tasks/'+conversationId,{headers});expect(r.ok(),await r.text()).toBe(true);return r.json()}
 const device=async(width:number)=>{const context=await browser.newContext({baseURL,viewport:{width,height:width<500?844:1000},isMobile:width<500,hasTouch:width<500});devices.push(context);await context.addInitScript(id=>{localStorage.setItem('cl.currentUserId',id);localStorage.setItem('ai-panel-open','true')},actor);const page=await context.newPage();page.on('request',req=>{if(req.method()==='POST'&&new URL(req.url()).pathname==='/api/records'){const body=req.postDataJSON();if(body?.payload?.kind==='labware-instance')ids.push(String(body.payload.recordId))}});page.on('response',async response=>{if(response.status()>=400&&response.url().includes('/api/records/'))await test.info().attach('native-refusal',{body:JSON.stringify({url:response.url(),body:await response.text()}),contentType:'application/json'})});return page}
 const create=async(schema:string,payload:Record<string,unknown>,as=headers)=>{const r=await request.post('/api/records',{headers:as,data:{schemaId:`https://computable-lab.com/schema/computable-lab/${schema}.schema.yaml`,payload}});expect(r.ok(),await r.text()).toBe(true);ids.push(String(payload.recordId??payload.id))}
 try{
  await create('user',{kind:'user',recordId:actor,username:'cc05b-'+suffix.toLowerCase(),displayName:'BROWSER TEST CC05b',email:'cc05b-'+suffix.toLowerCase()+'@example.test',status:'active'},{'x-user-id':'USR-BRAD'})
  const plate={labwareId:'plate1',labwareType:'plate_96',name:'plate1',addressing:{type:'grid',rows:8,columns:12},geometry:{maxVolume_uL:300}}
  await create('event-graph',{kind:'event-graph',id:graphId,name:'BROWSER TEST CC05b',runId,status:'draft',events:[],labwares:[plate],methodContext:{runId,vocabId:'liquid-handling/v1',platform:'manual',deckVariant:'manual_freeform',locked:false},editorLayout:{surface:'event-editor/v1',placements:[{placementId:'original',labwareId:'plate1',location:{kind:'lawn',xMm:16,yMm:16},orientation:'landscape'}]}})
  await create('run',{kind:'run',recordId:runId,title:'BROWSER TEST CC05b '+suffix,status:'planned',methodEventGraphId:graphId,createdBy:actor})
  const laptop=await device(1440);await laptop.goto('/runs/'+runId)
  await expect(laptop.getByText('plate1',{exact:true}).first()).toBeVisible({timeout:45000})
  const composer=laptop.getByRole('textbox',{name:'Message',exact:true});await expect(composer).toBeEnabled({timeout:45000})
  const alpha='CC05BAlpha'+suffix,beta='CC05BBeta'+suffix,prompt=specimen==='mixed'?`Perform both actions in one draft: (1) Place a Thermo Optical-Quality Imaging Plate, 384-well, black-walled, clear bottom (catalog number A58941-${suffix}) on the deck. (2) Add 1 uL of ${alpha} to wells E4 and F5 of the existing plate1. Preserve both actions in the scientist-intent shorthand: create_container for the new plate and add_material for the existing plate.`:`Add 1 uL of ${alpha} to wells E4 and F5 of plate1. Then add 2 uL of ${beta} to wells E4 and F5 of plate1.`
  await composer.fill(prompt);await laptop.getByRole('button',{name:'Send',exact:true}).click()
  await expect.poll(()=>new URL(laptop.url()).searchParams.get('agentConversation')).toBeTruthy()
  conversationId=new URL(laptop.url()).searchParams.get('agentConversation')!
  await expect(laptop.getByTestId('composition-review')).toBeVisible({timeout:150000})
  const proposed=await view(),taskId=proposed.state.activeTaskId,plan=proposed.state.tasks[0].composition
  expect(plan.status,JSON.stringify(plan.compilation.diagnostics)).toBe('proposed');expect(plan.steps).toHaveLength(2)
  expect(plan.steps.map((s:any)=>s.component).sort()).toEqual(specimen==='mixed'?['labware-creation','material-acquisition']:['material-acquisition','material-acquisition'])
  expect((await graphRecord()).payload.events).toEqual([])
  const materials=plan.steps.filter((step:any)=>step.component==='material-acquisition').map((step:any,i:number)=>({stepId:step.id,id:'MAT-CC05B-'+suffix+'-'+i,name:step.query}))
  for(const material of materials)await create('material',{kind:'material',id:material.id,name:material.name,domain:'chemical'})
  await laptop.screenshot({path:test.info().outputPath('compiled-composition.png')})
  await laptop.getByRole('button',{name:'Continue journey',exact:true}).click()
  let page=laptop,advanced=proposed
  for(const [index,step] of plan.steps.entries()){
   if(step.component==='material-acquisition'){
    await page.waitForURL(url=>url.pathname==='/ingestion/materials'&&url.searchParams.has('agentAction'))
    const material=materials.find((m:any)=>m.stepId===step.id)!
    const confirm=page.getByRole('button',{name:'Use material and return',exact:true});await expect(confirm).toBeDisabled()
    await page.getByRole('region',{name:'Choose a material',exact:true}).getByRole('button').filter({hasText:material.name}).first().click()
    await expect(confirm).toBeEnabled();await confirm.scrollIntoViewIfNeeded();await expect(confirm).toBeInViewport({ratio:1});await confirm.click()
   }else{
    await page.waitForURL(url=>url.pathname==='/lab/labware/new')
    await page.getByRole('button',{name:/^96 wells/}).click()
    await expect(page.getByRole('img',{name:'96-well layout preview'})).toBeVisible()
    await expect(page.getByTestId('lab-labware-save-button')).toBeInViewport({ratio:1})
    await page.getByTestId('lab-labware-name-input').fill(step.query)
    await page.getByText('Custom layout and automation measurements (optional)').click()
    await page.getByTestId('lab-labware-geometry-addressing').selectOption('grid')
    await page.getByTestId('lab-labware-geometry-rows').fill('16');await page.getByTestId('lab-labware-geometry-columns').fill('24')
    await page.getByRole('textbox',{name:/reason/i}).fill('Explicit geometry for this disposable browser test; no ontology anchor asserted.')
    await page.getByTestId('lab-labware-save-button').click()
    await page.getByTestId('vendor-product-vendor-input').fill('Thermo Scientific')
    await page.getByTestId('vendor-product-catalog-input').fill('A58941-'+suffix)
    const save=page.getByTestId('vendor-product-create-submit');await save.scrollIntoViewIfNeeded();await save.click()
   }
   await expect.poll(async()=>{const next=await view();return next.state.tasks[0].composition.steps[index].status},{timeout:45000}).toBe('completed')
   expect((await graphRecord()).payload.events).toEqual([])
   if(index===0){
    advanced=await view();expect(advanced.state.activeTaskId).toBe(taskId);expect(advanced.state.tasks).toHaveLength(1)
    if(process.env.COMPUTABLE_E2E_RESTART_API_SERVICE){execFileSync('/usr/bin/systemctl',['--user','restart',process.env.COMPUTABLE_E2E_RESTART_API_SERVICE]);await expect.poll(async()=>{try{return(await request.get('/api/health')).status()}catch{return 0}},{timeout:90000}).toBe(200)}
    const phone=await device(390);await phone.goto(advanced.projection.route);await expect(phone.getByTestId('harness-chat-pane')).toBeAttached();page=phone
   }
  }
  const phone=page
  await phone.waitForURL(url=>url.pathname==='/runs/'+runId,{timeout:45000});await expect(phone.getByTestId('chat-preview')).toBeVisible({timeout:30000})
  const showChat=async()=>{const show=phone.getByRole('button',{name:'Show panel',exact:true});if(await show.isVisible())await show.click();await expect(phone.getByRole('textbox',{name:'Message',exact:true})).toBeInViewport({ratio:1})}
  await showChat()
  const resumed=await view(),delivery=resumed.projection.delivery.payload
  expect(resumed.state.activeTaskId).toBe(taskId);expect(resumed.state.tasks[0].composition.status).toBe('completed');expect(delivery.result.events).toHaveLength(specimen==='mixed'?3:4)
  expect(delivery.result.events.filter((e:any)=>e.event_type==='add_material').map((e:any)=>e.details.well).sort()).toEqual(specimen==='mixed'?['E4','F5']:['E4','E4','F5','F5'])
  const verifyAdditions=(events:any[])=>{for(const material of materials){const additions=events.filter(e=>e.event_type==='add_material'&&e.details.material_ref?.id===material.id);expect(additions.map(e=>e.details.well).sort()).toEqual(['E4','F5']);for(const event of additions){expect(event.details.volumeUl).toBe(material.name.toLowerCase().includes(alpha.toLowerCase())?1:2);expect(event.details.volume).toEqual({value:event.details.volumeUl,unit:'uL'});expect(event.labwareId).toBe('plate1')}}}
  verifyAdditions(delivery.result.events)
  expect((await graphRecord()).payload.events).toEqual([])
  await phone.reload();await expect(phone.getByTestId('chat-preview')).toBeVisible({timeout:30000})
  await showChat();await phone.screenshot({path:test.info().outputPath('composed-review-phone.png')})
  await phone.getByRole('button',{name:'Apply',exact:true}).click()
  await expect.poll(async()=>{const response=await request.get('/api/records/'+graphId,{headers});return response.ok()?(await response.json()).record.payload.events.length:-1},{timeout:30000}).toBe(specimen==='mixed'?3:4)
  const saved=await graphRecord(),finished=await view();expect(finished.state.activeTaskId).toBeNull();expect(saved.payload.labwares.find((l:any)=>l.labwareId==='plate1')).toEqual(plate);expect(saved.payload.labwares).toHaveLength(specimen==='mixed'?2:1)
  verifyAdditions(saved.payload.events)
  const nativeRecords:Record<string,any>={}
  if(specimen==='mixed'){
   const step=resumed.state.tasks[0].composition.steps.find((s:any)=>s.component==='labware-creation')
   const vessel=saved.payload.labwares.find((l:any)=>l.sourceRecordId===step.result.references.definition.recordId)
   for(const id of [step.result.references.definition.recordId,step.result.references.product.recordId,vessel.instanceRecordId]){const response=await request.get('/api/records/'+id,{headers});expect(response.ok(),await response.text()).toBe(true);nativeRecords[id]=(await response.json()).record}
   expect(nativeRecords[step.result.references.definition.recordId].payload.topology).toMatchObject({addressing:'grid',rows:16,columns:24})
   expect(nativeRecords[step.result.references.product.recordId].payload.labware_definition_ref.id).toBe(step.result.references.definition.recordId)
   expect(nativeRecords[vessel.instanceRecordId].payload.vendorProductRef.id).toBe(step.result.references.product.recordId)
   expect(saved.payload.editorLayout.placements.find((p:any)=>p.placementId==='original')).toEqual({placementId:'original',labwareId:'plate1',location:{kind:'lawn',xMm:16,yMm:16},orientation:'landscape'})
  }
  await phone.reload();expect((await graphRecord()).payload.events).toEqual(saved.payload.events)
  await expect(phone.getByText('plate1',{exact:true}).first()).toBeVisible({timeout:30000});await expect(phone.getByRole('textbox',{name:'Message',exact:true})).toBeEnabled({timeout:30000});await showChat()
  await phone.screenshot({path:test.info().outputPath('composed-result-phone.png')})
  await test.info().attach('composition-proof',{body:JSON.stringify({actor,runId,graphId,prompt,specimen,provider:'live initial extraction and live component proposal',proposed,advanced,resumed,finished,saved,nativeRecords},null,2),contentType:'application/json'})
 }catch(error){await test.info().attach('journey-error',{body:String((error as Error).stack??error),contentType:'text/plain'});for(const context of devices)for(const page of context.pages())await test.info().attach('page-error',{body:(await page.locator('body').innerText()).slice(-20000),contentType:'text/plain'});throw error}
 finally{
  if(conversationId){const response=await request.get('/api/agent/conversations/'+conversationId,{headers});if(response.ok()){const state=(await response.json()).state;for(const task of state.tasks??[])for(const action of task.actions??[]){for(const ref of Object.values(action.boundResult?.references??{}) as any[])ids.push(ref.recordId);if(action.review)ids.push(action.review.draftId)}}}
  try{const graph=await graphRecord();for(const labware of graph.payload.labwares??[])if(labware.instanceRecordId)ids.push(labware.instanceRecordId)}catch{}
  for(const context of devices)await context.close()
  let pending=[...new Set(ids)].filter(id=>id!==actor).reverse()
  for(let pass=0;pass<5&&pending.length;pass++){const remaining:string[]=[];for(const id of pending){const r=await request.delete('/api/records/'+id,{headers});if(!r.ok()&&r.status()!==404)remaining.push(id)}pending=remaining}
  expect(pending,'Remove scientific fixtures before deleting the actor').toEqual([])
  if(ids.includes(actor)){const removed=await request.delete('/api/records/'+actor,{headers:{'x-user-id':'USR-BRAD'}});expect(removed.ok(),await removed.text()).toBe(true)}
 }
})
