import type {AppContext} from '../server.js';
import {object,token} from '../revisions/RecordRevisionService.js';
import {getAnalysisArtifactContent} from './analysisArtifactContent.js';
import {readGcRecord} from './GcWorkflow.js';
import {gcEngineContract} from './GcEngineContract.js';
import {gcDetectionReplay,gcGraphEnvelope,type GcNumericTrace} from './GcPeakDecisions.js';
export interface GcTraceSelection {analysisRunId:string;peakArtifactId:string;signalArtifactId:string;analysisRunRevision?:string;peakRevision?:string;signalRevision?:string;decisionArtifactId?:string;decisionRevision?:string}

export function gcTraceWindow(value:unknown,startMin:number,endMin:number){
 if(!Number.isFinite(startMin)||!Number.isFinite(endMin)||endMin<=startMin)throw new Error('Choose a finite increasing time interval in minutes.');
 const trace=object(value),axis=trace.axis,signal=trace.values,baseline=trace.baseline;
 if(trace.axis_units!=='min'||!Array.isArray(axis)||!Array.isArray(signal)||axis.length!==signal.length||!axis.length)throw new Error('The selected artifact is not a readable GC signal in minutes.');
 if(baseline!==undefined&&(!Array.isArray(baseline)||baseline.length!==axis.length))throw new Error('The saved baseline does not match the saved signal.');
 const samples:number[][]=[];
 for(let i=0;i<axis.length;i++){
  const t=axis[i],s=signal[i],b=Array.isArray(baseline)?baseline[i]:undefined;
  if(typeof t!=='number'||!Number.isFinite(t)||typeof s!=='number'||!Number.isFinite(s)||i>0&&t<=axis[i-1]||b!==undefined&&(typeof b!=='number'||!Number.isFinite(b)))throw new Error('The saved signal contains invalid or unordered samples.');
  if(t>=startMin&&t<=endMin)samples.push([i,t,s,...(b!==undefined?[b]:[])]);
 }
 const max=samples.reduce<number[]|null>((best,row)=>!best||row[2]!>best[2]!?row:best,null);
 return {requestedIntervalMin:[startMin,endMin],signalIntervalMin:[axis[0],axis.at(-1)],columns:['sample_index','time_min','signal',...(baseline!==undefined?['baseline']:[])],signalUnit:trace.value_units??null,samples,sampleCount:samples.length,totalSignalSamples:axis.length,fullResolution:true,truncated:false,maximumSignalSample:max,meaning:'Saved signal samples, not an accepted peak list. A feature outside accepted peak windows is not necessarily baseline. Window statistics do not assign an identity or establish a rejection reason.'};
}

