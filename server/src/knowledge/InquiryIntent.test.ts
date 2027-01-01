import { expect, it } from 'vitest';
import { InquiryProposals } from './InquiryProposal.js';
import type { RecordEnvelope } from '../types/RecordEnvelope.js';

const entry = (id:string,type:string,questionId?:string) => ({id,type,questionId,text:id});
const entries = [entry('q','question'),entry('h','hypothesis','q'),entry('o','observation','q'),
  entry('second','question'),entry('other','observation','second')];
const study = (inquiry:object[]=entries) => ({recordId:'STU-test',schemaId:'study',meta:{contentSha:'v1'},
  payload:{kind:'study',inquiry}} as unknown as RecordEnvelope);
const proposal = {operation:'propose_interpretation',questionId:'E1',hypothesisId:'E2',observationIds:['E3'],
  text:'One paired comparison.',bearing:'inconclusive',limitations:['One sample'],uncertainty:'Does it repeat?'};
const read = async()=>null;
const actor = 'reviewer';

it('compiles all nine operations including a new question and a first hypothesis',async()=>{
 const service = new InquiryProposals();
 for(const [operation,type] of Object.entries({propose_question:'question',propose_hypothesis:'hypothesis',
   propose_prediction:'prediction',record_observation:'observation',identify_gap:'gap',record_decision:'decision',
   propose_investigation:'intent',revise_hypothesis:'hypothesis',propose_interpretation:'interpretation'})){
   const initial = operation==='propose_question' ? [] : operation==='propose_hypothesis' ? entries.slice(0,1) : entries;
   const input=type==='interpretation'?proposal:{operation,text:'An entry',...(initial.length ? {questionId:'q'}:{}),
      ...(operation==='revise_hypothesis'?{hypothesisId:'h',rationale:'New evidence'}:{})};
   const {draft}=await service.compileChat(study(initial),actor,'model',input,read);
   expect(draft.type).toBe(type);
   expect(await service.review(String(draft.id),study(initial),{inquiry:[...initial,draft]},actor,read)).toMatchObject({edited:false,model:'model'});
 }
});

it('keeps a reviewed interpretation bound to the evidence, actor and revision',async()=>{
 const service=new InquiryProposals();
 const project=study();
 const {draft}=await service.compileChat(project,actor,'model',proposal,read);
 expect(draft.basis).toEqual(['h','o']);
 const review=(edits:object={},user=actor)=>service.review(String(draft.id),project,{inquiry:[...entries,{...draft,...edits}]},user,read);
 await expect(review({basis:['o']})).rejects.toThrow();
 await expect(service.review(String(draft.id),{...project,meta:{...project.meta,contentSha:'v2'}},{inquiry:[...entries,draft]},actor,read)).rejects.toThrow(/stale/);
 await expect(review({},'another')).rejects.toThrow();
 await expect(review({text:'Reviewed'})).resolves.toMatchObject({edited:true});
 service.reject(String(draft.id),project,actor);
 await expect(review()).rejects.toThrow(/stale/);
});

it('refuses unsupported, cross-question, incomplete and superseded assessments',async()=>{
 const service=new InquiryProposals();
 for(const change of [{observationIds:[]},{observationIds:['other']},{observationIds:['q']},
  {limitations:[]},{uncertainty:''},{bearing:'proof'},{targetRecordId:'forged'},{hypothesisId:'o'}]){
   await expect(service.compileChat(study(),actor,'model',{...proposal,...change},read)).rejects.toThrow();
 }
 await expect(service.compileChat(study([...entries,{...entry('h2','hypothesis','q'),revises:'h'}]),actor,'model',proposal,read)).rejects.toThrow(/current hypothesis/);
});
