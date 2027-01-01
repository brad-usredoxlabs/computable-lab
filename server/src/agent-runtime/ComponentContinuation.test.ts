import {afterEach,expect,it,vi} from 'vitest';
import {recordHarness,create,BASE} from '../contracts/recordHarness.js';
import {contentHash,object,token} from '../revisions/RecordRevisionService.js';
import {discoverComponents} from './ComponentCatalogue.js';
import {inspectComponentContinuation,readContinuationSource,ComponentReadinessError,CONTINUATION_SCHEMA,type ContinuationNativeOwner} from './ComponentContinuation.js';
import type {RuntimeAction,RuntimeTask} from './types.js';

const fixtures:Array<Awaited<ReturnType<typeof recordHarness>>>=[];
afterEach(async()=>{vi.restoreAllMocks();for(const f of fixtures.splice(0))await f.close()});
/** Generic typed ports with real schema validation, accepted receipt records,
 * source ACL/revision checks and native verification hooks. No GC semantics. */
async function fixture(combined=false){
 const f=await recordHarness();fixtures.push(f);const actor='USR-CONTRACT',schema=BASE+'workflow/test-reusable-reference.schema.yaml';
 if(!f.ctx.validator.hasSchema(schema))f.ctx.validator.addSchema({$id:schema,type:'object',additionalProperties:false,required:['id','revision'],properties:{id:{type:'string'},revision:{type:'string'}}},schema);
 const source=await create(f.ctx,'material',{kind:'material',id:'MAT-REUSABLE',name:'Declared generic output',domain:'chemical'}),value={id:source.recordId,revision:token(source)!};
 await f.ctx.authorizationService.ensureOwnerPolicy(source,actor);
 const review={draftId:'DRAFT-GENERIC-OUTPUT',revision:1,reviewHash:contentHash('generic-reviewed-output')},result=combined?{completion:{reference:value}}:{reference:value};
 const receipt=await create(f.ctx,'form-draft',{kind:'form-draft',id:review.draftId,actor,revision:1,createdAt:'2026-11-26T12:00:00Z',status:'accepted',input:{adapter:'local-record-creation',taskOwner:{conversationId:'CONVERSATION',taskId:'TASK'},intent:{operation:'publish-fixture'}},compiled:{reviewHash:review.reviewHash,result}});
 await f.ctx.authorizationService.ensureOwnerPolicy(receipt,actor);
 const declaration={version:1 as const,outputs:{identity:{schema,acceptedPaths:['accepted.reference','accepted.completion.reference']}},destinations:[{id:'prepare',component:'formulation-preparation',title:'Prepare using saved identity',bindings:{material:'identity'}}],entry:{requiredInputs:[]}};
 const catalogue=await discoverComponents(f.ctx),producer=catalogue.components.find(c=>c.id==='local-record-creation')!,consumer=catalogue.components.find(c=>c.id==='formulation-preparation')!;
 producer.contract!.continuation=declaration;
 consumer.contract!.inputs={material:{schema,required:true,phase:'review',meaning:'Native-verified saved material identity'}};
 consumer.contract!.continuation={version:1,outputs:{},destinations:[],entry:{requiredInputs:['material']},terminalReason:'Fixture ends here.'};
 const action:RuntimeAction={actionId:'ACTION',adapterId:producer.id,revision:1,capabilityId:producer.capability!.id,surfaceId:producer.surface!.id,input:{},workingValues:{fields:{unsavedNote:'Keep this edit'},receipts:[{review,result:{reference:{id:'MAT-FORGED',revision:'forged'}}}]},status:'pending',createdAt:'now',updatedAt:'now'};
 const task:RuntimeTask={taskId:'TASK',requestId:'REQUEST',prompt:'Use the saved result',context:{},status:'waiting',actions:[action],currentActionId:'ACTION',createdAt:'now',updatedAt:'now'};
 const verify=async(raw:unknown)=>{const input=object(raw),record=await readContinuationSource(f.ctx,actor,String(input.id),String(input.revision));return {sources:[{recordId:record.recordId,revision:token(record)!}]}};
 const owner:ContinuationNativeOwner={verifyReusableOutput:vi.fn(async(_port,value)=>verify(value))},destination:ContinuationNativeOwner={inspectEntry:vi.fn(async inputs=>verify(inputs.material))};
 const spec={implemented:true,owner:producer.owner,capability:producer.capability!.id,surface:producer.surface!.id,nativeReviewAdapter:'local-record-creation',restoration:producer.restoration!,startInputSchema:producer.startInputSchema!,resultType:producer.resultType!,selectionKinds:[],outputs:producer.outputs!,discovery:producer.contract!};
 const inspect=()=>inspectComponentContinuation({ctx:f.ctx,actor,conversationId:'CONVERSATION',task,action,spec,catalogue,owner,destinationOwner:()=>destination});
 const writes=(['create','update','delete'] as const).map(method=>vi.spyOn(f.ctx.store,method));
 return {...f,actor,value,review,receipt,source,action,task,spec,catalogue,consumer,owner,destination,inspect,writes};
}
it.each([false,true])('normalizes accepted output with review null in an open producer; combined save=%s',async combined=>{
 const f=await fixture(combined),before=contentHash({task:f.task,source:await f.ctx.store.get(f.source.recordId)}),snapshot=await f.inspect();
 expect(snapshot).toMatchObject({pendingReview:null,completion:{status:'available'},execution:null,position:{taskStatus:'waiting',sourceActionStatus:'pending',viewedActionId:null},acceptedOutputs:{identity:{status:'ready',value:f.value,receipt:f.review}},destinations:[{component:'formulation-preparation',installed:true,status:'ready',inputs:{material:f.value},executionAuthorized:false,transitionSupported:false}]});
 expect(snapshot.acceptedOutputs.identity!.sources).toEqual(expect.arrayContaining([{recordId:f.receipt.recordId,revision:token(f.receipt)!},{recordId:f.source.recordId,revision:token(f.source)!}]));
 expect(snapshot.acceptedOutputs.identity!.value).not.toEqual({id:'MAT-FORGED',revision:'forged'});
 expect(contentHash({task:f.task,source:await f.ctx.store.get(f.source.recordId)})).toBe(before);
 for(const write of f.writes)expect(write).not.toHaveBeenCalled();
 expect(await f.inspect()).toEqual(snapshot);
});
it.each(['missing','stale','forbidden','incompatible'] as const)('retains a distinct %s output diagnostic and never silently uses an older result',async status=>{
 const f=await fixture(),get=f.ctx.store.get.bind(f.ctx.store);
 f.action.workingValues.receipts=[{review:{...f.review,draftId:'DRAFT-OLDER'}},{review:f.review}];
 if(status==='missing')vi.spyOn(f.ctx.store,'get').mockImplementation(async id=>id===f.source.recordId?null:get(id));
 if(status==='stale')vi.spyOn(f.ctx.store,'get').mockImplementation(async id=>id===f.source.recordId?{...f.source,meta:{...f.source.meta,contentSha:'changed'}}:get(id));
 if(status==='forbidden'){const can=f.ctx.authorizationService.canAccess.bind(f.ctx.authorizationService);vi.spyOn(f.ctx.authorizationService,'canAccess').mockImplementation(async(actor,action,record,...rest)=>record.recordId===f.source.recordId?false:can(actor,action,record,...rest))}
 if(status==='incompatible')vi.mocked(f.owner.verifyReusableOutput!).mockRejectedValue(new ComponentReadinessError('incompatible','The native relationship is invalid.','Select a compatible saved identity.'));
 const snapshot=await f.inspect();
 expect(snapshot.acceptedOutputs.identity).toMatchObject({status,recovery:expect.any(String)});expect(snapshot.acceptedOutputs.identity).not.toHaveProperty('value');expect(snapshot.destinations[0]).toMatchObject({status,inputs:{}});expect(snapshot.completion.status).toBe('unavailable');
 for(const write of f.writes)expect(write).not.toHaveBeenCalled();
});
it('does not infer publication from a pending review or mutable working result',async()=>{
 const f=await fixture();f.action.workingValues.receipts=[];f.action.review=f.review;f.action.workingValues.fields={reference:f.value};
 expect(await f.inspect()).toMatchObject({pendingReview:f.review,completion:{status:'unavailable'},acceptedOutputs:{identity:{status:'missing'}},destinations:[{status:'missing'}]});
 expect(f.owner.verifyReusableOutput).not.toHaveBeenCalled();
});
it('keeps the accepted version available alongside a different pending proposal and unsaved edits',async()=>{
 const f=await fixture();f.action.review={...f.review,draftId:'DRAFT-PENDING-NEXT'};
 expect(await f.inspect()).toMatchObject({pendingReview:f.action.review,acceptedOutputs:{identity:{status:'ready',value:f.value,receipt:f.review}},completion:{status:'available'},destinations:[{status:'ready'}]});
 expect(f.action.workingValues.fields).toEqual({unsavedNote:'Keep this edit'});for(const write of f.writes)expect(write).not.toHaveBeenCalled();
});
it('refuses a malformed latest receipt instead of selecting an older output',async()=>{
 const f=await fixture();f.action.workingValues.receipts=[{review:f.review},{review:{...f.review,revision:'invalid'}}];
 expect(await f.inspect()).toMatchObject({acceptedOutputs:{identity:{status:'incompatible'}}});expect(f.owner.verifyReusableOutput).not.toHaveBeenCalled();
});
it.each(['actor','taskOwner','reviewHash','status','schema','conflicting-paths'] as const)('rejects an accepted-output candidate with invalid %s',async field=>{
 const f=await fixture(),receipt=structuredClone(f.receipt),payload=object(receipt.payload),compiled=object(payload.compiled);
 if(field==='actor')payload.actor='USR-OTHER';
 if(field==='taskOwner')object(payload.input).taskOwner={conversationId:'OTHER',taskId:'TASK'};
 if(field==='reviewHash')compiled.reviewHash='wrong';
 if(field==='status')payload.status='review';
 if(field==='schema')compiled.result={reference:{id:f.source.recordId}};
 if(field==='conflicting-paths')compiled.result={reference:f.value,completion:{reference:{...f.value,id:'MAT-OTHER'}}};
 const get=f.ctx.store.get.bind(f.ctx.store);vi.spyOn(f.ctx.store,'get').mockImplementation(async id=>id===f.receipt.recordId?receipt:get(id));
 expect(await f.inspect()).toMatchObject({acceptedOutputs:{identity:{status:'incompatible'}},destinations:[{status:'incompatible'}]});expect(f.owner.verifyReusableOutput).not.toHaveBeenCalled();
});
it.each(['uninstalled','required-input','schema','native-compatibility'] as const)('keeps installation, port readiness and native consumer %s separate',async scenario=>{
 const f=await fixture();
 if(scenario==='uninstalled')f.consumer.availability.installed=false;
 if(scenario==='required-input')f.consumer.contract!.continuation!.entry.requiredInputs.push('other');
 if(scenario==='schema')f.consumer.contract!.inputs!.material!.schema=BASE+'material.schema.yaml';
 if(scenario==='native-compatibility')vi.mocked(f.destination.inspectEntry!).mockRejectedValue(new ComponentReadinessError('incompatible','Native conditions differ.','Review acquisition compatibility.'));
 const snapshot=await f.inspect();expect(snapshot.completion.status).toBe('available');expect(snapshot.destinations[0]).toMatchObject({status:scenario==='uninstalled'?'unavailable':scenario==='required-input'?'missing':'incompatible',executionAuthorized:false,transitionSupported:false,inputs:{}});
 for(const write of f.writes)expect(write).not.toHaveBeenCalled();
});
it('validates bounded declarations and an explicit terminal boundary',async()=>{
 const f=await fixture(),valid=(raw:unknown)=>f.ctx.validator.validate(raw,CONTINUATION_SCHEMA).valid;
 expect(valid(f.spec.discovery.continuation)).toBe(true);expect(valid(f.consumer.contract!.continuation)).toBe(true);
 expect(valid({...f.spec.discovery.continuation,version:2})).toBe(false);
 expect(valid({...f.spec.discovery.continuation,destinations:[]})).toBe(false);
 expect(valid({...f.spec.discovery.continuation,destinations:Array(9).fill(f.spec.discovery.continuation!.destinations[0])})).toBe(false);
});
