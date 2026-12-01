import {afterEach,expect,it} from 'vitest';
import {mkdir,readFile,writeFile,chmod} from 'node:fs/promises';
import {join} from 'node:path';
import {recordHarness,create} from '../contracts/recordHarness.js';
import {StorageService} from '../storage/StorageService.js';
import {FormDraftService} from '../drafts/FormDraftService.js';
import {SequenceService} from '../sequences/SequenceService.js';
import {binaryHash} from '../sequences/sequenceRuntime.js';
import {ChatTaskService} from './ChatTaskService.js';
import {DnaAlignmentTaskService} from './DnaAlignmentTaskService.js';
import {taskRoot} from './WorkspaceTaskEntry.js';
import {contentHash,object} from '../revisions/RecordRevisionService.js';
const actor='USR-CONTRACT',fixtures:Array<Awaited<ReturnType<typeof recordHarness>>>=[];
afterEach(async()=>{await Promise.all(fixtures.splice(0).map(f=>f.close()))});
const tuple=(d:{draftId:string;revision:number;reviewHash:string})=>({draftId:d.draftId,revision:d.revision,reviewHash:d.reviewHash});
async function setup(version='legacy-v1'){
  const f=await recordHarness();fixtures.push(f);f.ctx.appConfig={analysis:{workflowVersions:{'dna-alignment':version}}} as any;
  const project=await create(f.ctx,'study',{kind:'study',recordId:'STU-DNA-TASK',title:'DNA controller contract',shortSlug:'dna-controller'});await f.ctx.authorizationService.ensureOwnerPolicy(project,actor);
  const storage=join(f.root,'source');await mkdir(storage);f.ctx.storageService=new StorageService([{id:'private',label:'Private test source',kind:'local-mount',mountPath:storage,default:true}]);
  const root=taskRoot(f.ctx),chat=new ChatTaskService(f.ctx,root),binding={endpoint:'sequences' as const,scope:project.recordId,threadId:'dna-contract'},intent={operation:'compose-workstate',tabs:[{surface:'sequence-alignment',target:{recordId:project.recordId}}],activeTab:{index:0}};
  await chat.run(actor,'Import these DNA sequences and align the reviewed collection','sequences',{studyId:project.recordId,labwares:[],availableVerbs:[],eventSummary:'Project DNA',journeyThread:{...binding,messageId:'dna-start',originRoute:'/ingestion/dna/'+project.recordId}},async()=>({success:true,workstateProposal:intent}),()=>{});
  const view=(await chat.attach(actor,binding))!,owner={conversationId:view.state.conversationId,taskId:view.state.activeTaskId!},native=new FormDraftService(f.ctx,actor);if(version==='legacy-v1'){const review=await native.compile({adapter:'workstate',intent,taskOwner:owner});expect(review.canAccept,JSON.stringify(review.diagnostics)).toBe(true);await native.accept(tuple(review));}
  const service=new DnaAlignmentTaskService(f.ctx,root,actor),sequences=new SequenceService(f.ctx,actor);
  const current=async()=>{const view=await service.get(owner.conversationId),task=view.state.tasks[0]!,action=task.actions[0]!;return {view,task,action,scope:{taskId:task.taskId,actionId:action.actionId,expectedRevision:view.state.revision}}};
  const update=async(fields:Record<string,unknown>,source?:unknown)=>{const c=await current();return service.update(owner.conversationId,{...c.scope,expectedActionRevision:c.action.revision,workingValues:{fields,...(source?{source}:{})}})};
  const compile=async(intent:Record<string,unknown>)=>{const c=await current();return service.compileReview(owner.conversationId,{...c.scope,intent})};
  const save=async(compiled:{draftId:string;revision:number;reviewHash:string})=>{const c=await current();return service.save(owner.conversationId,{...c.scope,review:tuple(compiled)})};
  return {...f,root,service,sequences,native,owner,current,update,compile,save,chat,binding};
}
const importIntent={operation:'import_sequences',studyId:'STU-DNA-TASK',sequences:[{label:'16S contract A',alphabet:'iupac_dna',topology:'linear',residues:'AACGTTACGT'},{label:'16S contract B',alphabet:'iupac_dna',topology:'linear',residues:'AACGTACGT'}]};
async function collection(f:Awaited<ReturnType<typeof setup>>){
  const imported=await f.compile(importIntent);expect(imported.compiled.canAccept,JSON.stringify(imported.compiled.diagnostics)).toBe(true);await f.save(imported.compiled);
  const after=await f.current();expect(after.task.status).not.toBe('completed');expect(await f.ctx.store.list({kind:'analysis-run'})).toHaveLength(0);
  const members=(object(after.action.workingValues.fields).selection as string[]).map(id=>({kind:'record',type:'sequence',id}));
  const reviewed=await f.compile({operation:'save_collection',label:'Corrected contract collection',links:{studyId:'STU-DNA-TASK'},members});expect(reviewed.compiled.canAccept,JSON.stringify(reviewed.compiled.diagnostics)).toBe(true);await f.save(reviewed.compiled);
  expect((await f.current()).task.status).not.toBe('completed');expect(await f.ctx.store.list({kind:'analysis-run'})).toHaveLength(0);
}
async function endpoint(f:Awaited<ReturnType<typeof setup>>,executable:string){
  await f.sequences.apply({operation:'configure_endpoint',requestId:'configure-contract-mafft',endpoint:{kind:'sequence-endpoint',id:'SEQEP-DNA-TASK',label:'MAFFT contract',engine:'mafft',runtime:'local',version:'7.526',executable,executableSha256:await binaryHash(executable),threads:1,timeoutSeconds:60}});
  await f.update({...object((await f.current()).action.workingValues.fields),endpoint:'SEQEP-DNA-TASK',parameters:{strategy:'auto',maxIterations:0}});
}

