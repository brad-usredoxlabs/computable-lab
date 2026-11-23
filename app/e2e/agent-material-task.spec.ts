import {inspectControllerJourney} from './helpers/controllerJourney'
import {expect,test,type BrowserContext} from '@playwright/test'
import {productIntakePolicy} from '../../server/src/vendor-products/policy'
import {nounCreateJourneyForCandidate} from '../../server/src/compiler/journey/journeyDeclarationDoors'
import {factRequestId} from '../../server/src/ai/clarificationIdentity'
import {localMaterialIdForLabel} from '../../server/src/materials/termId'
import {parse as parseYaml} from 'yaml'
import {createHash} from 'node:crypto'
import {execFileSync} from 'node:child_process'

/** Native task, review, acceptance, continuation and conversation APIs are real.
 * The starting clarifier and external vendor discovery/extraction are fixtures;
 * no scientist records or plate proposals are accepted by this test. */
for(const reason of ['unknown-noun','ambiguous-noun'])test(`conversation-owned intake resumes ${reason} after reload and phone handoff`,async({browser,request,baseURL})=>{
 test.setTimeout(180000)
 const suffix=Date.now().toString(36).toUpperCase(),actor='USR-MATTASK-'+suffix,runId='RUN-material-task-'+suffix,graphId='EVG-material-task-'+suffix,threadId='thread-material-'+suffix
 const headers={'x-user-id':actor},ids:string[]=[],contexts:BrowserContext[]=[]
 const reagent='Reagent fixture '+suffix,solvent='Solvent fixture '+suffix,productUrl='https://vendor.example/material-task-'+suffix
 const conceptId=localMaterialIdForLabel(reagent),sourceId='VPDF-MATTASK-'+suffix,extractionId='XDR-MATTASK-'+suffix
 let extractions=0,saves=0,conversationId='',discussion='',questionRequests=0
 async function create(schema:string,payload:Record<string,unknown>,as=headers){
  const response=await request.post('/api/records',{headers:as,data:{schemaId:`https://computable-lab.com/schema/computable-lab/${schema}.schema.yaml`,payload}})
  expect(response.ok(),await response.text()).toBe(true);ids.push(String(payload.recordId??payload.id))
 }
 async function record(id:string){const response=await request.get('/api/records/'+id,{headers});expect(response.ok(),await response.text()).toBe(true);return(await response.json()).record}
 async function device(width:number,height:number){const context=await browser.newContext({baseURL,viewport:{width,height},isMobile:width<500,hasTouch:width<500});contexts.push(context);await context.addInitScript(id=>{localStorage.setItem('cl.currentUserId',id);localStorage.setItem('ai-panel-open','true')},actor);return context.newPage()}
 try{
  await create('user',{kind:'user',recordId:actor,username:'material-task-'+suffix.toLowerCase(),displayName:'BROWSER TEST — material task',email:'material-task-'+suffix.toLowerCase()+'@example.test',status:'active'},{'x-user-id':'USR-BRAD'})
  const plate={labwareId:'plate1',labwareType:'plate_96',name:'plate1',addressing:{type:'grid',rows:8,columns:12,rowLabels:['A','B','C','D','E','F','G','H'],columnLabels:Array.from({length:12},(_,i)=>String(i+1))},geometry:{maxVolume_uL:300,minVolume_uL:10,wellShape:'round'}}
  await create('event-graph',{kind:'event-graph',id:graphId,name:'BROWSER TEST — material task',runId,status:'draft',events:[],labwares:[plate],methodContext:{runId,vocabId:'liquid-handling/v1',platform:'manual',deckVariant:'manual_freeform',locked:false},editorLayout:{surface:'event-editor/v1',placements:[{placementId:'pl-plate1',labwareId:'plate1',location:{kind:'lawn',xMm:16,yMm:16},orientation:'landscape'}]}})
  await create('run',{kind:'run',recordId:runId,title:'BROWSER TEST — material task '+suffix,status:'planned',methodEventGraphId:graphId,createdBy:actor})
  await create('material',{kind:'material',id:'MAT-SOLVENT-'+suffix,name:solvent,domain:'chemical'})
  if(reason==='ambiguous-noun'){
   await create('material',{kind:'material',id:conceptId,name:reagent,domain:'chemical'})
   await create('vendor-product',{kind:'vendor-product',id:'VPR-EXISTING-'+suffix,name:reagent,vendor:'Fixture supplier',catalog_number:'OTHER-'+suffix,product_url:productUrl+'-other',material_ref:{kind:'record',id:conceptId,type:'material'}})
  }
  const facts=[['material_name',reagent],['product_name',reagent],['vendor','Fixture supplier'],['catalog_number','TASK-'+suffix],['grade','97%'],['grade','98%']].map(([field,value],i)=>({id:'F'+i,field,value,evidence:{sourceId,page:1,quote:'Source: '+value}}))
  await create('vendor-pdf',{kind:'vendor-pdf',recordId:sourceId,title:'Fixture product sheet',state:'extracted',source:{engine:'upload',url:productUrl,ingestedAt:new Date().toISOString()},extractedText:[{pageNumber:1,text:facts.map(fact=>fact.evidence.quote).join('\n')}]})
  await create('workflow/extraction-draft',{kind:'extraction-draft',recordId:extractionId,source_artifact:{kind:'file',id:sourceId},status:'pending_review',candidates:[{target_kind:'vendor-product',confidence:1,draft:{actor,productUrl,title:reagent,sources:[{id:sourceId,sha256:null,documentKind:'product_sheet'}],candidate:{facts,warnings:[]}}}]})
  const intent={operation:'ingest-vendor-product',extractionId,mappings:facts.map(fact=>({factId:fact.id,field:fact.field,value:fact.value})),ontologyLinks:[]}
  const compiledResponse=await request.post('/api/drafts/compile',{headers,data:{adapter:'vendor-product-ingestion',intent}});expect(compiledResponse.ok(),await compiledResponse.text()).toBe(true)
  const compiled=await compiledResponse.json();ids.push(compiled.draftId);expect(compiled.canAccept).toBe(false)
  ids.push(conceptId,'VPR-'+createHash('sha256').update(productUrl).digest('hex').slice(0,16).toUpperCase())
  const yaml=`intentId: material-task-${suffix}\nactions:\n  - action: add_material\n    labware: plate1\n    volumeUl: 1\n    targetWells: [E4, F5]\n    composition:\n      - material: ${JSON.stringify(reagent)}\n        role: solute\n        concentration: {value: 1, unit: mM}\n      - material: ${JSON.stringify(solvent)}\n        role: solvent\n  - action: incubate\n    labware: plate1\n    duration: PT7M\n    temperatureC: 29\n`
  const doc={kind:'scientist-intent',version:'0.1.0',unresolved:[],...parseYaml(yaml)},fact={label:reagent,reason,actionLocation:{actionIndex:0,action:'add_material' as const,argument:'composition'},journey:nounCreateJourneyForCandidate(reagent,reason)!},requestId=factRequestId(fact)
  const prompt=`Add 1uL of 1mM ${reagent} in ${solvent}; then incubate.`
  const context={runId,eventGraphId:graphId,labwares:[plate],eventSummary:'Original plate',availableVerbs:[],vocabPackId:'general',selectedWells:{labwareId:'plate1',wells:['E4','F5']},journeyThread:{endpoint:'event-editor',threadId,scope:runId,messageId:'original-'+suffix,originRoute:'/runs/'+runId}}
  const revisions=await Promise.all([runId,graphId].map(async id=>({record_id:id,revision:(await record(id)).meta.contentSha})))
  const checkpointRef={checkpointId:'cp-journey-noun-create:original-'+suffix,endpoint:'event-editor',threadId,scope:runId,originRecordRevisions:revisions}
  const checkpoint={checkpoint_id:checkpointRef.checkpointId,journey_ref:'journey-noun-create',revision:'3',thread_ref:threadId,request_anchor:{message_id:'original-'+suffix,verbatim_text:prompt},pending_intent:{intent_id:doc.intentId,intent_revision:'1'},unresolved_slots:[{name:'material',semantic_type:'MaterialReference'}],origin:{surface:'run-workspace',route:'/runs/'+runId,active_tab:'run-workspace',record_revisions:revisions},restoration_state:{context,held_intent:{yaml,doc,clarifications:[fact]},request_ids:[requestId]},expected_return_type:'MaterialReference',status:'pending',concurrency_version:1}
  const parked=await request.post(`/api/ai/threads/event-editor/checkpoints?scope=${runId}&threadId=${threadId}`,{headers,data:checkpoint});expect(parked.ok(),await parked.text()).toBe(true)
  const clarification={id:requestId,kind:'material',prompt:'Clarify '+reagent,menuProvider:'/m',query:reagent,options:[],journey:fact.journey,pendingCheckpoint:checkpointRef,...(reason==='unknown-noun'?{absence:{mention:reagent,reason:'Missing local material'}}:{})}
  for(const message of [{role:'user',content:prompt},{role:'assistant',content:'Clarify '+reagent,metadata:{clarificationTurnId:'clarify-'+suffix,clarificationRequests:[clarification]}}])expect((await request.post('/api/ai/threads/event-editor',{headers:{...headers,'x-cl-thread-id':threadId,'x-cl-thread-scope':runId},data:{message}})).ok()).toBe(true)
  await request.put('/api/session',{headers,data:{tabs:[{kind:'run',runId,title:'Material task',conversation:{endpoint:'event-editor',scope:runId,threadId}}],activeTabId:'run:'+runId,route:'/runs/'+runId}})
  const setupRoutes=async(page:Awaited<ReturnType<typeof device>>)=>{
   await page.route('**/api/config',async route=>{const original=await(await route.fetch()).json();return route.fulfill({json:{...original,integrations:{...original.integrations,exa:{...original.integrations?.exa,enabled:true}}}})})
   await page.route('**/api/vendor/exa/search*',route=>route.fulfill({json:{configured:true,items:[{id:'vendor-fixture',title:reagent+' vendor fixture',url:productUrl,source:'exa',category:'catalog'}]}}))
   await page.route('**/api/resolve',route=>route.fulfill({json:{candidates:[]}}))
   await page.route('**/api/vendor-product-intake',async route=>{
    extractions++;const input=route.request().postDataJSON(),task=input.task;expect(task).toBeTruthy();conversationId=task.conversationId
    const response=await request.get('/api/agent/material-tasks/'+conversationId,{headers});const view=await response.json()
    const updated=await request.post('/api/agent/material-tasks/'+conversationId+'/update',{headers,data:{taskId:task.taskId,actionId:task.actionId,expectedRevision:view.state.revision,review:{draftId:compiled.draftId,revision:compiled.revision,reviewHash:compiled.reviewHash},workingValues:{...view.state.tasks[0].actions[0].workingValues,nativeReview:{draftId:compiled.draftId,revision:compiled.revision,reviewHash:compiled.reviewHash},mappings:intent.mappings,ontologyLinks:[]}}});expect(updated.ok(),await updated.text()).toBe(true)
    return route.fulfill({json:{extractionId,policy:productIntakePolicy(),candidate:{facts,warnings:[]},sources:[{id:sourceId,title:'Fixture product sheet',documentKind:'product_sheet',mediaType:'text/plain',sha256:null,pages:[{pageNumber:1,text:facts.map(fact=>fact.evidence.quote).join('\n')}]}],warnings:[],compiled}})
   })
   page.on('request',req=>{if(req.url().endsWith('/api/ai/assist/stream'))questionRequests++;if(/\/api\/agent\/(material-tasks|interactions)\//.test(req.url())&&req.url().endsWith('/save'))saves++})
  }
  const laptop=await device(1440,1000);await setupRoutes(laptop);await laptop.goto('/runs/'+runId)
  const door=laptop.getByTestId('chat-clarification-door-add-from-vendor-or-ontology');await expect(door).toBeVisible({timeout:30000});await door.click()
  await laptop.waitForURL(url=>url.pathname==='/ingestion/materials'&&url.searchParams.has('agentConversation'))
  await inspectControllerJourney(laptop,request,new URL(laptop.url()).searchParams.get('agentConversation')!,headers)
  await laptop.getByRole('button').filter({hasText:reagent+' vendor fixture'}).click()
  const higher=laptop.getByRole('radio',{name:/98%/});await expect(higher).toBeVisible();await higher.check()
  await expect.poll(async()=>{const view=await(await request.get('/api/agent/material-tasks/'+conversationId,{headers})).json();return view.state.tasks[0].actions[0].workingValues.mappings?.find((row:any)=>row.factId==='F5')?.field}).toBe('grade')
  if(reason==='unknown-noun'){
   const before=await(await request.get('/api/agent/chat-tasks/'+conversationId,{headers})).json(),taskId=before.state.activeTaskId,actionId=before.state.tasks[0].currentActionId
   const composer=laptop.getByRole('textbox',{name:'Message',exact:true});await expect(composer).toBeEnabled()
   await composer.fill('Why are both 97% and 98% offered in this product review? Explain the choice without changing my review.');await laptop.getByRole('button',{name:'Send',exact:true}).click()
   await expect.poll(async()=>{const view=await(await request.get('/api/agent/chat-tasks/'+conversationId,{headers})).json();return view.state.tasks[0].turns?.at(-1)?.phase},{timeout:120000}).toBe('responded')
   const answered=await(await request.get('/api/agent/chat-tasks/'+conversationId,{headers})).json();expect(answered.state.tasks).toHaveLength(1);expect(answered.state.activeTaskId).toBe(taskId);expect(answered.state.tasks[0].currentActionId).toBe(actionId)
   const turn=answered.state.tasks[0].turns.at(-1);expect(turn.mode).toBe('dialogue');expect(turn.delivery.result.events).toBeUndefined();expect(turn.delivery.result.error).toBeFalsy();expect((turn.delivery.result.notes?.join(' ')||turn.delivery.result.clarificationNeeded||'').length).toBeGreaterThan(10)
   discussion=turn.delivery.result.notes?.join('\n')||turn.delivery.result.clarificationNeeded
   await expect(higher).toBeChecked();expect(new URL(laptop.url()).pathname).toBe('/ingestion/materials')
   // A dependency uses the same root and then restores this exact dirty review.
   const carrierId='MAT-DEPENDENCY-'+suffix,carrierName='Carrier fixture '+suffix;await create('material',{kind:'material',id:carrierId,name:carrierName,domain:'chemical'})
   const opened=await request.post('/api/agent/interactions/'+conversationId+'/dependency',{headers,data:{taskId,actionId,slotId:'ingredient',bindingId:'component-row-one',query:carrierName,expectedRevision:answered.state.revision}});expect(opened.ok(),await opened.text()).toBe(true)
   const child=await opened.json();await laptop.goto(child.projection.route);await expect(laptop.getByTestId('harness-chat-pane')).toBeAttached()
   const selected=await request.post('/api/agent/interactions/'+conversationId+'/select',{headers,data:{taskId,actionId:child.state.tasks[0].currentActionId,recordId:carrierId,expectedRevision:child.state.revision}});expect(selected.ok(),await selected.text()).toBe(true)
   const restored=await selected.json();expect(restored.state.tasks[0].currentActionId).toBe(actionId);expect(restored.state.tasks[0].actions[0].boundInputs['component-row-one'].references.material.recordId).toBe(carrierId)
   await laptop.goto(restored.projection.route);await expect(laptop.getByRole('radio',{name:/98%/})).toBeChecked();expect(extractions).toBe(1)
   if(process.env.COMPUTABLE_E2E_RESTART_API_SERVICE){
    execFileSync('/usr/bin/systemctl',['--user','restart',process.env.COMPUTABLE_E2E_RESTART_API_SERVICE])
    await expect.poll(async()=>{try{return(await request.get('/api/agent/chat-tasks/'+conversationId,{headers})).status()}catch{return 0}},{timeout:60000}).toBe(200)
    await laptop.reload();await expect(laptop.getByRole('radio',{name:/98%/})).toBeChecked()
    const afterRestart=await(await request.get('/api/agent/chat-tasks/'+conversationId,{headers})).json();expect(afterRestart.state.tasks[0].actions[0].boundInputs).toEqual(restored.state.tasks[0].actions[0].boundInputs)
    await test.info().attach('api-restart',{body:JSON.stringify({service:process.env.COMPUTABLE_E2E_RESTART_API_SERVICE,taskId,actionId,afterRestart},null,2),contentType:'application/json'})
   }
   await test.info().attach('followup-and-dependency',{body:JSON.stringify({answered,restored},null,2),contentType:'application/json'})
  }
  await laptop.reload();await expect(laptop.getByRole('radio',{name:/98%/})).toBeChecked();expect(extractions).toBe(1)
  if(discussion)await expect(laptop.getByTestId('harness-chat-pane').getByText(discussion,{exact:true})).toHaveCount(1)
  const small=await device(320,844);await setupRoutes(small);await small.goto(laptop.url());await inspectControllerJourney(small,request,conversationId,headers);await small.screenshot({path:test.info().outputPath('intake-320.png')});await small.context().close()
  const phone=await device(390,844);await setupRoutes(phone);await phone.goto(laptop.url())
  await inspectControllerJourney(phone,request,conversationId,headers)
  await expect(phone.getByTestId('harness-chat-pane')).toBeAttached();await expect(phone.getByRole('radio',{name:/98%/})).toBeChecked();expect(extractions).toBe(1)
  if(discussion){await expect(phone.getByTestId('harness-chat-pane').getByText(discussion,{exact:true})).toBeVisible();expect(questionRequests).toBe(1)}
  const hide=phone.getByRole('button',{name:'Hide panel',exact:true});if(await hide.isVisible())await hide.click()
  await phone.getByRole('button',{name:'Review mapped fields',exact:true}).click()
  const save=phone.getByRole('button',{name:'Save product and continue',exact:true});await expect(save).toBeEnabled();await expect(save).toBeInViewport({ratio:1});await save.click()
  await phone.waitForURL(url=>url.pathname==='/runs/'+runId,{timeout:45000})
  await expect(phone.getByRole('button',{name:'Hide panel',exact:true})).toHaveAttribute('aria-expanded','true')
  await expect(phone.getByTestId('chat-preview')).toBeVisible({timeout:30000})
  // The native preview groups the two identical additions into one row.
  await expect(phone.getByTestId('chat-preview-row-fact')).toHaveCount(2)
  const view=await(await request.get('/api/agent/material-tasks/'+conversationId,{headers})).json(),delivery=view.state.tasks[0].actions[0].continuation
  expect(delivery.result.events.filter((event:any)=>event.event_type==='add_material').map((event:any)=>event.details.well)).toEqual(['E4','F5'])
  expect(delivery.result.events).toHaveLength(3)
  expect(delivery.result.events.some((event:any)=>event.event_type==='incubate'&&event.details.duration==='PT7M')).toBe(true)
  expect((await record(graphId)).payload.events).toEqual([]);expect(extractions).toBe(1);expect(saves).toBe(1)
  const productId=view.state.tasks[0].actions[0].resolvedResult.productId;ids.push(productId,conceptId);expect((await record(productId)).payload.grade).toBe('98%')
  await phone.reload();await expect(phone.getByTestId('chat-preview')).toBeVisible({timeout:30000});expect((await record(graphId)).payload.events).toEqual([]);expect(saves).toBe(1)
  await expect(phone.getByRole('button',{name:'Hide panel',exact:true})).toHaveAttribute('aria-expanded','true')
  await expect(phone.getByTestId('chat-preview')).toBeInViewport({ratio:1})
  await phone.screenshot({path:test.info().outputPath(reason+'-continued-phone.png')})
  await test.info().attach('task',{body:JSON.stringify(view,null,2),contentType:'application/json'})
 }finally{
  for(const context of contexts)await context.close()
  // Newly created concepts can reference extraction evidence while the native
  // draft references those concepts. Retry after removing dependent fixtures.
  let pending=[...new Set(ids)].reverse().filter(id=>id!==actor)
  for(let pass=0;pass<4&&pending.length;pass++){
   const remaining:string[]=[]
   for(const id of pending){const response=await request.delete('/api/records/'+id,{headers});if(!response.ok()&&response.status()!==404)remaining.push(id)}
   pending=remaining
  }
  expect(pending,'Disposable scientific fixtures must be deleted before their actor').toEqual([])
  const removed=await request.delete('/api/records/'+actor,{headers:{'x-user-id':'USR-BRAD'}});expect(removed.ok(),await removed.text()).toBe(true)
 }
})
