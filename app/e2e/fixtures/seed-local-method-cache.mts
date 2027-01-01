/** Optional cached-output fixture. All writes use the ordinary validated store;
 * guarded to disposable CC08A actors/runs and their actual uploaded PDF. */
import assert from 'node:assert/strict'
import {createHash} from 'node:crypto'
import {recordHarness} from '../../../server/src/contracts/recordHarness.ts'
import {token} from '../../../server/src/revisions/RecordRevisionService.ts'
import {loadExtractionPrompt} from '../../../server/src/extract/prompts/loader.ts'
import {validateSourceAnnotations} from '../../../server/src/ingestion/ProtocolWorkbenchProjection.ts'
const {root,actor,runId,sourceId}=JSON.parse(process.argv[2]!) as {root:string;actor:string;runId:string;sourceId:string}
assert(/^USR-CC08A-/.test(actor)&&/^RUN-cc08a-/.test(runId))
const h=await recordHarness(root)
try{
 const run=await h.ctx.store.get(runId),user=await h.ctx.store.get(actor),source=await h.ctx.store.get(sourceId)
 assert(user&&run&&source);assert.equal((run.payload as any).createdBy,actor);assert.equal((source.payload as any).kind,'vendor-pdf');assert.match((source.payload as any).file.file_name,/^cc08a-source-/)
 const extractionVersion=loadExtractionPrompt('protocol-source-family').metadata.version
 const hash=(values:string[])=>createHash('sha256').update(JSON.stringify(values)).digest('hex').slice(0,24)
 const candidateId='CAN-source-'+hash([actor,sourceId,token(source)!,extractionVersion]),provenance={documentId:sourceId,pageStart:1}
 const texts=['Prepare the Thermo binding buffer.','For adherent cells only, stain the adherent cells in their plate.','For fixed cells only, fix the cells. For live cells, omit this step.','For suspension cells only, stain suspension cells in a tube.','Observe the selected cells.']
 const candidate={kind:'vendor-protocol-candidate',source:{documentId:sourceId,filename:(source.payload as any).file.file_name,pageCount:1},title:'CC08A source family',sections:[],tables:[],notes:[],outputs:[],diagnostics:[],labware:[],equipment:[],materials:[{id:'mat-buffer',label:'Thermo binding buffer',sourceText:texts[0],provenance,confidence:1}],steps:texts.map((text,i)=>({id:'step-'+(i+1),stepNumber:i+1,sourceText:text,actions:[{actionKind:'other',sourceText:text,provenance}],conditions:{},materials:i===0?['Thermo binding buffer']:[],equipment:[],labware:[],notes:[],branches:[],provenance,confidence:1})),branchAxes:[
  {axisId:'cell-type',question:'Which cells?',choiceKey:'branchSelection',origin:'document_branch',evidence:[{quote:'Alternative cell procedures: adherent cells or suspension cells. Choose one cell type.',page:1}],conditions:[{id:'adherent',label:'Adherent cells',predicate:{op:'equals',path:'$.branchSelection.cell-type',value:'adherent'},then_stepIds:['step-2']},{id:'suspension',label:'Suspension cells',predicate:{op:'equals',path:'$.branchSelection.cell-type',value:'suspension'},then_stepIds:['step-4']}]},
  {axisId:'cell-state',question:'Live or fixed?',choiceKey:'branchSelection',origin:'document_branch',evidence:[{quote:'Fixation is required only for fixed cells; omit fixation for live cells.',page:1}],conditions:[{id:'live',label:'Live cells',predicate:{op:'equals',path:'$.branchSelection.cell-state',value:'live'},then_stepIds:[]},{id:'fixed',label:'Fixed cells',predicate:{op:'equals',path:'$.branchSelection.cell-state',value:'fixed'},then_stepIds:['step-3']}]},
 ]}
 assert.deepEqual(validateSourceAnnotations(candidate as any,(source.payload as any).extractedText),[])
 async function save(recordId:string,schema:string,payload:unknown){const result=await h.ctx.store.create({envelope:{recordId,schemaId:'https://computable-lab.com/schema/computable-lab/workflow/'+schema+'.schema.yaml',payload}});assert(result.success,result.error);const record=(await h.ctx.store.get(recordId))!;assert(await h.ctx.authorizationService.ensureOwnerPolicy(record,actor));return record}
 const saved=await save(candidateId,'vendor-protocol-candidate',candidate),familyDraftId='XDR-workbench-'+hash([actor,runId,candidateId,token(saved)!])
 const family={kind:'protocol',recordId:'PRT-preview',title:'CC08A training source family',roles:{materialRoles:[{roleId:'mat-buffer',description:'Thermo binding buffer'}]},steps:candidate.steps.map((step,i)=>({stepId:step.id,ordinal:i+1,kind:'other',label:step.sourceText,intent:{...(i===0?{materialNeeds:[{need:'mat-buffer'}]}:{}),semanticVerb:{canonical:['prepare','stain','fix','stain','observe'][i]},provenance:[{kind:'record',type:'vendor-protocol-candidate',id:candidateId,pageStart:1}]}}))}
 await save(familyDraftId,'extraction-draft',{kind:'extraction-draft',recordId:familyDraftId,source_artifact:{kind:'file',id:sourceId},status:'pending_review',candidates:[{target_kind:'protocol',draft:family,confidence:1}]})
 console.log(JSON.stringify({candidateId,familyDraftId,extractionVersion}))
}finally{await h.close()}
