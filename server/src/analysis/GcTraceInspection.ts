import type {AppContext} from '../server.js';
import {object,token} from '../revisions/RecordRevisionService.js';
import {getAnalysisArtifactContent} from './analysisArtifactContent.js';
import {readGcRecord} from './GcWorkflow.js';
export interface GcTraceSelection {analysisRunId:string;peakArtifactId:string;signalArtifactId:string;analysisRunRevision?:string;peakRevision?:string;signalRevision?:string}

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

export async function inspectGcTrace(ctx:AppContext,actor:string,selection:GcTraceSelection,startMin:number,endMin:number){
 const run=await readGcRecord(ctx,actor,selection.analysisRunId,'analysis-run'),payload=object(run.payload),refs=object(object(payload.outputManifest).artifactRefs);
 const {gcReviewPolicy}=await import('./GcReview.js'),outputs=gcReviewPolicy().recipe.outputs;
 if(payload.status!=='succeeded'||object(refs[outputs.peaks]).artifactRecordId!==selection.peakArtifactId||object(refs[outputs.signal]).artifactRecordId!==selection.signalArtifactId)throw new Error('The selected integration or its saved artifacts changed. Refresh the GC review.');
 const signal=await readGcRecord(ctx,actor,selection.signalArtifactId,'analysis-output-artifact'),peak=await readGcRecord(ctx,actor,selection.peakArtifactId,'analysis-output-artifact');
 if(object(object(signal.payload).runRef).id!==run.recordId||object(signal.payload).name!==outputs.signal||object(object(peak.payload).runRef).id!==run.recordId||object(peak.payload).name!==outputs.peaks)throw new Error('The displayed artifacts do not belong to this integration.');
 if(selection.analysisRunRevision&&selection.analysisRunRevision!==token(run)||selection.peakRevision&&selection.peakRevision!==token(peak)||selection.signalRevision&&selection.signalRevision!==token(signal))throw new Error('The selected evidence revisions changed. Resend the question against the current view.');
 const dref=object(signal.payload).dataReferenceRef;if(dref)await readGcRecord(ctx,actor,object(dref).id,'data-reference');
 const read=async(record:typeof signal)=>object(record.payload).inlineValue??(await getAnalysisArtifactContent(ctx,record.recordId)).content;
 const window=gcTraceWindow(await read(signal),startMin,endMin),table=object(await read(peak)),rows=Array.isArray(table.rows)?table.rows.map(object):[];
 return {selection:{...selection,analysisRunRevision:token(run),signalRevision:token(signal),peakRevision:token(peak)},parameters:payload.parameters,window,peakColumnDefinitions:table.columns??[],acceptedPeakCount:rows.length,acceptedPeaksInInterval:rows.filter(row=>Number(row.end_min??row.rt_min)>=startMin&&Number(row.start_min??row.rt_min)<=endMin),rejectionEvidence:'Only run-level rejection counts are recorded here. Those counts cannot establish why this particular visible feature was excluded.'};
}
