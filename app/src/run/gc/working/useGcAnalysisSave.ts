import {useEffect,useRef,useState} from 'react';
import {v4 as uuid} from 'uuid';
import {useAgentTask} from '../../../agent/AgentTaskProvider';
import {apiClient} from '../../../shared/api/client';
import type {GcDecisionView} from '../../../../../server/src/analysis/GcDecisionTypes';
import type {useWorkingGc} from './useWorkingGc';
type Compiled=Awaited<ReturnType<typeof apiClient.compileWorkstateDraft>>;
export type AnalysisScientificReview=GcDecisionView['snapshot'] & Omit<GcDecisionView,'snapshot'|'ref'> & {decisionRef:GcDecisionView['ref']};
export interface SavedGcAnalysis {reportId:string;reportRef:GcDecisionView['ref'];decisionHash:string;evidenceHash:string;scientificReview:AnalysisScientificReview}
const reviewOf=(compiled:Compiled)=>compiled.result?.scientificReview as AnalysisScientificReview|undefined;
const refOf=(c:Compiled)=>({draftId:c.draftId,revision:c.revision,reviewHash:c.reviewHash});
const failure=(c:Compiled)=>c.diagnostics?.map(d=>d.message).join(' ')||'The analysis needs attention before it can be saved.';
/** Save is the one commitment boundary. Neither freezing nor previewing a
 * native write plan asserts that a scientist reviewed or signed its values. */
export function useGcAnalysisSave(model:ReturnType<typeof useWorkingGc>){
 const task=useAgentTask(),[compiled,setCompiled]=useState<Compiled|null>(null),[saved,setSaved]=useState<SavedGcAnalysis|null>(null),[busy,setBusy]=useState(false),[error,setError]=useState(''),[notice,setNotice]=useState('');
 const flight=useRef(false),pendingAcceptance=useRef<Compiled|null>(null),freeze=useRef<{key:string;requestId:string;decision?:GcDecisionView}>(),observed=useRef('');
 const scope=task?.interaction?.actionId,reviewKey=JSON.stringify(task?.interaction?.review);
 useEffect(()=>{let live=true;if(!task||flight.current||observed.current===scope+reviewKey)return;observed.current=scope+reviewKey;
  const last=task.interaction?.workingValues.lastAccepted as {operation?:string;result?:SavedGcAnalysis}|undefined;
  if(last?.operation==='save-working-analysis'&&last.result?.reportId)setSaved(last.result);
  if(task.interaction?.review)void task.draftTransport.restore().then(value=>{if(live&&value&&reviewOf(value.compiled)){if(task.interaction?.status==='saving')pendingAcceptance.current=value.compiled;setCompiled(value.compiled)}}).catch(cause=>{if(live)setError((cause as Error).message)});
  return()=>{live=false};
 },[scope,reviewKey,busy]);
 const accept=async(value:Compiled)=>{
  if(!task)throw new Error('The analysis controller is unavailable.');
  pendingAcceptance.current=value;
  const result=await task.draftTransport.accept(refOf(value));
  if(!result.reportId)throw new Error('The Save returned no analysis report. Retry the original Save to recover its receipt.');
  setSaved(result as unknown as SavedGcAnalysis);setCompiled(null);pendingAcceptance.current=null;freeze.current=undefined;
  setNotice('Analysis saved. The report and exports retain these exact values.');
 };
 const start=async()=>{
  if(!task||!model.session||!model.evidence||flight.current)return;
  flight.current=true;setBusy(true);setError('');setNotice('Preparing the displayed analysis for Save…');
  try{
   await model.flush();
   if(pendingAcceptance.current){await accept(pendingAcceptance.current);return}
   const key=JSON.stringify([scope,model.session.version,model.evidence.evidenceHash]);
   if(freeze.current?.key!==key)freeze.current={key,requestId:uuid()};
   const attempt=freeze.current;
   const decision=attempt.decision??await task.freezeAnalysis({operation:'freeze-working-analysis',expectedVersion:model.session.version,evidenceHash:model.evidence.evidenceHash},attempt.requestId);attempt.decision=decision;
   const value=await task.draftTransport.compile({adapter:'gc-review',intent:{operation:'save-working-analysis',decisionRef:decision.ref}});
   setCompiled(value);
   if(!value.canAccept)throw new Error(failure(value));
   if(reviewOf(value)?.policy.additionalReview)setNotice('Review the numbers and scope before saving.');else await accept(value);
  }catch(cause){setError((cause as Error).message);setNotice('')}
  finally{flight.current=false;setBusy(false)}
 };
 const confirm=async(password:string)=>{
  if(!task||!compiled||flight.current)return;
  flight.current=true;setBusy(true);setError('');setNotice('Saving the reviewed analysis…');
  try{
   if(pendingAcceptance.current){await accept(pendingAcceptance.current);return}
   const review=reviewOf(compiled);if(!review)throw new Error('The final scientific review is unavailable.');
   const signatureRefs:string[]=[];
   for(const requirement of review.policy.signatureRequirements){
    const signature=await apiClient.createSignature({action:requirement.action,subjectRecordId:review.decisionRef.id,statement:requirement.statement,password});signatureRefs.push(signature.signatureId);
   }
   password='';
   const value=await task.draftTransport.compile({adapter:'gc-review',intent:{operation:'save-working-analysis',decisionRef:review.decisionRef,acknowledgement:{decisionHash:review.decisionHash},signatureRefs}});
   setCompiled(value);
   if(!value.canAccept)throw new Error(failure(value));
   const next=reviewOf(value);if(!next||JSON.stringify(next.policy)!==JSON.stringify(review.policy))throw new Error('The applicable Save policy changed. Review its current requirements before saving.');
   await accept(value);
  }catch(cause){setError((cause as Error).message);setNotice('')}
  finally{flight.current=false;setBusy(false)}
 };
 const back=async()=>{
  if(!task||flight.current)return;flight.current=true;setBusy(true);setError('');
  try{await task.draftTransport.reject();setCompiled(null);freeze.current=undefined;pendingAcceptance.current=null;setNotice('Continue exploring the analysis. Your working data are retained.')}
  catch(cause){setError((cause as Error).message)}finally{flight.current=false;setBusy(false)}
 };
 const review=compiled?reviewOf(compiled):undefined;
 return {start,confirm,back,busy,error,notice,saved,review:review?.policy.additionalReview?review:undefined,pendingReview:!!compiled,stale:!!review&&review.workingVersion!==model.session?.version,retry:!!pendingAcceptance.current};
}
