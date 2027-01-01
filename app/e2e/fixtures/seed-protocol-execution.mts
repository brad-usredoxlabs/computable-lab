/** Private native method library fixture. No scientist record is selected. */
import assert from 'node:assert/strict'
import {recordHarness,create} from '../../../server/src/contracts/recordHarness.ts'
import {RecordRevisionService,revisionRef} from '../../../server/src/revisions/RecordRevisionService.ts'
import {FormDraftService} from '../../../server/src/drafts/FormDraftService.ts'
import {ChatTaskService} from '../../../server/src/agent-runtime/ChatTaskService.ts'
import {taskRoot} from '../../../server/src/agent-runtime/WorkspaceTaskEntry.ts'
const {root,suffix}=JSON.parse(process.argv[2]!)
assert(/^[A-Z0-9]+$/.test(suffix));assert(/^\/home\/brad\/\.local\/state\/computable-(5174|5193)\/preview-data\/worktrees\/main$/.test(root))
const actor='USR-CC08D-'+suffix,runId='RUN-cc08d-'+suffix,freshRunId='RUN-cc08d-fresh-'+suffix,graphId='EVG-cc08d-base-'+suffix,freshGraphId='EVG-cc08d-fresh-'+suffix
const h=await recordHarness(root),ids:string[]=[]
try{
 assert.equal(await h.ctx.store.get(actor),null)
 const save=async(schema:string,payload:any)=>{const record=await create(h.ctx,schema,payload);ids.push(record.recordId);await h.ctx.authorizationService.ensureOwnerPolicy(record,actor);return record}
 await save('user',{kind:'user',recordId:actor,username:'cc08d-'+suffix.toLowerCase(),displayName:'BROWSER TEST CC08D',email:'cc08d-'+suffix.toLowerCase()+'@example.test',status:'active'})
 const plate=(id:string)=>({labwareId:id,labwareType:'plate_96',name:id,addressing:{type:'grid',rows:8,columns:12,rowLabels:['A','B','C','D','E','F','G','H'],columnLabels:Array.from({length:12},(_,i)=>String(i+1))},geometry:{maxVolume_uL:300,minVolume_uL:10,wellShape:'round'}})
 for(const [run,graph,resource] of [[runId,graphId,'origin-plate'],[freshRunId,freshGraphId,'fresh-plate']]){
  await save('event-graph',{kind:'event-graph',id:graph,name:'BROWSER TEST CC08D baseline',runId:run,status:'draft',events:[],labwares:[plate(resource)],methodContext:{runId:run,vocabId:'liquid-handling/v1',platform:'manual',deckVariant:'manual_freeform',locked:false},editorLayout:{surface:'event-editor/v1',placements:[{placementId:'pl-'+resource,labwareId:resource,location:{kind:'lawn',xMm:16,yMm:16},orientation:'landscape'}]}})
  await save('run',{kind:'run',recordId:run,title:'BROWSER TEST CC08D '+resource,status:'planned',createdBy:actor,methodEventGraphId:graph})
 }
 const revisions=new RecordRevisionService(h.ctx.store),native=new FormDraftService(h.ctx,actor)
 const stepGraph=await save('event-graph',{kind:'event-graph',id:'EVG-cc08d-step-'+suffix,events:[{eventId:'effect',event_type:'add_material',details:{labwareId:'origin-plate',wells:['A1'],volume:{value:10,unit:'uL'}}},{eventId:'mix',event_type:'mix',details:{labwareId:'origin-plate',wells:['A1'],duration:'PT1M'}}],labwares:[]})
 const graphPin=revisionRef((await revisions.capture(stepGraph,actor,'derivation')).recordId)
 const source=await save('protocol',{kind:'protocol',recordId:'PRT-cc08d-'+suffix,title:'BROWSER TEST CC08D source',createdBy:actor,roles:{labwareRoles:[{roleId:'sample-plate',description:'Sample plate'}]},parameters:[{name:'dose',type:'number',default:10,unit:'uL',required:true,constraints:{minimum:1,maximum:100}}],steps:[{stepId:'step-1',ordinal:1,kind:'other',label:'Add buffer',intent:{semanticVerb:{canonical:'prepare'}},subGraphRef:{kind:'record',type:'event-graph',id:stepGraph.recordId,revisionRef:graphPin}}]})
 const local=await native.compile({adapter:'local-method',intent:{operation:'save-local-method',runId,sourceId:source.recordId,edits:[],review:{rationale:'Reviewed disposable publication fixture',substitutions:[]}}});assert(local.canAccept,JSON.stringify(local.diagnostics));
 const saved=await native.accept({draftId:local.draftId,revision:local.revision,reviewHash:local.reviewHash})
 let freshLeadId:string|undefined
 for(const run of [runId,freshRunId]){
  const review=run===runId?local:await native.compile({adapter:'local-method',intent:{operation:'save-local-method',runId:run,sourceId:source.recordId,edits:[],review:{rationale:'Fresh-run independent lead',substitutions:[]}}});
  if(run!==runId){assert(review.canAccept,JSON.stringify(review.diagnostics));const lead=await native.accept({draftId:review.draftId,revision:review.revision,reviewHash:review.reviewHash});freshLeadId=String(lead.localProtocolId)}
  const attach=await native.compile({adapter:'workstate',intent:{operation:'compose-workstate',tabs:[{surface:'run-plan',target:{recordId:run},protocol:{savedReviewId:review.draftId,attach:true}}],activeTab:{index:0}}});assert(attach.canAccept,JSON.stringify(attach.diagnostics));await native.accept({draftId:attach.draftId,revision:attach.revision,reviewHash:attach.reviewHash})
 }
 const intent={operation:'publish-method',runId,sourceId:saved.localProtocolId,sourceRevisionRef:saved.localProtocolRevisionRef,title:'Reusable CC08D '+suffix,rationale:'Reviewed library publication',roleAssignments:[{category:'labware',sourceId:'origin-plate',roleId:'sample-plate'}],parameterBindings:[{stepId:'step-1',eventId:'effect',path:'/details/volume/value',parameter:'dose'}]}
 const publication=await native.compile({adapter:'protocol-publication',intent});assert(publication.canAccept,JSON.stringify(publication.diagnostics));const published=await native.accept({draftId:publication.draftId,revision:publication.revision,reviewHash:publication.reviewHash});
 const attach=await native.compile({adapter:'workstate',intent:{operation:'compose-workstate',tabs:[{surface:'run-plan',target:{recordId:freshRunId},protocol:{recordId:published.localProtocolId,attach:true}}],activeTab:{index:0}}});assert(attach.canAccept,JSON.stringify(attach.diagnostics));await native.accept({draftId:attach.draftId,revision:attach.revision,reviewHash:attach.reviewHash});
 const build=await native.compile({adapter:'protocol-instantiation',intent:{operation:'instantiate-method',runId:freshRunId,methodId:published.localProtocolId,bindings:{labware:[{roleId:'sample-plate',labwareId:'fresh-plate'}]},parameters:{dose:10}}});assert(build.canAccept,JSON.stringify(build.diagnostics));await native.accept({draftId:build.draftId,revision:build.revision,reviewHash:build.reviewHash});
 const threadId='cc08d-'+suffix,executionIntent={operation:'start-execution',runId:freshRunId,commandId:'start-'+suffix,observedAt:new Date().toISOString()};
 await new ChatTaskService(h.ctx,taskRoot(h.ctx)).run(actor,'Start recording this reviewed run','run-workspace',{runId:freshRunId,eventGraphId:freshGraphId,labwares:[],eventSummary:'Saved method plan',availableVerbs:[],journeyThread:{endpoint:'event-editor',scope:freshRunId,threadId,messageId:'start-'+suffix,originRoute:'/runs/'+freshRunId+'?mode=execute'}},async()=>({success:true,events:[],runExecutionProposal:executionIntent,notes:['Review the pinned plan before recording execution.']}),()=>{});
 console.log(JSON.stringify({actor,runId:freshRunId,graphId:freshGraphId,sourceRunId:runId,sourceGraphId:stepGraph.recordId,methodId:published.localProtocolId,sourceMethodId:saved.localProtocolId,sourceId:source.recordId,threadId,ids}))
}finally{await h.close()}