it('retains the original task, working input artifact and exact native review across reattachment without publishing sequences',async()=>{
  const f=await setup(),source={fasta:'>actual source\nAACGTT',sourceRows:[{label:'actual source',residues:'AACGTT',source:{accession:'ACTUAL-INPUT'}}]};
  await f.update({stage:'ingestion',accessions:'ACTUAL-INPUT',label:'Scientist label',selection:[]},source);
  const input=await f.compile(importIntent),first=await f.current();
  const stored=await readFile(join(f.root,'_tasks',actor,f.owner.conversationId+'.json'),'utf8');
  expect(stored).not.toContain(source.fasta);expect(stored).not.toContain('AACGTT');expect(first.action.workingValues.sourceRef).toBeDefined();
  const restored=new DnaAlignmentTaskService(f.ctx,f.root,actor);
  expect(await restored.source(f.owner.conversationId)).toEqual(source);expect((await restored.review(f.owner.conversationId))!.draftId).toBe(input.compiled.draftId);
  expect((await restored.get(f.owner.conversationId)).state.tasks).toHaveLength(1);expect(await f.ctx.store.list({kind:'sequence'})).toHaveLength(0);
  await f.chat.run(actor,'What will MAFFT change?','sequences',{studyId:'STU-DNA-TASK',labwares:[],availableVerbs:[],eventSummary:'Same DNA review',agentTaskTurn:{...f.owner,actionId:first.action.actionId,expectedRevision:first.view.state.revision,purpose:'continue'},journeyThread:{...f.binding,messageId:'dna-question',originRoute:first.view.projection.route}},async()=>({success:true,notes:['MAFFT aligns copies of the pinned inputs.']}),()=>{});
  const after=await f.current();expect(after.action.review?.draftId).toBe(input.compiled.draftId);expect(await f.service.source(f.owner.conversationId)).toEqual(source);
},30000);

it('rejects proposals without publication, refuses stale or foreign-project edits and keeps source authorization',async()=>{
  const f=await setup(),initial=await f.current(),review=await f.compile(importIntent);
  await expect(f.service.update(f.owner.conversationId,{...initial.scope,expectedActionRevision:initial.action.revision??0,workingValues:{fields:{label:'Stale device'}}})).rejects.toThrow(/device|changed/);
  await expect(f.compile({...importIntent,studyId:'STU-OTHER'})).rejects.toThrow(/another project/);
  const c=await f.current();await f.service.reject(f.owner.conversationId,{...c.scope,workingValues:{}});
  expect((await f.native.get(review.compiled.draftId)).status).toBe('rejected');expect(await f.ctx.store.list({kind:'sequence'})).toHaveLength(0);
  await expect(new DnaAlignmentTaskService(f.ctx,f.root,'USR-OTHER').get(f.owner.conversationId)).rejects.toThrow();
},30000);

it('reconciles a lost native Save acknowledgement using its accepted receipt without creating another import',async()=>{
  const f=await setup(),review=await f.compile(importIntent);
  await f.native.accept(tuple(review.compiled));
  const first=await f.service.restoreRead(f.owner.conversationId),before=contentHash(await f.ctx.store.list({kind:'sequence'}));
  await f.service.restoreRead(f.owner.conversationId);
  expect(contentHash(await f.ctx.store.list({kind:'sequence'}))).toBe(before);expect(await f.ctx.store.list({kind:'sequence'})).toHaveLength(2);
  expect(object(first.state.tasks[0]!.actions[0]!.workingValues.fields).stage).toBe('review');expect(first.state.activeTaskId).toBe(f.owner.taskId);
},30000);

