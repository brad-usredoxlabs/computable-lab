import {readFileSync} from 'node:fs'
import {dirname,join} from 'node:path'
import {expect,test} from '@playwright/test'

/** Read-only audit of a run completed through the native UI. This does not
 * manufacture its science or claim to automate the preceding browser journey.
 * Supply the seed receipt and snapshots captured at each native acceptance. */
test('CC09 persisted continuous experiment, controller ownership and scientific replay',async({browser,baseURL})=>{
 test.setTimeout(180000)
 const fixturePath=process.env.CC09_FIXTURE_FILE
 test.skip(!fixturePath,'Requires the disposable native-journey seed receipt and acceptance snapshots.')
 const fixture=JSON.parse(readFileSync(fixturePath!,'utf8').trim().split('\n').at(-1)!) as {actor:string;runId:string;branchRunId:string;graphId:string;branchGraphId:string;threadId:string}
 expect(fixture.actor).toMatch(/^USR-CC09-[A-Z0-9]+$/)
 const evidence=process.env.CC09_EVIDENCE_DIR??dirname(fixturePath!)
 const context=await browser.newContext({baseURL,viewport:{width:1440,height:1000},extraHTTPHeaders:{'x-user-id':fixture.actor}})
 await context.addInitScript(actor=>{localStorage.setItem('cl.currentUserId',actor);localStorage.setItem('ai-panel-open','true')},fixture.actor)
 const records=new Map<string,Promise<any>>()
 const record=(id:string)=>{
  if(!records.has(id))records.set(id,(async()=>{const response=await context.request.get('/api/records/'+encodeURIComponent(id));expect(response.ok(),await response.text()).toBe(true);return(await response.json()).record})())
  return records.get(id)!
 }
 const snapshot=(name:string)=>{const value=JSON.parse(readFileSync(join(evidence,name),'utf8'));return value.record??value}
 const targets='ABCDEFGH'.split('').flatMap(row=>[2,3,4,5].map(col=>row+col))
 const page=await context.newPage()
 try{
  const run=await record(fixture.runId),graph=await record(fixture.graphId),p=graph.payload
  const beforeTask=snapshot('prompt7-restart-before-task.json'),afterTask=snapshot('prompt7-restart-after-task.json')
  expect(afterTask.state.tasks.at(-1)).toEqual(beforeTask.state.tasks.at(-1))
  expect(snapshot('prompt7-restart-after-run.json').payload).toEqual(snapshot('prompt7-restart-before-run.json').payload)
  const controller=await context.request.get('/api/agent/chat-tasks/'+beforeTask.state.conversationId)
  expect(controller.ok(),await controller.text()).toBe(true)
  const restored=await controller.json()
  expect(restored.state.activeTaskId).toBeNull()
  expect(restored.state.tasks.find((task:any)=>task.taskId===beforeTask.state.activeTaskId).status).toBe('completed')
  expect(restored.state.binding).toEqual({endpoint:'event-editor',scope:fixture.runId,threadId:fixture.threadId})
  expect(run.payload.status).toBe('planned');expect(run.payload.methodEventGraphId).toBe(fixture.graphId)
  const prior=['prompt1-graph.json','prompt2a-graph.json','prompt3-graph.json','prompt3a-graph.json','prompt4-graph.json'].map(snapshot)
  expect(prior.map(value=>value.payload.events.length)).toEqual([1,49,81,82,85])
  for(const stage of prior)expect(p.events.slice(0,stage.payload.events.length)).toEqual(stage.payload.events)
  expect(p.labwares).toHaveLength(2)
  const plate=p.labwares.find((l:any)=>l.labwareType==='plate_96'),reservoir=p.labwares.find((l:any)=>l.labwareId!==plate?.labwareId)
  expect(plate.sourceRecordId).toBe('lbw-def-generic-96-well-plate')
  for(const vessel of [plate,reservoir]){
   expect(vessel.instanceRecordId).toMatch(/^LAB-INST-/)
   const instance=await record(vessel.instanceRecordId)
   expect(JSON.stringify(instance.payload)).toContain(vessel.sourceRecordId)
  }
  await page.goto('/runs/'+fixture.runId,{waitUntil:'domcontentloaded'})
  await expect(page.getByRole('textbox',{name:'Message',exact:true})).toBeEnabled({timeout:60000})
  const replay=async(payload:any)=>page.evaluate(async graph=>{
   const {computeLabwareStates}=await import('/src/graph/lib/eventGraph.ts')
   return Object.fromEntries([...computeLabwareStates(graph.events,new Map(graph.labwares.map((l:any)=>[l.labwareId,l])))].map(([id,wells])=>[id,Object.fromEntries(wells)]))
  },payload)
  const states=await replay(p),washed=await replay(prior.at(-1)!.payload)
  expect(Object.keys(states).sort()).toEqual(p.labwares.map((l:any)=>l.labwareId).sort())
  const dosed=await replay(prior[1]!.payload),seededState=await replay(prior[2]!.payload)
  for(const well of targets){
   const treated='EFGH'.includes(well[0]!),dose=dosed[plate.labwareId][well],seed=seededState[plate.labwareId][well]
   expect(dose.volume_uL).toBe(treated?101:100)
   expect(seed.volume_uL).toBeCloseTo((treated?101:100)+10000/483,10)
   expect(seed.materials.find((m:any)=>m.role==='cells').count).toBe(10000)
   if(treated)expect(dose.materials.find((m:any)=>m.role==='solute').concentration.value).toBeCloseTo(1/101,5)
  }
  const medium=p.events.find((e:any)=>e.details.vendor_product_ref)?.details.vendor_product_ref.id
  expect((await record(medium)).payload.catalog_number).toBe('D6429-500ML')
  const seeded=p.events.filter((e:any)=>e.event_type==='add_material'&&e.details.count!==undefined)
  expect(seeded).toHaveLength(32)
  for(const event of seeded){expect(event.details.count).toBe(10000);expect(event.details.counter_density_origin).toBe('reported');expect(event.details.volume.value).toBeCloseTo(10000/event.details.counter_density.value,10)}
  const cellSpec=seeded[0].details.material_spec_ref.id
  const recipeResponse=await context.request.get('/api/records?kind=recipe');expect(recipeResponse.ok()).toBe(true)
  const recipe=(await recipeResponse.json()).records.find((r:any)=>r.payload.output_material_spec_ref?.id===cellSpec)
  expect(recipe).toBeTruthy()
  const result=recipe.payload.steps[0].parameters
  expect(result).toMatchObject({source_run_ref:{id:fixture.runId},density_recorded_by:fixture.actor,density_origin:'reported',density:{value:483,unit:'cells/uL'}})
  expect(result.density_recorded_at).toMatch(/^\d{4}-/);expect(result.protocol_ref.revisionRef.id).toMatch(/^REV-/)
  expect(recipe.payload.batch.default_output_quantity).toEqual({value:4,unit:'mL'})
  expect(recipe.payload.input_roles.map((role:any)=>role.required_amount)).toEqual([{value:2,unit:'mL'},{value:1.8,unit:'mL'},{value:.2,unit:'mL'},{value:483*4000,unit:'cells'}])
  expect(run.payload.localProtocolRefs[0].id).toBe(result.protocol_ref.id)
  expect(run.payload.localProtocolRefs[0].revisionRef).toEqual(result.protocol_ref.revisionRef)
  expect(run.payload.localProtocolRefs.length).toBeGreaterThanOrEqual(2)
  const attachedBefore=snapshot('prompt6-run.json').payload.localProtocolRefs
  expect(run.payload.localProtocolRefs.slice(0,attachedBefore.length)).toEqual(attachedBefore)
  const adapted=snapshot('prompt7-localized-method.json'),adaptedRef=run.payload.localProtocolRefs.find((ref:any)=>ref.id===adapted.recordId)
  expect(adaptedRef.revisionRef.id).toMatch(/^REV-/)
  expect((await record(adapted.recordId)).payload).toEqual(adapted.payload)
  expect(adapted.payload.overrides.substitutions).toEqual([expect.objectContaining({role:'mat-003-assay-buffer',material_ref:expect.objectContaining({id:expect.stringMatching(/^VPR-/),revisionRef:{kind:'record',type:'record-revision',id:expect.stringMatching(/^REV-/)}}),quantity:{value:9.98,unit:'mL',dimension:'volume'}})])
  expect((await record(adapted.payload.overrides.substitutions[0].material_ref.id)).payload.catalog_number).toBe('A59688DJ')
  const originalMethod=await record(attachedBefore[1].id)
  expect(adapted.payload.inherits_from).toEqual(originalMethod.payload.inherits_from)
  expect(originalMethod.payload.overrides.substitutions).toEqual([])
  const definition=(await record(reservoir.sourceRecordId)).payload
  expect(definition.topology.addressing).toBe('single');expect(definition.capacity.max_well_volume_uL).toBe(25000)
  expect(Math.max(definition.physical_geometry.well_length_mm,definition.physical_geometry.well_width_mm)).toBeGreaterThanOrEqual(63)
  const incubations=p.events.filter((e:any)=>e.event_type==='incubate')
  expect(incubations).toHaveLength(1);expect(incubations[0].details).toMatchObject({instrument:'EQP-INCUBATOR',temperature:{value:37,unit:'C'},co2Percent:5})
  expect((await record(incubations[0].details.instrument)).payload.kind).toBe('equipment')
  const washes=p.events.filter((e:any)=>e.event_type==='wash')
  expect(washes).toHaveLength(2)
  for(const event of washes){expect(event.details.wells).toEqual(targets);expect(event.details.cycles).toBe(1);expect(event.details.remove_after).toBe(true)}
  const transfers=p.events.filter((e:any)=>e.event_type==='transfer')
  expect(transfers).toHaveLength(1)
  const transfer=transfers[0].details
  expect(transfer.channels).toBe(8);expect(transfer.dest_wells).toEqual(targets);expect(transfer.volume.value).toBe(100)
  const trough=Object.values(states[reservoir.labwareId]) as any[]
  expect(trough).toHaveLength(1);expect(trough[0].volume_uL).toBe(6800)
  const stain=p.events.find((e:any)=>e.event_type==='add_material'&&e.details.labwareId===reservoir.labwareId)
  expect(stain.details.volume.value).toBe(10000);expect(stain.details.wells).toEqual(['1'])
  const stainSpec=await record(stain.details.material_spec_ref.id),savedStain=snapshot('prompt7-saved-spec.json')
  expect(stainSpec.recordId).toBe(savedStain.recordId);expect(stainSpec.payload).toEqual(savedStain.payload)
  const stainRecipe=(await recipeResponse.json()).records.find((r:any)=>r.payload.output_material_spec_ref?.id===stainSpec.recordId)
  expect(stainRecipe.payload.batch.default_output_quantity).toEqual({value:10,unit:'mL'})
  expect(stainRecipe.payload.input_roles.map((r:any)=>r.required_amount)).toEqual([{value:10,unit:'uL'},{value:10,unit:'uL'},{value:9980,unit:'uL'}])
  const catalogues=new Set<string>()
  for(const well of targets){
   const state=states[plate.labwareId][well],before=washed[plate.labwareId][well]
   expect(state.volume_uL).toBe(100)
   const cells=state.materials.find((m:any)=>m.role==='cells')
   expect(cells).toEqual(before.materials.find((m:any)=>m.role==='cells'));expect(cells.count).toBeCloseTo(10000*2**(24/30),8)
   for(const row of state.components)if(row.componentIdentity?.startsWith('record:VPR-')){
    const product=await record(row.componentIdentity.slice('record:'.length));catalogues.add(product.payload.catalog_number)
    const expected=product.payload.catalog_number==='A59688DJ'?99.8:.1
    expect(row.canonicalAmountKind).toBe('uL');expect(row.canonicalAmountValue).toBeCloseTo(expected,8)
    expect(product.payload.documents.length).toBeGreaterThan(0)
    for(const document of product.payload.documents){expect(document.file_ref.sha256).toMatch(/^[a-f0-9]{64}$/);expect((await record(document.data_ref.id)).payload.path).toBe(document.file_ref.stored_path)}
   }
  }
  expect([...catalogues].sort()).toEqual(['A3472S2','A59688DJ','B8209S1'].sort())
  for(const row of 'ABCDEFGH')for(let col=1;col<=12;col++){
   const well=row+col
   if(!targets.includes(well))expect(states[plate.labwareId][well]).toEqual(washed[plate.labwareId][well])
  }
  const branch=await record(fixture.branchGraphId)
  expect(branch.payload.events).toHaveLength(1);expect(branch.payload.labwares).toHaveLength(1)
  const vessel=branch.payload.labwares[0];expect(vessel.addressing.rows).toBe(16);expect(vessel.addressing.columns).toBe(24)
  expect((await record(vessel.productBinding.productId)).payload.catalog_number).toBe('A58941')
  expect(JSON.stringify((await record(vessel.sourceRecordId)).payload)).toContain('LWO:0000132')
  const thread=await context.request.get('/api/ai/threads/event-editor',{headers:{'x-cl-thread-id':fixture.threadId,'x-cl-thread-scope':fixture.runId}})
  expect(thread.ok()).toBe(true)
  const transcript=(await thread.json()).messages.map((m:any)=>m.content).join('\n')
  for(const fragment of ['Place a 96-well plate','Add 100 ul of DMEM','Add 10,000 HepG2','Take us to protocol ingestion','Nile Red'])expect(transcript).toContain(fragment)
  await test.info().attach('scientific-readback',{body:JSON.stringify({run,graph,states,branch},null,2),contentType:'application/json'})
  await page.screenshot({path:test.info().outputPath('continuous-experiment-desktop.png')})
 }finally{await context.close()}
})
