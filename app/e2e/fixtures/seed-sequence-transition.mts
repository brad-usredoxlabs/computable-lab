import assert from 'node:assert/strict'
import {recordHarness,create} from '../../../server/src/contracts/recordHarness.ts'
import {createRecordStore} from '../../../server/src/store/RecordStoreImpl.ts'
import {AuthorizationService} from '../../../server/src/security/AuthorizationService.ts'
import {fileURLToPath} from 'node:url'
import {SequenceLibraryTaskService} from '../../../server/src/agent-runtime/SequenceLibraryTaskService.ts'
import {DnaAlignmentTaskService} from '../../../server/src/agent-runtime/DnaAlignmentTaskService.ts'
import {taskRoot} from '../../../server/src/agent-runtime/WorkspaceTaskEntry.ts'
const {directory,suffix}=JSON.parse(process.argv[2]!)
assert(/^\/tmp\/computable-stage5-[a-zA-Z0-9-]+$/.test(directory));assert(/^[A-Z0-9]+$/.test(suffix));const h=await recordHarness(directory+'/data/worktrees/main'),fixtures=[]
try{
 h.ctx.store=createRecordStore(h.ctx.repoAdapter,h.ctx.validator,h.ctx.lintEngine,{seedDir:fileURLToPath(new URL('../../../records/seed',import.meta.url))});h.ctx.authorizationService=new AuthorizationService(h.ctx.store)
 for(const width of [1440,390]){
  const actor=`USR-STAGE5-SEQ-${suffix}-${width}`,record=await create(h.ctx,'user',{kind:'user',recordId:actor,username:`stage5-seq-${suffix.toLowerCase()}-${width}`,displayName:'Stage 5 sequence transition scientist',email:`s5-seq-${suffix.toLowerCase()}-${width}@example.test`,status:'active'});await h.ctx.authorizationService.ensureOwnerPolicy(record,actor)
  const service=new SequenceLibraryTaskService(h.ctx,taskRoot(h.ctx),actor),binding={endpoint:'sequences' as const,scope:'sequence-library',threadId:`s5-seq-${suffix}-${width}`};let view=await service.start({binding,requestId:binding.threadId,projectIds:[]});const conversationId=view.state.conversationId,taskId=view.state.activeTaskId!,actionId=view.state.tasks[0]!.currentActionId!,scope=()=>({taskId,actionId,expectedRevision:view.state.revision})
  view=await service.update(conversationId,{...scope(),workingValues:{fields:{importText:'>Reference one\nACGT\n>Reference two\nACGA',label:'Stage 5 references'}}})
  const tuple=(d:any)=>({draftId:d.draftId,revision:d.revision,reviewHash:d.reviewHash}),imported=await service.compileReview(conversationId,{...scope(),intent:{operation:'import_sequences',sequences:[{label:'Reference one',residues:'ACGT',alphabet:'iupac_dna',topology:'linear'},{label:'Reference two',residues:'ACGA',alphabet:'iupac_dna',topology:'linear'}]}});assert(imported.compiled.canAccept);view=imported.view;view=await service.save(conversationId,{...scope(),review:tuple(imported.compiled)});
  const ids=(view.state.tasks[0]!.actions[0]!.workingValues.fields as any).selection,draft=await service.compileReview(conversationId,{...scope(),intent:{operation:'save_collection',label:'Stage 5 references',members:ids.map((id:string)=>({kind:'record',type:'sequence',id}))}});assert(draft.compiled.canAccept);view=draft.view;view=await service.save(conversationId,{...scope(),review:tuple(draft.compiled)});const ref=(view.state.tasks[0]!.actions[0]!.workingValues.collection as any).revisionRef;
  const independent=await new DnaAlignmentTaskService(h.ctx,taskRoot(h.ctx),actor).start({binding:{...binding,threadId:binding.threadId+'-independent'},requestId:'independent',projectIds:[],collectionRef:ref});fixtures.push({width,actor,conversationId,taskId,actionId,collectionRef:ref,url:view.projection.route,independentUrl:independent.projection.route})
 }
 console.log(JSON.stringify({fixtures}))
}finally{await h.close()}