async function readGcTraceEvidence(ctx:AppContext,actor:string,selection:GcTraceSelection){
 const run=await readGcRecord(ctx,actor,selection.analysisRunId,'analysis-run'),payload=object(run.payload),refs=object(object(payload.outputManifest).artifactRefs);
 const {gcReviewPolicy}=await import('./GcReview.js'),outputs=gcReviewPolicy().recipe.outputs;
 if(payload.status!=='succeeded'||object(refs[outputs.peaks]).artifactRecordId!==selection.peakArtifactId||object(refs[outputs.signal]).artifactRecordId!==selection.signalArtifactId)throw new Error('The selected integration or its saved artifacts changed. Refresh the GC review.');
 const signal=await readGcRecord(ctx,actor,selection.signalArtifactId,'analysis-output-artifact'),peak=await readGcRecord(ctx,actor,selection.peakArtifactId,'analysis-output-artifact');
 if(object(object(signal.payload).runRef).id!==run.recordId||object(signal.payload).name!==outputs.signal||object(object(peak.payload).runRef).id!==run.recordId||object(peak.payload).name!==outputs.peaks)throw new Error('The displayed artifacts do not belong to this integration.');
 if(selection.analysisRunRevision&&selection.analysisRunRevision!==token(run)||selection.peakRevision&&selection.peakRevision!==token(peak)||selection.signalRevision&&selection.signalRevision!==token(signal))throw new Error('The selected evidence revisions changed. Resend the question against the current view.');
 const dref=object(signal.payload).dataReferenceRef;if(dref)await readGcRecord(ctx,actor,object(dref).id,'data-reference');
 const read=async(record:typeof signal)=>object(record.payload).inlineValue??(await getAnalysisArtifactContent(ctx,record.recordId)).content;
 const trace=await read(signal) as GcNumericTrace,table=object(await read(peak)),rows=Array.isArray(table.rows)?table.rows.map(object):[];
 // Validate the complete saved axis without returning all samples to the model.
 gcTraceWindow(trace,Number(trace.axis?.[0]),Number(trace.axis?.at(-1)));
 let decisions:Record<string,unknown>|null=null;
 if(selection.decisionArtifactId){
  if(object(refs.peak_decisions).artifactRecordId!==selection.decisionArtifactId)throw new Error('The selected peak-decision artifact changed.');
  const artifact=await readGcRecord(ctx,actor,selection.decisionArtifactId,'analysis-output-artifact');
  if(object(object(artifact.payload).runRef).id!==run.recordId||object(artifact.payload).name!=='peak_decisions'||selection.decisionRevision&&token(artifact)!==selection.decisionRevision)throw new Error('The saved peak decisions changed or belong to another integration.');
  if(object(artifact.payload).dataReferenceRef)await readGcRecord(ctx,actor,object(object(artifact.payload).dataReferenceRef).id,'data-reference');
  decisions=object(await read(artifact));
  const contract=gcEngineContract(payload);
  if(decisions.version!==1||!contract.known||decisions.engine_version!==contract.version||!Array.isArray(decisions.rows))throw new Error('The saved peak decisions do not match the producing engine contract.');
  for(const value of decisions.rows){const row=object(value),index=row.sample_index;if(typeof index!=='number'||!Number.isInteger(index)||index<0||index>=trace.axis.length||row.rt_min!==trace.axis[index])throw new Error('The saved peak decisions do not match the saved signal axis.');}
 }
 return {selection:{...selection,analysisRunRevision:token(run),signalRevision:token(signal),peakRevision:token(peak)},parameters:object(payload.parameters),engineContract:gcEngineContract(payload),trace,table,rows,decisions};
}
export async function inspectGcTrace(ctx:AppContext,actor:string,selection:GcTraceSelection,startMin:number,endMin:number){
 const evidence=await readGcTraceEvidence(ctx,actor,selection),window=gcTraceWindow(evidence.trace,startMin,endMin);
 return {selection:evidence.selection,parameters:evidence.parameters,engineContract:evidence.engineContract,window,peakColumnDefinitions:evidence.table.columns??[],acceptedPeakCount:evidence.rows.length,acceptedPeaksInInterval:evidence.rows.filter(row=>Number(row.end_min??row.rt_min)>=startMin&&Number(row.start_min??row.rt_min)<=endMin),rejectionEvidence:'Use explain_gc_peaks for candidate decisions. Aggregate rejection counts alone cannot establish why a particular feature was excluded.'};
}
export async function inspectGcGraph(ctx:AppContext,actor:string,selection:GcTraceSelection){
 const e=await readGcTraceEvidence(ctx,actor,selection);
 return {selection:e.selection,parameters:e.parameters,engineContract:e.engineContract,graph:gcGraphEnvelope(e.trace),acceptedPeaks:e.rows,peakColumnDefinitions:e.table.columns??[],decisionEvidence:e.decisions?'Saved per-candidate and measured rejection decisions are available through explain_gc_peaks.':'Legacy source: explain_gc_peaks can replay qualified detection against the saved baseline, but cannot invent a measured rejection reason.'};
}
export async function explainGcPeaks(ctx:AppContext,actor:string,selection:GcTraceSelection,startMin:number,endMin:number,includeBelowFloor=false){
 const e=await readGcTraceEvidence(ctx,actor,selection);if(!Number.isFinite(startMin)||!Number.isFinite(endMin)||endMin<=startMin)throw new Error('Choose a finite increasing time interval in minutes.');
 const replay=gcDetectionReplay(e.trace,e.parameters,e.engineContract.known?e.engineContract.detection:null),saved=Array.isArray(e.decisions?.rows)?e.decisions.rows.map(object):[];
 const inRange=(row:Record<string,unknown>)=>Number(row.rt_min)>=startMin&&Number(row.rt_min)<=endMin;
 const all=(replay.decisions??[]).filter(inRange),below=all.filter(row=>row.status==='below_detection_floor'),visible=(row:Record<string,unknown>)=>inRange(row)&&(includeBelowFloor||row.status!=='below_detection_floor');
 return {selection:e.selection,parameters:e.parameters,engineContract:e.engineContract,graph:gcGraphEnvelope(e.trace,startMin,endMin),acceptedPeaks:e.rows.filter(row=>Number(row.end_min??row.rt_min)>=startMin&&Number(row.start_min??row.rt_min)<=endMin),candidateFilter:{includeBelowFloor,belowFloorCandidates:below.length,strongestBelowFloor:below.reduce<Record<string,unknown>|null>((best,row)=>!best||Number(row.height_pa)>Number(best.height_pa)?row:best,null),meaning:'All above-floor candidates are returned. Request includeBelowFloor=true for the complete below-floor list; no fixed row cap is applied.'},savedDecisions:saved.filter(visible),detectionReplay:{...replay,...(replay.available?{decisions:all.filter(visible)}:{})},limitations:['A replay explains detection on the saved baseline. Only saved native decisions establish measured rejection reasons.','Candidate/accepted peaks are not confirmed chemical identities.','Use inspect_gc_trace for every saved sample if detailed shape arithmetic is needed.']};
}
