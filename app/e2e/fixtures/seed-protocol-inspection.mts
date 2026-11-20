/** Disposable saved-method fixture; every scientific write uses the native
 * validated store or review/Accept service, never a production record. */
import assert from 'node:assert/strict'
import {recordHarness,create} from '../../../server/src/contracts/recordHarness.ts'
import {RecordRevisionService,revisionRef} from '../../../server/src/revisions/RecordRevisionService.ts'
import {FormDraftService} from '../../../server/src/drafts/FormDraftService.ts'
import {ChatTaskService} from '../../../server/src/agent-runtime/ChatTaskService.ts'
import {join} from 'node:path'
const {root,suffix}=JSON.parse(process.argv[2]!)
assert(/^[A-Z0-9]+$/.test(suffix))
assert(/^\/home\/brad\/\.local\/state\/computable-(5174|5193)\/preview-data\/worktrees\/main$/.test(root))
const actor='USR-CC08B-'+suffix,runId='RUN-cc08b-'+suffix,graphId='EVG-cc08b-base-'+suffix
const h=await recordHarness(root),ids:string[]=[]
try{
 assert.equal(await h.ctx.store.get(actor),null)
 const save=async(schema:string,payload:any)=>{const record=await create(h.ctx,schema,payload);ids.push(record.recordId);await h.ctx.authorizationService.ensureOwnerPolicy(record,actor);return record}
 await save('user',{kind:'user',recordId:actor,username:'cc08b-'+suffix.toLowerCase(),displayName:'BROWSER TEST CC08B',email:'cc08b-'+suffix.toLowerCase()+'@example.test',status:'active'})
 const plate=(id:string)=>({labwareId:id,labwareType:'plate_96',name:id,addressing:{type:'grid',rows:8,columns:12,rowLabels:['A','B','C','D','E','F','G','H'],columnLabels:Array.from({length:12},(_,i)=>String(i+1))},geometry:{maxVolume_uL:300,minVolume_uL:10,wellShape:'round'}})
 const add=(value:number,wells=['A1'])=>({eventId:'effect',event_type:'add_material',details:{labwareId:'plate1',wells,volume:{value,unit:'uL'}}})
 await save('event-graph',{kind:'event-graph',id:graphId,name:'BROWSER TEST CC08B baseline',runId,status:'draft',events:[{...add(100,['A1','H12']),eventId:'seed'}],labwares:[plate('plate1'),plate('target')],methodContext:{runId,vocabId:'liquid-handling/v1',platform:'manual',deckVariant:'manual_freeform',locked:false},editorLayout:{surface:'event-editor/v1',placements:['plate1','target'].map((id,i)=>({placementId:'placement-'+id,labwareId:id,location:{kind:'lawn',xMm:16+i*155,yMm:16},orientation:'landscape'}))}})
 await save('run',{kind:'run',recordId:runId,title:'BROWSER TEST CC08B replay',status:'planned',createdBy:actor,methodEventGraphId:graphId})
 const revisions=new RecordRevisionService(h.ctx.store),native=new FormDraftService(h.ctx,actor)
 const methods=[]
 for(let method=0;method<2;method++){
  const events=method===0?[add(100),{eventId:'effect',event_type:'transfer',details:{source_labwareId:'plate1',source_wells:['A1'],dest_labwareId:'target',dest_wells:['A1'],volume:{value:50,unit:'uL'}}},{eventId:'effect',event_type:'aspirate',details:{labwareId:'plate1',wells:['A1'],volume:{value:25,unit:'uL'}}},{eventId:'effect',event_type:'wash',details:{labwareId:'target',wells:['A1']}},{eventId:'effect',event_type:'mix',details:{labwareId:'plate1',duration:'5 min',rpm:400,mode:'orbital_shaking'}}]:[add(20,['B2'])]
  const labels=method===0?['Add 100 uL','Transfer 50 uL','Aspirate 25 uL','Wash target','Mix plate']:['Add 20 uL elsewhere'],steps=[]
  for(let i=0;i<events.length;i++){
   const graph=await save('event-graph',{kind:'event-graph',id:`EVG-cc08b-${suffix}-${method}-${i}`,name:'BROWSER TEST CC08B realization',events:[events[i]],labwares:[]})
   const pin=revisionRef((await revisions.capture(graph,actor,'derivation')).recordId)
   steps.push({stepId:'step-'+(i+1),ordinal:i+1,kind:'other',label:labels[i],intent:{semanticVerb:{canonical:'prepare'}},subGraphRef:{kind:'record',type:'event-graph',id:graph.recordId,revisionRef:pin}})
  }
  if(method===0){steps.push({stepId:'documentation',ordinal:6,kind:'other',label:'Read notes',intent:{semanticVerb:{canonical:'observe'}},realizationMode:'documentation-only'} as any);steps.push({stepId:'missing',ordinal:7,kind:'other',label:'Not realized yet',intent:{semanticVerb:{canonical:'prepare'}}} as any)}
  const source=await save('protocol',{kind:'protocol',recordId:`PRT-cc08b-${suffix}-${method}`,title:'BROWSER TEST CC08B method '+method,createdBy:actor,steps})
  const review=await native.compile({adapter:'local-method',intent:{operation:'save-local-method',runId,sourceId:source.recordId,edits:[],review:{rationale:'Reviewed disposable inspection fixture',substitutions:[]}}})
  assert(review.canAccept,JSON.stringify(review.diagnostics));ids.push(review.draftId)
  const saved=await native.accept({draftId:review.draftId,revision:review.revision,reviewHash:review.reviewHash})
  const attach=await native.compile({adapter:'workstate',intent:{operation:'compose-workstate',tabs:[{surface:'run-plan',target:{recordId:runId},protocol:{savedReviewId:review.draftId,attach:true}}],activeTab:{index:0}}})
  assert(attach.canAccept,JSON.stringify(attach.diagnostics));ids.push(attach.draftId)
  await native.accept({draftId:attach.draftId,revision:attach.revision,reviewHash:attach.reviewHash})
  methods.push({id:saved.localProtocolId,revisionRef:saved.localProtocolRevisionRef,sourceId:source.recordId})
 }
 // The model result is deterministic, but delivery and restoration use the
 // real Conversation Controller (a bare mocked SSE reply cannot survive IO).
 const threadId='cc08b-'+suffix
 await new ChatTaskService(h.ctx,join(root,'var/ai-threads')).run(actor,'Propose adding 7 uL to H12; leave it pending for review.','run-workspace',{
  runId,eventGraphId:graphId,labwares:[{labwareId:'plate1',name:'plate1',labwareType:'plate_96'}],eventSummary:'Saved baseline',availableVerbs:[],
  journeyThread:{endpoint:'event-editor',scope:runId,threadId,messageId:'pending-'+suffix,originRoute:'/runs/'+runId}
 },async()=>({success:true,events:[{...add(7,['H12']),eventId:'ai-pending'}] as any}),()=>{})
 console.log(JSON.stringify({actor,runId,graphId,methods,ids,threadId}))
}finally{await h.close()}
