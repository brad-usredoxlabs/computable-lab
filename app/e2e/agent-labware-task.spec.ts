import {inspectControllerJourney} from './helpers/controllerJourney'
import {expect,test,type BrowserContext} from '@playwright/test'
import {creationJourneyForContract} from '../../server/src/compiler/journey/journeyDeclarationDoors'
import {factRequestId} from '../../server/src/ai/clarificationIdentity'
import {parse as parseYaml} from 'yaml'
import {execFileSync} from 'node:child_process'

/** Starting named-product absence is a declared fixture. Native checkpoint,
 * controller, form saves, compiler, placement Apply and persisted reads are real.
 * Generic placement below uses the live chat provider as well. */
for(const specimen of ['A58941','reservoir','generic','A58941-live'])test(`labware controller: ${specimen}`,async({browser,request,baseURL})=>{
 test.setTimeout(240000)
 const suffix=Date.now().toString(36).toUpperCase(),actor='USR-CC05-'+suffix,runId='RUN-cc05-'+suffix,graphId='EVG-cc05-'+suffix,threadId='cc05-'+suffix,headers={'x-user-id':actor}
 const ids:string[]=[],contexts:BrowserContext[]=[]
 const original={labwareId:'original-plate',labwareType:'plate_96',name:'Original plate',addressing:{type:'grid',rows:8,columns:12},geometry:{maxVolume_uL:300}}
 const originalPlacement={placementId:'original-location',labwareId:'original-plate',location:{kind:'lawn',xMm:16,yMm:16},orientation:'landscape'}
 let conversationId='',definitionId='',productId='',placementId=''
 const live=specimen==='A58941-live',named=specimen!=='generic',label=specimen==='reservoir'?'Reviewed reservoir '+suffix:'Thermo A58941 imaging plate '+suffix
 const prompt=live?'Place a Thermo Optical-Quality Imaging Plate, 384-well, black-walled, clear bottom (catalog number A58941) on the deck.':named?'Place '+label+' on the deck.':'Place a 96-well plate on the deck.'
 async function create(schema:string,payload:Record<string,unknown>,as=headers){const response=await request.post('/api/records',{headers:as,data:{schemaId:`https://computable-lab.com/schema/computable-lab/${schema}.schema.yaml`,payload}});expect(response.ok(),await response.text()).toBe(true);ids.push(String(payload.recordId??payload.id))}
 async function record(id:string){const r=await request.get('/api/records/'+id,{headers});expect(r.ok(),await r.text()).toBe(true);return(await r.json()).record}
 async function labwareCount(){const response=await request.get('/api/records/'+graphId,{headers});return response.ok()?(await response.json()).record.payload.labwares.length:-1}
 async function view(){const r=await request.get('/api/agent/chat-tasks/'+conversationId,{headers});expect(r.ok(),await r.text()).toBe(true);return r.json()}
 async function device(width:number,height:number){const ctx=await browser.newContext({baseURL,viewport:{width,height},isMobile:width<500,hasTouch:width<500});contexts.push(ctx);await ctx.addInitScript(id=>{localStorage.setItem('cl.currentUserId',id);localStorage.setItem('ai-panel-open','true')},actor);const page=await ctx.newPage();page.on('response',async response=>{if(response.status()>=400&&response.url().includes('/api/records/'))await test.info().attach('native-refusal',{body:JSON.stringify({url:response.url(),body:await response.text()}),contentType:'application/json'})});page.on('request',req=>{if(req.method()==='POST'&&new URL(req.url()).pathname==='/api/records'){const body=req.postDataJSON();if(body?.payload?.kind==='labware-instance')ids.push(String(body.payload.recordId))}});return page}
 try{
  await create('user',{kind:'user',recordId:actor,username:'cc05-'+suffix.toLowerCase(),displayName:'BROWSER TEST CC05',email:'cc05-'+suffix.toLowerCase()+'@example.test',status:'active'},{'x-user-id':'USR-BRAD'})
  await create('event-graph',{kind:'event-graph',id:graphId,name:'BROWSER TEST CC05',runId,status:'draft',events:[],labwares:named?[original]:[],methodContext:{runId,vocabId:'liquid-handling/v1',platform:'manual',deckVariant:'manual_freeform',locked:false},editorLayout:{surface:'event-editor/v1',placements:named?[originalPlacement]:[]}})
  await create('run',{kind:'run',recordId:runId,title:'BROWSER TEST CC05 '+suffix,status:'planned',methodEventGraphId:graphId,createdBy:actor})
  if(named&&!live){
   const yaml=`intentId: cc05-${suffix}\nactions:\n  - action: create_container\n    labware: ${label}\n`,doc={kind:'scientist-intent',version:'0.1.0',unresolved:[],...parseYaml(yaml)}
   const fact={label,reason:'unknown-noun',actionLocation:{actionIndex:0,action:'create_container' as const,argument:'labware'},journey:creationJourneyForContract({domain:'labware'},label,'unknown-noun')!},requestId=factRequestId(fact)
   const context={runId,eventGraphId:graphId,labwares:[],eventSummary:'Original deck',availableVerbs:[],vocabPackId:'liquid-handling/v1',journeyThread:{endpoint:'event-editor',threadId,scope:runId,messageId:'original-'+suffix,originRoute:'/runs/'+runId}}
   const revisions=await Promise.all([runId,graphId].map(async id=>({record_id:id,revision:(await record(id)).meta.contentSha})))
   const checkpointRef={checkpointId:'cp-journey-labware-definition:original-'+suffix,endpoint:'event-editor',threadId,scope:runId,originRecordRevisions:revisions}
   const checkpoint={checkpoint_id:checkpointRef.checkpointId,journey_ref:'journey-labware-definition',revision:'1',thread_ref:threadId,request_anchor:{message_id:'original-'+suffix,verbatim_text:prompt},pending_intent:{intent_id:doc.intentId,intent_revision:'1'},unresolved_slots:[{name:'labware',semantic_type:'LabwareDefinitionReference'}],origin:{surface:'run-workspace',route:'/runs/'+runId,active_tab:'run-workspace',record_revisions:revisions},restoration_state:{context,held_intent:{yaml,doc,clarifications:[fact]},request_ids:[requestId]},expected_return_type:'LabwareDefinitionReference',status:'pending',concurrency_version:1}
   const parked=await request.post(`/api/ai/threads/event-editor/checkpoints?scope=${runId}&threadId=${threadId}`,{headers,data:checkpoint});expect(parked.ok(),await parked.text()).toBe(true)
   for(const message of [{role:'user',content:prompt},{role:'assistant',content:'Define the requested labware',metadata:{clarificationTurnId:'clarify-'+suffix,clarificationRequests:[{id:requestId,kind:'labware',prompt:'Define '+label,options:[],journey:fact.journey,pendingCheckpoint:checkpointRef,absence:{mention:label,reason:'Missing local definition'}}]}}])expect((await request.post('/api/ai/threads/event-editor',{headers:{...headers,'x-cl-thread-id':threadId,'x-cl-thread-scope':runId},data:{message}})).ok()).toBe(true)
  }
  await request.put('/api/session',{headers,data:{tabs:[{kind:'run',runId,title:'CC05',conversation:{endpoint:'event-editor',scope:runId,threadId}}],activeTabId:'run:'+runId,route:'/runs/'+runId}})
  const laptop=await device(1440,1000);await laptop.goto('/runs/'+runId)
  if(named){
   if(live){const composer=laptop.getByRole('textbox',{name:'Message',exact:true});await expect(composer).toBeEnabled({timeout:30000});await composer.fill(prompt);await laptop.getByRole('button',{name:'Send',exact:true}).click()}
   await expect(laptop.getByTestId('chat-clarification-door-author-new-definition')).toBeVisible({timeout:150000})
   await laptop.getByTestId('chat-clarification-door-author-new-definition').click()
   await laptop.waitForURL(url=>url.pathname==='/lab/labware/new'&&url.searchParams.has('agentConversation'))
   conversationId=new URL(laptop.url()).searchParams.get('agentConversation')!
   await inspectControllerJourney(laptop,request,conversationId,headers)
   await expect(laptop.getByTestId('harness-chat-pane')).toBeAttached()
   await laptop.getByTestId('lab-labware-name-input').fill(label)
   await laptop.getByText('Custom layout and automation measurements (optional)').click()
   await laptop.getByTestId('lab-labware-geometry-addressing').selectOption(specimen==='reservoir'?'single':'grid')
   if(specimen==='reservoir'){
    await laptop.getByTestId('lab-labware-geometry-max-volume').fill('25000')
    await laptop.getByTestId('lab-labware-geometry-well-length').fill('72')
    await laptop.getByTestId('lab-labware-geometry-well-width').fill('18')
   }else{
    await laptop.getByTestId('lab-labware-geometry-rows').fill('16');await laptop.getByTestId('lab-labware-geometry-columns').fill('24')
   }
   const reason=laptop.getByRole('textbox',{name:/reason/i});await reason.fill('Scientist declared geometry for this recovery test; exact LWO anchor not selected.')
   await expect.poll(async()=>JSON.stringify((await view()).state.tasks[0].actions[0].workingValues)).toContain('Scientist declared geometry')
   if(live){
    await laptop.getByTestId('lab-labware-ontology-search-input').fill('384-well plate');await laptop.getByTestId('lab-labware-ontology-search-button').click()
    const anchor=laptop.getByTestId('lab-labware-ontology-candidate').filter({hasText:'LWO:0000132'});await expect(anchor).toBeVisible({timeout:30000});await anchor.click()
    await expect.poll(async()=>JSON.stringify((await view()).state.tasks[0].actions[0].workingValues)).toContain('LWO:0000132')
   }
   const small=await device(320,844);await small.goto(laptop.url());await inspectControllerJourney(small,request,conversationId,headers);await small.context().close()
   const phone=await device(specimen==='reservoir'?320:390,844);await phone.goto(laptop.url())
   await inspectControllerJourney(phone,request,conversationId,headers)
   await expect(phone.getByTestId('lab-labware-name-input')).toHaveValue(label)
   await expect(phone.getByTestId('lab-labware-geometry-addressing')).toHaveValue(specimen==='reservoir'?'single':'grid')
   if(live)await expect(phone.getByTestId('lab-labware-ontology-anchor')).toContainText('LWO:0000132')
   else await expect(phone.getByRole('textbox',{name:/reason/i})).toHaveValue(/Scientist declared/)
   const hide=phone.getByRole('button',{name:'Hide panel',exact:true});if(await hide.isVisible())await hide.click()
   // Drop the response after the real definition was saved, then reattach.
   await phone.route('**/api/agent/interactions/*/save',async route=>{await route.fetch();await route.abort('failed')},{times:1})
   await phone.getByTestId('lab-labware-save-button').click()
   await expect.poll(async()=>(await view()).state.tasks[0].actions.length).toBe(2)
   await phone.reload();await expect(phone.getByTestId('vendor-product-vendor-input')).toBeVisible({timeout:30000})
   const defined=await view();definitionId=defined.state.tasks[0].actions[0].boundResult.references.definition.recordId;ids.push(definitionId)
   expect((await record(graphId)).payload.labwares).toEqual([original])
   if(specimen==='A58941'&&process.env.COMPUTABLE_E2E_RESTART_API_SERVICE){
    execFileSync('/usr/bin/systemctl',['--user','restart',process.env.COMPUTABLE_E2E_RESTART_API_SERVICE])
    await expect.poll(async()=>{try{return(await request.get('/api/agent/chat-tasks/'+conversationId,{headers})).status()}catch{return 0}},{timeout:60000}).toBe(200)
    await phone.reload();await expect(phone.getByTestId('vendor-product-vendor-input')).toBeVisible()
   }
   await inspectControllerJourney(phone,request,conversationId,headers)
   for(const width of [1440,320]){const check=await device(width,900);await check.goto(phone.url());await inspectControllerJourney(check,request,conversationId,headers);await check.context().close()}
   await phone.getByTestId('vendor-product-vendor-input').fill(specimen==='reservoir'?'Fixture supplier':'Thermo Scientific')
   await phone.getByTestId('vendor-product-catalog-input').fill(specimen==='reservoir'?'DECLARED-25ML':'A58941')
   await expect.poll(async()=>{const current=(await view()).state.tasks[0].actions.at(-1);return current.workingValues.fields[current.input.ids.product+'.catalogNumber']}).toBe(specimen==='reservoir'?'DECLARED-25ML':'A58941')
   await phone.reload();await expect(phone.getByTestId('vendor-product-catalog-input')).toHaveValue(specimen==='reservoir'?'DECLARED-25ML':'A58941')
   const save=phone.getByTestId('vendor-product-create-submit');await save.scrollIntoViewIfNeeded();await expect(save).toBeInViewport({ratio:1});await save.click()
   await phone.waitForURL(url=>url.pathname==='/runs/'+runId,{timeout:45000})
   await expect(phone.getByTestId('chat-preview')).toBeVisible({timeout:30000})
   const returned=await view();productId=returned.state.tasks[0].actions.at(-1).boundResult.references.product.recordId;ids.push(productId)
   expect((await record(productId)).payload.labware_definition_ref.id).toBe(definitionId)
   const def=(await record(definitionId)).payload
   expect(def.topology).toMatchObject(specimen==='reservoir'?{addressing:'single'}:{addressing:'grid',rows:16,columns:24})
   if(specimen.startsWith('A58941'))expect(def.capacity).toBeUndefined()
   else expect(def).toMatchObject({capacity:{max_well_volume_uL:25000},physical_geometry:{well_length_mm:72,well_width_mm:18}})
   expect((await record(graphId)).payload.events).toEqual([])
   await phone.reload();await expect(phone.getByTestId('chat-preview')).toBeVisible({timeout:30000})
   await phone.screenshot({path:test.info().outputPath(specimen+'-phone-preview.png')})
   // One instance may already exist after an interrupted native Apply. The
   // same controller placement identity must reuse it on the next Apply.
   let interrupted=false
   await phone.route('**/api/records/'+graphId,async route=>{if(route.request().method()==='PUT'&&!interrupted){interrupted=true;return route.abort('failed')}return route.continue()})
   await phone.getByRole('button',{name:'Apply',exact:true}).click()
   await expect.poll(()=>interrupted).toBe(true)
   await phone.reload();await expect(phone.getByTestId('chat-preview')).toBeVisible({timeout:30000})
   await phone.getByRole('button',{name:'Apply',exact:true}).click()
   await expect.poll(labwareCount).toBe(2)
  }else{
   const composer=laptop.getByRole('textbox',{name:'Message',exact:true});await expect(composer).toBeEnabled({timeout:30000});await composer.fill(prompt);await laptop.getByRole('button',{name:'Send',exact:true}).click()
   const genericChoice=laptop.getByRole('button',{name:/Generic 96-Well Plate/i})
   await expect(genericChoice.or(laptop.getByTestId('chat-preview')).first()).toBeVisible({timeout:150000})
   if(await genericChoice.first().isVisible())await genericChoice.first().click()
   await expect(laptop.getByTestId('chat-preview')).toBeVisible({timeout:30000})
   conversationId=new URL(laptop.url()).searchParams.get('agentConversation')!
   await inspectControllerJourney(laptop,request,conversationId,headers)
   await laptop.reload();await expect(laptop.getByTestId('chat-preview')).toBeVisible({timeout:30000})
   let interrupted=false
   await laptop.route('**/api/records/'+graphId,async route=>{if(route.request().method()==='PUT'&&!interrupted){interrupted=true;return route.abort('failed')}return route.continue()})
   await laptop.getByRole('button',{name:'Apply',exact:true}).click();await expect.poll(()=>interrupted).toBe(true)
   await laptop.reload();await expect(laptop.getByTestId('chat-preview')).toBeVisible({timeout:30000})
   await laptop.getByRole('button',{name:'Apply',exact:true}).click()
   await expect.poll(labwareCount).toBe(1)
  }
  const graph=(await record(graphId)).payload,vessel=graph.labwares.find((entry:any)=>entry.labwareId!=='original-plate');ids.push(vessel.instanceRecordId);placementId=vessel.labwareId
  expect(graph.events.filter((e:any)=>e.event_type==='create_container')).toHaveLength(1)
  expect(graph.events[0].details.labwareId).toBe(placementId)
  expect(graph.editorLayout.placements).toHaveLength(named?2:1)
  if(named){expect(graph.labwares.find((entry:any)=>entry.labwareId==='original-plate')).toEqual(original);expect(graph.editorLayout.placements.find((entry:any)=>entry.labwareId==='original-plate')).toEqual(originalPlacement)}
  const instance=(await record(vessel.instanceRecordId)).payload;expect(instance.labwareId).toBe(vessel.sourceRecordId)
  if(named)expect(instance.vendorProductRef.id).toBe(productId)
  else{expect(instance.vendorProductRef).toBeUndefined();expect(vessel.addressing).toMatchObject({type:'grid',rows:8,columns:12});definitionId=vessel.sourceRecordId}
  const final=await view();expect(final.state.activeTaskId).toBeNull()
  await test.info().attach('native-record-proof',{body:JSON.stringify({specimen,prompt,provider:named&&!live?'starting-clarifier fixture; real compiler return':'live AI',definitionId,productId,instance,graph,final},null,2),contentType:'application/json'})
 }catch(error){for(const context of contexts)for(const page of context.pages()){await test.info().attach('page-error',{body:(await page.locator('body').innerText()).slice(-18000),contentType:'text/plain'})}throw error
 }finally{
  // Discover any instance committed before a deliberately lost Apply response.
  try{const graph=(await record(graphId)).payload;for(const vessel of graph.labwares??[])if(vessel.instanceRecordId)ids.push(vessel.instanceRecordId)}catch{}
  if(conversationId)try{const current=await view();for(const action of current.state.tasks[0].actions){for(const ref of Object.values(action.boundResult?.references??{}) as any[])ids.push(ref.recordId);if(action.review)ids.push(action.review.draftId)}}catch{}
  for(const context of contexts)await context.close()
  let pending=[...new Set(ids)].reverse().filter(id=>id!==actor)
  for(let pass=0;pass<5&&pending.length;pass++){const remaining:string[]=[];for(const id of pending){const r=await request.delete('/api/records/'+id,{headers});if(!r.ok()&&r.status()!==404)remaining.push(id)}pending=remaining}
  expect(pending,'Remove scientific fixtures before their actor').toEqual([])
  const removed=await request.delete('/api/records/'+actor,{headers:{'x-user-id':'USR-BRAD'}});expect(removed.ok(),await removed.text()).toBe(true)
 }
})
