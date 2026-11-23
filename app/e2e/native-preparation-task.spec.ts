import {inspectControllerJourney} from './helpers/controllerJourney'
import {expect,test,type BrowserContext} from '@playwright/test'
import {parse as parseYaml} from 'yaml'
import {factRequestId} from '../../server/src/ai/clarificationIdentity'
import {nounCreateJourneyForCandidate} from '../../server/src/compiler/journey/journeyDeclarationDoors'
import {execFileSync} from 'node:child_process'

// Starting intent/clarifier is a fixture. Native compile, save, child selection,
// restoration, counted-volume compilation and editor Apply all use the real API.
for(const specimen of ['plan','prepared','mixture','cell','local','product','sample'])test(`controller-owned ${specimen} source returns to its original run`,async({browser,request,baseURL})=>{
 test.setTimeout(180000)
 const suffix=Date.now().toString(36).toUpperCase(),actor='USR-CC06-'+suffix,runId='RUN-cc06-'+suffix,graphId='EVG-cc06-'+suffix,threadId='thread-cc06-'+suffix,headers={'x-user-id':actor},contexts:BrowserContext[]=[],ids:string[]=[]
 const compound='MAT-CC06-C-'+suffix,solvent='MAT-CC06-S-'+suffix,third='MAT-CC06-T-'+suffix,protocol='PRT-CC06-'+suffix
 let conversationId=''
 const create=async(schema:string,payload:any,as=headers)=>{const r=await request.post('/api/records',{headers:as,data:{schemaId:`https://computable-lab.com/schema/computable-lab/${schema}.schema.yaml`,payload}});expect(r.ok(),await r.text()).toBe(true);ids.push(String(payload.recordId??payload.id))}
 const record=async(id:string)=>{const r=await request.get('/api/records/'+id,{headers});expect(r.ok(),await r.text()).toBe(true);return(await r.json()).record}
 const post=async(path:string,data:any)=>{const r=await request.post('/api/agent/interactions/'+path,{headers,data});expect(r.ok(),await r.text()).toBe(true);return r.json()}
 const view=async()=>{const r=await request.get('/api/agent/chat-tasks/'+conversationId,{headers});expect(r.ok(),await r.text()).toBe(true);return r.json()}
 const device=async(width:number)=>{const c=await browser.newContext({baseURL,viewport:{width,height:844},isMobile:width<500,hasTouch:width<500});contexts.push(c);await c.addInitScript(id=>{localStorage.setItem('cl.currentUserId',id);localStorage.setItem('ai-panel-open','true')},actor);return c.newPage()}
 try{
  await create('user',{kind:'user',recordId:actor,username:'cc06-'+suffix.toLowerCase(),displayName:'BROWSER TEST CC06',email:'cc06-'+suffix.toLowerCase()+'@example.test',status:'active'},{'x-user-id':'USR-BRAD'})
  for(const [id,name] of [[compound,(specimen==='cell'?'HepG2 ':'clofibrate ')+suffix],[solvent,(specimen==='cell'?'Trypsin-EDTA ':'DMSO ')+suffix],[third,'DMEM '+suffix]])await create('material',{kind:'material',id,name,domain:specimen==='cell'&&id===compound?'cell_line':'reagent'})
  const serum='MAT-CC06-F-'+suffix,cellProducts=['VPR-CC06-TRY-'+suffix,'VPR-CC06-MED-'+suffix,'VPR-CC06-FBS-'+suffix]
  if(specimen==='cell'){await create('material',{kind:'material',id:serum,name:'FBS '+suffix,domain:'reagent'});for(const [index,material] of [solvent,third,serum].entries())await create('vendor-product',{kind:'vendor-product',id:cellProducts[index],name:['Trypsin-EDTA','DMEM','FBS'][index]+' '+suffix,material_ref:{kind:'record',type:'material',id:material},vendor:index===0?'Thermo Fisher Scientific':'Sigma-Aldrich',catalog_number:['25200056','D6429-500ML','F4135-100ML'][index]})}
  if(specimen==='cell')await create('protocol',{kind:'protocol',recordId:protocol,title:'Source preparation '+suffix,parameters:[{name:'source_density',type:'number',unit:'cells/uL'}],steps:[{stepId:'count',label:'Count source',ordinal:1,kind:'other',intent:{semanticVerb:{canonical:'count'}}}],createdBy:actor})
  const plate={labwareId:'plate1',labwareType:'plate_96',name:'plate1',addressing:{type:'grid',rows:8,columns:12,rowLabels:['A','B','C','D','E','F','G','H'],columnLabels:Array.from({length:12},(_,i)=>String(i+1))},geometry:{maxVolume_uL:300,minVolume_uL:10,wellShape:'round'}}
  await create('event-graph',{kind:'event-graph',id:graphId,name:'BROWSER TEST CC06',runId,status:'draft',events:[],labwares:[plate],methodContext:{runId,vocabId:'liquid-handling/v1',platform:'manual',deckVariant:'manual_freeform',locked:false},editorLayout:{surface:'event-editor/v1',placements:[{placementId:'original-placement',labwareId:'plate1',location:{kind:'lawn',xMm:16,yMm:16},orientation:'landscape'}]}})
  await create('run',{kind:'run',recordId:runId,title:'BROWSER TEST CC06 '+specimen,status:'planned',methodEventGraphId:graphId,createdBy:actor,...(specimen==='cell'?{localProtocolRefs:[{kind:'record',type:'protocol',id:protocol}]}:{})})
  const local=['local','product','sample'].includes(specimen)
  const label=specimen==='cell'?'HepG2 '+suffix:'clofibrate '+suffix,prompt=specimen==='cell'?`Add 10000 ${label} to wells A2-H5`:`Add 1 uL of 1mM ${label} in DMSO to wells E2-H5`,yaml=local?`intentId: cc06-${suffix}\nactions:\n  - action: add_material\n    material: ${label}\n    labware: plate1\n    volumeUl: 1\n    targetWells: [E2:H5]\n`:specimen==='cell'?`intentId: cc06-${suffix}\nactions:\n  - action: add_material\n    material: ${label}\n    count: 10000\n    labware: plate1\n    targetWells: [A2:H5]\n`:`intentId: cc06-${suffix}\nactions:\n  - action: add_material\n    material: 1 mM ${label} in DMSO\n    labware: plate1\n    volumeUl: 1\n    targetWells: [E2:H5]\n    composition:\n      - {material: ${label}, role: solute, concentration: {value: 1, unit: mM}}\n      - {material: DMSO, role: solvent}\n`
  const fact={label,reason:'unknown-noun',actionLocation:{actionIndex:0,action:'add_material' as const,argument:specimen==='cell'||local?'material':'composition'},journey:nounCreateJourneyForCandidate('material',{query:label,label})!},requestId=factRequestId(fact),doc={kind:'scientist-intent',version:'0.1.0',unresolved:[],...parseYaml(yaml)}
  const context={runId,eventGraphId:graphId,labwares:[{labwareId:'plate1',name:'plate1',labwareType:'plate_96'}],eventSummary:'Original deck',availableVerbs:[],vocabPackId:'liquid-handling/v1',selectedWells:{labwareId:'plate1',wells:['E2','H5']},journeyThread:{endpoint:'event-editor',threadId,scope:runId,messageId:'original-'+suffix,originRoute:'/runs/'+runId}}
  const revisions=await Promise.all([runId,graphId].map(async id=>({record_id:id,revision:(await record(id)).meta.contentSha}))),checkpointRef={checkpointId:'cp-journey-noun-create:original-'+suffix,endpoint:'event-editor',threadId,scope:runId,originRecordRevisions:revisions}
  const checkpoint={checkpoint_id:checkpointRef.checkpointId,journey_ref:'journey-noun-create',revision:'3',thread_ref:threadId,request_anchor:{message_id:'original-'+suffix,verbatim_text:prompt},pending_intent:{intent_id:doc.intentId,intent_revision:'1'},unresolved_slots:[{name:'material',semantic_type:'MaterialReference'}],origin:{surface:'run-workspace',route:'/runs/'+runId,active_tab:'run-workspace',record_revisions:revisions},restoration_state:{context,held_intent:{yaml,doc,clarifications:[fact]},request_ids:[requestId]},expected_return_type:'MaterialReference',status:'pending',concurrency_version:1}
  const cp=await request.post(`/api/ai/threads/event-editor/checkpoints?scope=${runId}&threadId=${threadId}`,{headers,data:checkpoint});expect(cp.ok(),await cp.text()).toBe(true)
  for(const message of [{role:'user',content:prompt},{role:'assistant',content:'Create this source',metadata:{clarificationRequests:[{id:requestId,kind:'material',query:label,prompt:'Clarify '+label,options:[],journey:fact.journey,pendingCheckpoint:checkpointRef,absence:{mention:label,reason:'Missing local source'}}]}}])expect((await request.post('/api/ai/threads/event-editor',{headers:{...headers,'x-cl-thread-id':threadId,'x-cl-thread-scope':runId},data:{message}})).ok()).toBe(true)
  await request.put('/api/session',{headers,data:{tabs:[{kind:'run',runId,title:'CC06',conversation:{endpoint:'event-editor',scope:runId,threadId}}],activeTabId:'run:'+runId,route:'/runs/'+runId}})
  let initial=await post('start',{adapterId:local?'local-record-creation':'formulation-preparation',input:{checkpoint:checkpointRef,requestId,doorId:local?'local-product-or-sample':'local-formulation'}});conversationId=initial.state.conversationId;const taskId=initial.state.activeTaskId,actionId=initial.state.tasks[0].currentActionId
  if(local){
   const kind=specimen==='local'?'material':specimen==='product'?'vendor-product':'material-instance',nativeId=initial.state.tasks[0].actions[0].input.ids[kind],payload={kind,id:nativeId,name:'Local '+specimen+' '+suffix,...(kind==='material'?{domain:'other'}:{material_ref:{kind:'record',type:'material',id:compound,label}}),...(kind==='vendor-product'?{vendor:'Local supplier',catalog_number:'DECLARED-'+suffix}:{})}
   initial=await post(conversationId+'/update',{taskId,actionId,expectedRevision:initial.state.revision,workingValues:{kindChoice:kind,fields:{[actionId+'.record.fields']:payload}}})
   const laptop=await device(1440);await laptop.goto(initial.projection.route);await expect(laptop.getByTestId('record-create-panel')).toContainText(payload.name,{timeout:45000});await expect(laptop.getByTestId('harness-chat-pane')).toBeAttached()
   await inspectControllerJourney(laptop,request,conversationId,headers)
   const small=await device(320);await small.goto(laptop.url());await inspectControllerJourney(small,request,conversationId,headers);await small.context().close()
   const phone=await device(390);await phone.goto(laptop.url());await inspectControllerJourney(phone,request,conversationId,headers);await expect(phone.getByTestId('record-create-panel')).toContainText(payload.name,{timeout:30000});const hide=phone.getByRole('button',{name:'Hide panel',exact:true});if(await hide.isVisible())await hide.click()
   if(specimen==='sample')await phone.getByRole('checkbox',{name:'I attest that this physical sample or equipment exists.'}).check()
   const save=phone.getByTestId('record-create-submit');await save.scrollIntoViewIfNeeded();await expect(save).toBeInViewport({ratio:1});await phone.screenshot({path:test.info().outputPath(specimen+'-phone-native.png')});await save.click();await phone.waitForURL(url=>url.pathname==='/runs/'+runId,{timeout:45000})
   await expect(phone.getByTestId('chat-preview')).toBeVisible({timeout:30000});expect((await record(nativeId)).payload).toMatchObject(payload);expect((await record(graphId)).payload.events).toEqual([]);await test.info().attach('native-local-result',{body:JSON.stringify(await view(),null,2),contentType:'application/json'})
   await phone.getByRole('button',{name:'Apply',exact:true}).click();await expect.poll(async()=>(await record(graphId)).payload.events.length,{timeout:45000}).toBe(16);return
  }
  const laptop=await device(1440);await laptop.goto(initial.projection.route);await expect(laptop.getByRole('heading',{name:'Prepare a local formulation'})).toBeVisible({timeout:45000});await expect(laptop.getByTestId('harness-chat-pane')).toBeAttached()
  await inspectControllerJourney(laptop,request,conversationId,headers)
  const mixed=specimen==='mixture'||specimen==='cell'
  if(mixed){
   await laptop.getByLabel('Formulation type',{exact:true}).selectOption(specimen==='cell'?'cell':'mixture')
   if(specimen==='mixture')await laptop.getByLabel('Why this mixture is unanchored',{exact:true}).fill('Scientist declared a new mixture for planning; individual ingredients retain their identity.')
   if(specimen==='cell')await laptop.getByRole('button',{name:'Add component',exact:true}).click()
   for(let index=1;index<=(specimen==='cell'?3:2);index++){await laptop.getByLabel(`Component ${index} quantity`,{exact:true}).fill(specimen==='cell'?['50','45','5'][index-1]!:index===1?'7':'3');await laptop.getByLabel(`Component ${index} unit`,{exact:true}).selectOption(specimen==='cell'?'% v/v':'mL');await laptop.getByLabel(`Component ${index} role`,{exact:true}).selectOption((specimen==='cell'?index===2:index===1)?'solvent':'other')}
  }
  await laptop.getByLabel('Stock name',{exact:true}).fill('Reviewed '+specimen+' '+suffix)
  await laptop.getByLabel('Planned batch volume',{exact:true}).fill('10');await laptop.getByLabel('Prepared volume unit',{exact:true}).selectOption('mL')
  // Exercise a real child slot. Search selection itself uses the native API,
  // avoiding ontology/vendor network availability in this lifecycle gate.
  const bind=async(bindingId:string,query:string,id:string)=>{
   // Request the native detour explicitly: the UI may correctly reuse an exact
   // existing name instead of opening intake for an already available identity.
   let v=await view()
   v=await post(conversationId+'/dependency',{taskId,actionId,expectedRevision:v.state.revision,slotId:'ingredient',bindingId,query})
   await laptop.goto(v.projection.route);await inspectControllerJourney(laptop,request,conversationId,headers)
   v=await post(conversationId+'/select',{taskId,actionId:v.state.tasks[0].currentActionId,expectedRevision:(await view()).state.revision,recordId:id})
   await laptop.goto(v.projection.route);await expect(laptop.getByLabel('Stock name',{exact:true})).toHaveValue('Reviewed '+specimen+' '+suffix)
  }
  await expect.poll(async()=>JSON.stringify((await view()).state.tasks[0].actions[0].workingValues)).toContain('Reviewed '+specimen)
  await expect.poll(async()=>(await view()).state.tasks[0].actions[0].workingValues.fields[actionId+'.prep.volumeUnit']).toBe('mL')
  if(mixed){
   let v=await view();const rows=v.state.tasks[0].actions[0].workingValues.fields[actionId+'.prep.components'];await bind('component.'+rows[0].id,specimen==='cell'?'Trypsin-EDTA':'DMSO',specimen==='cell'?cellProducts[0]!:solvent);await bind('component.'+rows[1].id,'DMEM',specimen==='cell'?cellProducts[1]!:third);if(specimen==='cell')await bind('component.'+rows[2].id,'FBS',cellProducts[2]!)
   if(specimen==='cell')await bind('compound','HepG2',compound)
  }else{await bind('compound','clofibrate',compound);await bind('solvent','DMSO',solvent)}
  if(specimen==='cell'){
   await laptop.getByLabel('Source cell density',{exact:true}).fill('483');await laptop.getByLabel('Source density unit',{exact:true}).selectOption('cells/uL');await laptop.getByLabel('Density origin',{exact:true}).selectOption('assumed');await laptop.getByLabel('Growth mode',{exact:true}).selectOption('adherent');await laptop.getByLabel('Preparation protocol',{exact:true}).selectOption(protocol);await laptop.getByLabel('Density parameter',{exact:true}).selectOption('source_density');await laptop.getByLabel('Passage number (if known)',{exact:true}).fill('12')
  }
  if(specimen==='prepared'){
   await laptop.getByLabel('Save as',{exact:true}).selectOption('prepared');await expect(laptop.getByRole('button',{name:'Review prepared stock',exact:true})).toBeDisabled();await laptop.getByLabel('Prepared on',{exact:true}).fill('2026-11-20T10:00');await laptop.getByRole('checkbox').check()
  }
  const reviewLabel=specimen==='prepared'?'Review prepared stock':'Review formulation';await expect(laptop.getByRole('button',{name:reviewLabel,exact:true})).toBeEnabled();await laptop.getByRole('button',{name:reviewLabel,exact:true}).click()
  const saveLabel=specimen==='prepared'?'Accept prepared stock':'Save formulation and return';await expect(laptop.getByRole('button',{name:saveLabel,exact:true})).toBeVisible({timeout:45000})
  const before=await view();const draft=before.state.tasks[0].actions[0].review;expect(draft).toBeTruthy();expect((await record(graphId)).payload.events).toEqual([])
  const small=await device(320);await small.goto(laptop.url());await inspectControllerJourney(small,request,conversationId,headers);await small.context().close()
  const phone=await device(390);await phone.goto(laptop.url());await inspectControllerJourney(phone,request,conversationId,headers);await expect(phone.getByRole('button',{name:saveLabel,exact:true})).toBeVisible({timeout:30000});expect((await view()).state.tasks[0].actions[0].review).toEqual(draft)
  const hide=phone.getByRole('button',{name:'Hide panel',exact:true});if(await hide.isVisible())await hide.click()
  const save=phone.getByRole('button',{name:saveLabel,exact:true});await save.scrollIntoViewIfNeeded();await expect(save).toBeInViewport({ratio:1});await phone.screenshot({path:test.info().outputPath(specimen+'-phone-review.png')})
  await phone.route('**/api/agent/interactions/*/save',async route=>{await route.fetch();await route.abort('failed')},{times:1});await save.click()
  await expect.poll(async()=>(await view()).state.tasks[0].actions[0].status,{timeout:60000}).toBe('consumed')
  if(specimen==='prepared'&&process.env.COMPUTABLE_E2E_RESTART_API_SERVICE){execFileSync('/usr/bin/systemctl',['--user','restart',process.env.COMPUTABLE_E2E_RESTART_API_SERVICE]);await expect.poll(async()=>{try{return(await request.get('/api/health')).status()}catch{return 0}},{timeout:60000}).toBe(200)}
  const returned=await view(),action=returned.state.tasks[0].actions[0],refs=action.boundResult.references;expect(Object.keys(refs).sort()).toEqual(specimen==='prepared'?['derivation','instance','material','recipe','spec']:['material','recipe','spec'])
  await phone.goto(returned.projection.route);await expect(phone.getByTestId('chat-preview')).toBeVisible({timeout:45000});await phone.reload();await expect(phone.getByTestId('chat-preview')).toBeVisible({timeout:30000})
  const preview=(await view()).projection.delivery.payload.result;expect(preview.events).toHaveLength(specimen==='cell'?32:16);for(const event of preview.events)expect(event.details.volume.value).toBeCloseTo(specimen==='cell'?10000/483:1,7)
  await test.info().attach('native-source-proof',{body:JSON.stringify({specimen,provider:'starting intent fixture; real native compiler and continuation',returned,spec:(await record(refs.spec.recordId)).payload,recipe:(await record(refs.recipe.recordId)).payload},null,2),contentType:'application/json'})
  await phone.screenshot({path:test.info().outputPath(specimen+'-phone-preview.png')});expect((await record(graphId)).payload.events).toEqual([])
  await phone.getByRole('button',{name:'Apply',exact:true}).click();await expect.poll(async()=>(await record(graphId)).payload.events.length,{timeout:45000}).toBe(specimen==='cell'?32:16);await expect.poll(async()=>(await view()).state.activeTaskId).toBeNull()
 }finally{
  if(conversationId)try{const current=await view();for(const task of current.state.tasks)for(const action of task.actions){for(const ref of Object.values(action.boundResult?.references??{}) as any[])ids.push(ref.recordId);if(action.review)ids.push(action.review.draftId)}}catch{}
  for(const c of contexts)await c.close()
  // Native draft/session/scientific outputs are private to this unique actor.
  // The disposable physical fixture has a reciprocal derivation link. Break
  // only that fixture link after proof capture so ordinary deletion can finish.
  for(const id of ids.filter(id=>id.startsWith('MINST-'))){const r=await request.get('/api/records/'+id,{headers});if(r.ok()){const record=(await r.json()).record,payload={...record.payload};if(payload.derivation_ref){delete payload.derivation_ref;const changed=await request.put('/api/records/'+id,{headers,data:{payload}});expect(changed.ok(),await changed.text()).toBe(true)}}}
  let pending=[...new Set(ids)].filter(id=>id!==actor).reverse();for(let pass=0;pass<6&&pending.length;pass++){const remaining:string[]=[];for(const id of pending){const r=await request.delete('/api/records/'+id,{headers});if(!r.ok()&&r.status()!==404)remaining.push(id)}pending=remaining}expect(pending,'Remove scientific fixtures before their actor').toEqual([])
  if(ids.includes(actor)){const r=await request.delete('/api/records/'+actor,{headers:{'x-user-id':'USR-BRAD'}});expect(r.ok(),await r.text()).toBe(true)}
 }
})
