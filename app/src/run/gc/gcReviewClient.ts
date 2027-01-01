import {request} from '../../shared/api/client'
import type {RefComboboxProps} from '../../editor/taptab/RefCombobox'
import type {OntologyRef} from '../../shared/ref'

export interface GcGroupMember {compound_ref:OntologyRef; declared_fraction?:number}
export interface GcGroup {id:string; basis:'unresolved'|'declared-fraction'; members:GcGroupMember[]}
export interface GcAssignment {
 label:string
 /** Present on a single-compound assignment… */
 compound_ref?:OntologyRef
 /** …and this instead on a declared co-eluting GROUP (one measured peak). */
 group?:GcGroup
 expected_rt_min:number; rt_window_min:number; assignment_state:string
 provenance:{source_run_ref:{id:string};source_peak_label:string;source_peak_artifact_ref?:{id:string}}
}
export interface GcReviewState {
 entry:{recordId:string;payload:{sampleName?:string}}
 method:{recordId:string;payload:{analysis?:{compound_assignments?:GcAssignment[]}}}
 package:{recordId:string;payload:{title?:string;storageDeviceId?:string;directoryKey?:string}}
 runs:Array<{recordId:string;status:string;title:string}>
 policy:{areaUnits?:Record<string,number>;areaRejectField?:string;title:string;methodNotes:string;parameterSchema:Record<string,unknown>;assignmentSchema:{properties:{rtWindowMin:{default:number}}};identitySearch:RefComboboxProps['suggestionPlan'];outputs:{signal:string;peaks:string};peakFields:Record<string,string>;peakColumns:Array<{field:string;label:string}>}
}
export interface GcCompiled {draftId:string;revision:number;reviewHash:string;canAccept:boolean;diagnostics:Array<{message:string}>;result:{analysisRunId?:string;assignment?:GcAssignment}}
export const gcReviewApi={
 load:(entryId:string,measurementId?:string)=>request<GcReviewState>(measurementId?`/gc-review/measurements/${encodeURIComponent(measurementId)}`:`/gc-review/entries/${encodeURIComponent(entryId)}`),
 compile:(intent:Record<string,unknown>)=>request<GcCompiled>('/drafts/compile',{method:'POST',body:JSON.stringify({adapter:'gc-review',intent})}),
 accept:(draft:GcCompiled)=>request<GcCompiled['result']>('/drafts/accept',{method:'POST',body:JSON.stringify({draftId:draft.draftId,revision:draft.revision,reviewHash:draft.reviewHash})}),
}