it('stages a requested AI revision on the same native review and returns dialogue without publishing DNA',async()=>{
  const f=await setup(),initial=await f.current();
  const proposal={...importIntent,sequences:importIntent.sequences.map((row,index)=>({...row,label:index===0?'Scientist requested label':row.label}))};
  await f.chat.run(actor,'Rename the first provided sequence to Scientist requested label','sequences',{studyId:'STU-DNA-TASK',labwares:[],availableVerbs:[],eventSummary:'Review provided DNA',agentTaskTurn:{...f.owner,actionId:initial.action.actionId,expectedRevision:initial.view.state.revision,purpose:'continue'},journeyThread:{...f.binding,messageId:'dna-revise',originRoute:initial.view.projection.route}},async()=>({success:true,nativeProposal:proposal}),()=>{});
  const state=await f.current(),review=await f.service.review(f.owner.conversationId);
  expect(state.view.state.tasks).toHaveLength(1);expect(state.action.review).toBeDefined();expect(object(object(review).projection).sequences).toEqual(proposal.sequences);
  expect(await f.ctx.store.list({kind:'sequence'})).toHaveLength(0);expect(await f.ctx.store.list({kind:'analysis-run'})).toHaveLength(0);
},30000);

it('rejects member drift at native acceptance and reuses an already accepted Save receipt',async()=>{
  const f=await setup(),imported=await f.compile(importIntent);await f.save(imported.compiled);
  const before=await f.current(),members=(object(before.action.workingValues.fields).selection as string[]).map(id=>({kind:'record',type:'sequence',id}));
  const repeated=await f.service.save(f.owner.conversationId,{...before.scope,review:tuple(imported.compiled)});expect(repeated.state.revision).toBe(before.view.state.revision);
  const reviewed=await f.compile({operation:'save_collection',label:'Pinned review',links:{studyId:'STU-DNA-TASK'},members});
  const record=await f.ctx.store.get(members[0]!.id);expect(record).toBeDefined();const changed=await f.ctx.store.update({envelope:{...record!,payload:{...object(record!.payload),label:'Changed by another device'}},message:'Contract source drift'});expect(changed.success).toBe(true);
  await expect(f.save(reviewed.compiled)).rejects.toThrow(/changed|review|source/i);
  expect(await f.ctx.store.list({kind:'sequence-collection'})).toHaveLength(0);expect(await f.ctx.store.list({kind:'analysis-run'})).toHaveLength(0);
},30000);

it.skipIf(!process.env.CL_TEST_MAFFT)('runs real MAFFT once, verifies residues and maps, returns typed saved artifacts and reloads without execution',async()=>{
  const f=await setup();await collection(f);await endpoint(f,process.env.CL_TEST_MAFFT!);
  const c=await f.current(),finished=await f.service.save(f.owner.conversationId,{...c.scope,input:{operation:'execute-mafft'}});
  expect(finished.state.activeTaskId).toBeNull();const task=finished.state.tasks[0]!,action=task.actions[0]!;
  expect(task.status).toBe('completed');expect(action.boundResult?.type).toBe('DnaAlignmentReference');expect(Object.keys(action.boundResult!.references).sort()).toEqual(['alignmentArtifact','alignmentRun','collectionRevision','methodRevision']);
  const before=contentHash(await f.ctx.store.list({kind:'analysis-run'}));
  await new DnaAlignmentTaskService(f.ctx,f.root,actor).restoreRead(f.owner.conversationId);
  expect(contentHash(await f.ctx.store.list({kind:'analysis-run'}))).toBe(before);expect(await f.ctx.store.list({kind:'analysis-run'})).toHaveLength(1);
  expect(finished.projection.delivery?.payload.nativeSelection).toMatchObject({studyId:'STU-DNA-TASK'});
},60000);

it('preserves a confirmed failed attempt and requires an explicit new attempt, never executing during recovery',async()=>{
  const f=await setup();await collection(f);
  const executable=join(f.root,'failing-mafft');await writeFile(executable,'#!/bin/sh\nif [ "$1" = "--version" ]; then echo "v7.526"; exit 0; fi\necho failed >&2\nexit 1\n');await chmod(executable,0o755);await endpoint(f,executable);
  let c=await f.current();await expect(f.service.save(f.owner.conversationId,{...c.scope,input:{operation:'execute-mafft'}})).rejects.toThrow();
  const before=contentHash(await f.ctx.store.list({kind:'analysis-run'}));await f.service.restoreRead(f.owner.conversationId);expect(contentHash(await f.ctx.store.list({kind:'analysis-run'}))).toBe(before);
  c=await f.current();expect(object(c.action.workingValues.execution).phase).toBe('failed');expect(c.task.status).not.toBe('completed');
  await expect(f.service.save(f.owner.conversationId,{...c.scope,input:{operation:'execute-mafft'}})).rejects.toThrow(/failed|attempt/);
  c=await f.current();await expect(f.service.save(f.owner.conversationId,{...c.scope,input:{operation:'execute-mafft',newAttempt:true}})).rejects.toThrow();expect(await f.ctx.store.list({kind:'analysis-run'})).toHaveLength(2);
},60000);

