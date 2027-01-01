import {object} from '../revisions/RecordRevisionService.js';

/** Model-facing projection only. The native owner retains the complete context
 * for explicit inspection and all compilation/source checks. No measured rows
 * or working values are truncated. */
export function gcDialogueContext(context:Record<string,unknown>):Record<string,unknown> {
 const {method,acquisition,integration,formProposal,measuredPeaks,...rest}=context;
 const runId=object(context.displayedIntegration).analysisRunId,analysis=object(object(method).analysis);
 const all=Array.isArray(analysis.compound_assignments)?analysis.compound_assignments:[];
 const current=all.filter(item=>object(object(object(item).provenance).source_run_ref).id===runId);
 const {engineProvenance:_engineLog,engineContract:_duplicateContract,...run}=object(integration);
 const {methodRevision:_frozenInputs,...peaks}=object(measuredPeaks);
 const {parameterSchema,...proposal}=object(formProposal),files=object(acquisition).files;
 return {...rest,
  ...(method?{method:{id:object(method).id,name:object(method).name,
   assignments:current.map(value=>{const item=object(value),p=object(item.provenance);return {
    peak:p.source_peak_label,label:item.label,compoundRef:item.compound_ref,group:item.group,
    assignmentState:item.assignment_state,measuredRtMin:item.expected_rt_min,rtWindowMin:item.rt_window_min,
    evidence:object(item.reporting_basis_ref).label,
   }}),historicalAssignmentCount:all.length-current.length,
   standard:analysis.standard}}:{}),
  ...(acquisition?{acquisition:{id:object(acquisition).id,title:object(acquisition).title,storageDeviceId:object(acquisition).storageDeviceId,directoryKey:object(acquisition).directoryKey,fileCount:Array.isArray(files)?files.length:0}}:{}),
  ...(integration?{integration:run}:{}),...(measuredPeaks?{measuredPeaks:peaks}:{}),
  ...(formProposal?{formProposal:{...proposal,parameterSchema}}:{}),
  contextProjection:{meaning:'All current working values, accepted measured rows and reference components are included. Historical method assignments, acquisition file manifests and duplicate engine provenance are omitted. Use inspect_gc_context only when those details are needed.'},
 };
}
