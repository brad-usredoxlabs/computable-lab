import {mkdtemp,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {expect,it} from 'vitest';
import {CreationJourneyCheckpoint} from './CreationJourneyCheckpoint.js';
import {PendingIntentStore} from './PendingIntentStore.js';
import {clearHeldShorthandIntent,holdShorthandIntent,parseShorthandForChat,peekHeldShorthandIntent,foldAnswersIntoShorthand,compileShorthandDeterministically,composeLabwareHintLookupWithDeck,factRequestId} from '../ai/shorthandChat.js';
import {deriveContextCacheKey} from '../ai/systemPrompt.js';
import type {AgentResult,EditorContext} from '../ai/types.js';
import type {RecordEnvelope,RecordStore} from '../store/types.js';
it('restores and recompiles a prepared stock into only the original 16 addressed wells after restart; stale stock is refused',async()=>{
 const root=await mkdtemp(join(tmpdir(),'cl-stock-return-'));
 const context:EditorContext={labwares:[{labwareId:'plate1',name:'plate1',labwareType:'plate_96'}],eventSummary:'',availableVerbs:[],vocabPackId:'general',runId:'RUN-PREP',
  selectedWells:{labwareId:'plate1',wells:['A2','H5']},journeyThread:{threadId:'thread-prep',endpoint:'event-editor',scope:'RUN-PREP',messageId:'original',originRoute:'/runs/RUN-PREP'}};
 const key=deriveContextCacheKey('run-workspace',context);
 const yaml='intentId: dose-stock\nactions:\n  - action: add_material\n    material: compound in solvent\n    composition:\n      - material: compound\n        role: solute\n        concentration: {value: 1, unit: mM}\n      - material: solvent\n        role: solvent\n    labware: plate1\n    volumeUl: 1\n    targetWells: [E2:H5]\n';
 const fact={label:'compound',reason:'unknown-noun',actionLocation:{actionIndex:0,action:'add_material',argument:'composition'}} as const;
 const payloads:Record<string,Record<string,unknown>>={
  'RUN-PREP':{kind:'run'},MAT:{kind:'material',name:'Compound'},
  MSP:{kind:'material-spec',material_ref:{kind:'record',id:'MAT'},formulation:{composition:[{component_ref:{kind:'record',type:'material',id:'MAT',label:'Compound'},role:'solute',concentration:{value:1,unit:'mM',basis:'molar'}},{component_ref:{kind:'ontology',namespace:'TEST',id:'TEST:solvent',label:'Solvent'},role:'solvent'}]}},
  RCP:{kind:'recipe',output_material_spec_ref:{kind:'record',id:'MSP'}},
  MINST:{kind:'material-instance',name:'1 mM Compound in Solvent',material_ref:{kind:'record',id:'MAT'},material_spec_ref:{kind:'record',id:'MSP'},derivation_ref:{kind:'record',id:'MDER'}},
  MDER:{kind:'material-derivation',outputs:[{kind:'record',id:'MINST'}]},
 };
 const records=new Map(Object.entries(payloads).map(([recordId,payload])=>[recordId,{recordId,schemaId:'test',payload,meta:{contentSha:'r1'}} as RecordEnvelope]));
 const store={get:async(id:string)=>records.get(id)??null,list:async(filter:{kind?:string})=>[...records.values()].filter(r=>!filter.kind||r.payload.kind===filter.kind)} as RecordStore;
 try{
  const service=new CreationJourneyCheckpoint(root,store);
  holdShorthandIntent(key,{yaml,doc:parseShorthandForChat(yaml),clarifications:[fact]});
  const prompt='Add 1uL of 1mM clofibrate in DMSO to wells E2-H5.';
  const result:AgentResult={success:true,events:[],notes:[],toolCalls:[],clarificationRequests:[{id:factRequestId(fact),kind:'material',prompt:'Create stock',origin:'harness',menuProvider:'/m',options:[],absence:{mention:'stock',reason:'Missing'}}]};
  await service.capture('USR-PREP',prompt,'run-workspace',context,result);
  const checkpoint=result.clarificationRequests![0]!.pendingCheckpoint!;
  clearHeldShorthandIntent(key);
  const binding={checkpoint,materialId:'MAT',materialRevision:'r1',preparation:{specId:'MSP',specRevision:'r1',recipeId:'RCP',recipeRevision:'r1',instanceId:'MINST',instanceRevision:'r1',derivationId:'MDER',derivationRevision:'r1'}};
  const reopened=new CreationJourneyCheckpoint(root,store);
  const restored=await reopened.restore('USR-PREP',prompt,'run-workspace',{...context,materialReturn:binding,selectedWells:{labwareId:'plate1',wells:['H12']}});
  expect(restored.selectedWells).toEqual(context.selectedWells);
  const answer={requestId:factRequestId(fact),label:'stock',ref:{kind:'record',type:'material-instance',id:'MINST'}};
  await reopened.run('USR-PREP',prompt,'run-workspace',{...context,materialReturn:binding},async (_context, answers)=>{
    expect(answers).toEqual([answer]);
    return {success:true,events:[],notes:[],toolCalls:[]};
  },[{requestId:'old-medium-answer',label:'Medium',ref:{kind:'record',type:'material',id:'MEDIUM'}},answer]);
  const held=peekHeldShorthandIntent(key)!;
  const actualId=(await import('../ai/shorthandChat.js')).factRequestId(fact);
  const folded=foldAnswersIntoShorthand(held,[{...answer,requestId:actualId}])!;
  const compiled=await compileShorthandDeterministically(folded.doc,{store,searchLabwareByHint:composeLabwareHintLookupWithDeck(context.labwares,undefined),answeredSlots:[{label:'1 mM Compound in Solvent',recordId:'MINST',recordLabel:'1 mM Compound in Solvent',formulationDeclared:true}]});
  expect(folded.doc.actions[0]).not.toHaveProperty('composition');
  expect(folded.bindings.map(binding=>binding.label)).not.toContain('compound');
  expect(compiled?.outcome,JSON.stringify(compiled?.diagnostics)).toBe('complete');
  expect(compiled?.terminalArtifacts.events).toHaveLength(16);
  expect(compiled?.terminalArtifacts.events.every(event=>(event.details as Record<string,unknown>).material_instance_ref)).toBe(true);
  await reopened.acknowledge('USR-PREP',restored);
  const saved=await new PendingIntentStore({rootDir:root,userId:'USR-PREP',endpoint:checkpoint.endpoint,threadId:checkpoint.threadId,scope:checkpoint.scope!}).load(checkpoint.checkpointId);
  expect(saved?.context_deltas?.[0]?.entries[0]?.canonical_value).toBe('record:MINST');
  records.get('MINST')!.meta!.contentSha='r2';
  await expect(reopened.restore('USR-PREP',prompt,'run-workspace',restored)).rejects.toThrow('changed');
 }finally{clearHeldShorthandIntent(key);await rm(root,{recursive:true,force:true});}
});


it.each([false,true])('replaces only the selected action source, with nested ingredients=%s',nested=>{
 const composition=[{material:'Compound',role:'solute',concentration:{value:1,unit:'mM'}},{material:'Solvent',role:'solvent'}];
 const doc=parseShorthandForChat((nested ?
  'intentId: scoped-return\nactions:\n  - action: add_material\n    params:\n      material: Original compound in solvent\n      composition: [{material: Compound, role: solute}, {material: Solvent, role: solvent}]\n    volumeUl: 1\n    targetWells: [E2:H5]\n' :
  'intentId: scoped-return\nactions:\n  - action: add_material\n    composition: [{material: Compound, role: solute}, {material: Solvent, role: solvent}]\n    volumeUl: 1\n    targetWells: [E2:H5]\n'));
 doc.actions.push({action:'add_material',composition,volumeUl:2,targetWells:['A1']});
 const fact={label:'Compound',reason:'unknown-noun',actionLocation:{actionIndex:0,action:'add_material',argument:'composition'}} as const;
 const held={yaml:'',doc,clarifications:[fact],acceptedSource:{recordId:'MINST',label:'Reviewed stock',argument:'material',replacesArguments:['composition']}};
 const folded=foldAnswersIntoShorthand(held,[{requestId:factRequestId(fact),label:'Compound',ref:{kind:'record',type:'material-instance',id:'MINST'}}])!;
 expect(folded.doc.actions[0]).toMatchObject({material:'Reviewed stock',volumeUl:1,targetWells:['E2:H5']});
 expect(folded.doc.actions[0]).not.toHaveProperty('composition');
 if(nested){expect(folded.doc.actions[0].params).not.toHaveProperty('composition');expect(folded.doc.actions[0].params).not.toHaveProperty('material');}
 expect(folded.doc.actions[1]).toEqual(doc.actions[1]);
 expect(folded.bindings).toEqual([{label:'Reviewed stock',ref:'local:MINST'}]);
});