it('retains the collection and a recoverable failure when the endpoint disappears before a run is queued',async()=>{
  const f=await setup();await collection(f);
  const executable=join(f.root,'removed-mafft');await writeFile(executable,'#!/bin/sh\necho v7.526\n');await chmod(executable,0o755);await endpoint(f,executable);await writeFile(executable,'#!/bin/sh\necho changed\n');
  const c=await f.current();await expect(f.service.save(f.owner.conversationId,{...c.scope,input:{operation:'execute-mafft'}})).rejects.toThrow();
  const restored=await f.current();expect(restored.action.workingValues.execution).toMatchObject({phase:'failed',runExists:false});expect(restored.action.workingValues.collection).toBeDefined();expect(await f.ctx.store.list({kind:'analysis-run'})).toHaveLength(0);
  await f.update({...object(restored.action.workingValues.fields),endpoint:'SEQEP-DNA-TASK'});
  const again=await f.current();await expect(f.service.save(f.owner.conversationId,{...again.scope,input:{operation:'execute-mafft',newAttempt:true}})).rejects.toThrow();
  expect((await f.current()).action.workingValues.attemptHistory).toHaveLength(1);
},30000);


it('opens the migrated DNA surface deterministically, pins its version and blocks only the configured computation',async()=>{
 const f=await setup('evidence-v2'),initial=await f.current();
 expect(initial.action.workflow).toMatchObject({contractVersion:'evidence-v2',consent:'consequence-based'});
 expect(await f.ctx.store.list({kind:'form-draft'})).toHaveLength(0);
 const bundle=f.ctx.policyBundleService.getBundle('POL-SANDBOX')!;
 const before=structuredClone(bundle.settings);try{
  bundle.settings.operationConsent={...bundle.settings.operationConsent,analyticalPreRun:[{id:'dna-validated-run',component:'dna-alignment',operation:'execute-mafft',disposition:'confirm',reason:'This validated MAFFT run requires pre-execution review.'}]};
  await expect(f.service.save(f.owner.conversationId,{...initial.scope,input:{operation:'execute-mafft'}})).rejects.toThrow(/validated MAFFT/);
  expect(await f.service.chatContext(f.owner.conversationId)).toBeDefined();
  expect(await f.ctx.store.list({kind:'analysis-run'})).toHaveLength(0);
  expect((await f.current()).action.status).toBe('pending');
 }finally{bundle.settings=before}
},90000);

it('enforces current scientific consent inside native DNA acceptance without stranding the pending task',async()=>{
 const f=await setup('evidence-v2'),imported=await f.compile(importIntent);
 expect(imported.compiled.canAccept).toBe(true);
 const bundle=f.ctx.policyBundleService.getBundle('POL-SANDBOX')!,before=structuredClone(bundle.settings);
 try{
  bundle.settings.operationConsent={...bundle.settings.operationConsent,scientificCommitments:[{id:'dna-sign-import',component:'dna-alignment',operation:'import_sequences',reason:'Sign these imported sequences.',signature:{action:'reviewed',statement:'I confirm these sequence identities.'}}]};
  await expect(f.save(imported.compiled)).rejects.toThrow(/signature/);
  await expect(f.native.accept(tuple(imported.compiled))).rejects.toThrow(/policy changed/);
  const current=await f.compile(importIntent);await expect(f.native.accept(tuple(current.compiled))).rejects.toThrow(/signature/);
  expect((await f.current()).action.status).toBe('pending');
  expect(await f.ctx.store.list({kind:'sequence'})).toHaveLength(0);
 }finally{bundle.settings=before}
 await f.save((await f.compile(importIntent)).compiled);
 expect(await f.ctx.store.list({kind:'sequence'})).toHaveLength(2);
},90000);

it('keeps current protected-run rules effective for a retained legacy workflow',async()=>{
 const f=await setup(),current=await f.current(),bundle=f.ctx.policyBundleService.getBundle('POL-SANDBOX')!,before=structuredClone(bundle.settings);
 try{
  bundle.settings.operationConsent={...bundle.settings.operationConsent,analyticalPreRun:[{id:'legacy-current-policy',component:'dna-alignment',operation:'execute-mafft',disposition:'deny',reason:'Current policy forbids this protected computation.'}]};
  await expect(f.service.save(f.owner.conversationId,{...current.scope,input:{operation:'execute-mafft'}})).rejects.toThrow(/Current policy forbids/);
  expect(await f.ctx.store.list({kind:'analysis-run'})).toHaveLength(0);expect((await f.current()).action.workflow?.contractVersion).toBe('legacy-v1');
 }finally{bundle.settings=before}
},90000);
