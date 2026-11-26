import type {AppContext} from '../server.js';
import {contentHash,object,token} from '../revisions/RecordRevisionService.js';
import {getCompoundClassRegistry,type CompoundClass} from '../registry/CompoundClassRegistry.js';
import {gcMeasuredResult} from './GcWorkflow.js';

export function gcReferenceTable(id:string, order:'table'|'declared-elution'='table') {
 const library=getCompoundClassRegistry().get(id);if(!library?.gcLibrary)throw new Error('Choose a declared GC reference library.');
 return referenceTable(library,order);
}
export function referenceTable(library:CompoundClass,order:'table'|'declared-elution'='table') {
 const candidates=order==='table'?library.candidates:library.suggestedElutionOrder?.map(id=>library.candidates.find(item=>item.compoundId===id)!);
 if(!candidates?.length||candidates.some(item=>!item))throw new Error('This library has no complete declared order.');
 return {libraryId:library.id,revision:contentHash(library),order,assumption:library.elutionOrderAssumption??'Reference table order; not an established elution order',components:candidates.map((item,index)=>({position:index+1,...item}))};
}
function mappingLabel(component:CompoundClass['candidates'][number],format:unknown):string {
 if(format===undefined||format==='library-name')return component.name;
 if(format!=='structure-name'&&format!=='structure-name-without-methyl')throw new Error('Choose a declared GC mapping label format.');
 const structure=component.structuralNomenclature?.trim()||component.chain?.trim();
 if(!structure)throw new Error(`Component ${component.compoundId} has no declared structural nomenclature for the requested label format.`);
 // Some reference libraries already decorate names with this exact structure.
 // Move that declared suffix to the front instead of duplicating it.
 const suffix=` — ${structure}`;
 let name=component.name.trim();
 if(name.endsWith(suffix))name=name.slice(0,-suffix.length).trimEnd();
 if(format==='structure-name-without-methyl')name=name.replace(/^methyl\s+/i,'');
 if(!name)throw new Error(`Component ${component.compoundId} has no compound name for the requested label format.`);
 return `${structure} ${name}`;
}
/** Expand a scientist-declared rule using stable measured IDs and the pinned
 * reference order. No inference of chemical identity or quantitative absence. */
export function expandPeakMapping(intent:Record<string,unknown>, reference:ReturnType<typeof referenceTable>, rows:Record<string,unknown>[], idField:string,rtField:string,artifact:{id:string;revision:string}) {
 const mapping=object(intent.mapping);
 if(mapping.libraryRevision!==reference.revision||mapping.peakArtifactId!==artifact.id||mapping.peakArtifactRevision!==artifact.revision)throw new Error('The reference table or measured peaks changed. Request a new proposal against the current sources.');
 const first=rows.findIndex(row=>Number(row[idField])===mapping.firstPeak),start=Number(mapping.firstComponent)-1,count=Number(mapping.count);
 if(!Number.isInteger(mapping.firstPeak)||first<0||!Number.isInteger(start)||start<0||!Number.isInteger(count)||count<1||first+count>rows.length||start+count>reference.components.length)throw new Error('The mapping range must fit the measured peaks and the selected reference table.');
 if(typeof mapping.instruction!=='string'||!mapping.instruction.trim())throw new Error('State the scientist’s mapping instruction for review.');
 const selected=reference.components.slice(start,start+count);
 if(new Set(selected.map(item=>item.compoundId)).size!==selected.length)throw new Error('The reference table contains duplicate compound identities. Resolve its distinct components before applying this order.');
 const assignments=rows.slice(first,first+count).map((row,index)=>{const component=selected[index]!;return {peak:Number(row[idField]),compoundRef:{kind:'ontology',id:component.compoundId,namespace:component.compoundId.split(':')[0],label:mappingLabel(component,mapping.labelFormat)},assignmentState:'provisional',measuredRtMin:Number(row[rtField]),rtWindowMin:Number(mapping.rtWindowMin??0.15),evidence:`Scientist-directed mapping: ${reference.order}, component ${component.position}. Reference ${reference.libraryId} ${reference.revision}; peak artifact ${artifact.id} ${artifact.revision}.`}});
 const unavailable=mapping.unavailableBeforeFirst?reference.components.slice(0,start).map(component=>({label:component.name,reason:String(mapping.unavailableBeforeFirst),note:`Scientist-declared; reference component ${component.position}. No zero quantity inferred.`})):[];
 const {mapping:_mapping,...native}=intent;
 return {...native,assignments:[...(Array.isArray(intent.assignments)?intent.assignments as Record<string,unknown>[]:[]).filter(item=>!assignments.some(next=>next.peak===item.peak)),...assignments],elutionOrderAssumption:`${mapping.instruction} (${reference.order}; ${reference.assumption}; revision ${reference.revision})`,...(unavailable.length?{unavailable:[...(Array.isArray(intent.unavailable)?intent.unavailable as Record<string,unknown>[]:[]).filter(item=>!unavailable.some(next=>String(item.label).includes(next.label))),...unavailable]}:{})};
}
export async function resolveGcFormIntent(ctx:AppContext,actor:string,intent:Record<string,unknown>) {
 if(intent.operation==='identify-gc-standard'&&intent.assignmentChanges){
  if(intent.mapping)throw new Error('Review a new mapping and changes to existing identities separately.');
  const source=await gcMeasuredResult(ctx,actor,intent);
  if(intent.methodId!==source.method.recordId)throw new Error('The identity changes belong to another method.');
  const saved=object(object(source.method.payload).analysis).compound_assignments;
  intent=patchExistingGcIdentities(intent,Array.isArray(saved)?saved:[],source.rows,source.recipe.peakFields.id!);
 }
 if(intent.operation!=='identify-gc-standard'||(!intent.mapping&&!intent.labelFormat))return intent;
 if(intent.mapping&&intent.labelFormat)throw new Error('Choose bulk mapping or formatting of existing assignments in one proposal.');
 const source=await gcMeasuredResult(ctx,actor,intent);
 if(intent.methodId!==source.method.recordId)throw new Error('The proposed names belong to a different working method.');
 const artifact=source.artifacts[source.recipe.outputs.peaks]!,revision=token(artifact);
 if(!revision)throw new Error('The measured peak table has no saved revision.');
 if(intent.labelFormat){
  const assignments=object(object(source.method.payload).analysis).compound_assignments;
  return formatExistingGcIdentities(intent,gcReferenceTable(String(intent.libraryId)),source.rows,source.recipe.peakFields.id!,Array.isArray(assignments)?assignments:[]);
 }
 const priorUnavailable=object(object(object(source.method.payload).analysis).standard).unavailable;
 const scoped=intent.unavailable===undefined&&Array.isArray(priorUnavailable)?{...intent,unavailable:priorUnavailable}:intent;
 return expandPeakMapping(scoped,gcReferenceTable(String(intent.libraryId),object(intent.mapping).order==='declared-elution'?'declared-elution':'table'),source.rows,source.recipe.peakFields.id!,source.recipe.peakFields.rt!,{id:artifact.recordId,revision});
}
/** An explicit scientist decision changes only stated fields on identities
 * already tied to the selected measured source; it supplies no new evidence. */
export function patchExistingGcIdentities(intent:Record<string,unknown>,saved:Record<string,unknown>[],rows:Record<string,unknown>[],idField:string){
 const measured=new Set(rows.map(row=>Number(row[idField]))),cleared=new Set((intent.unassignedPeaks as number[]??[])),byPeak=new Map<number,Record<string,unknown>>();
 for(const item of saved){
  const p=object(item.provenance),peak=Number(p.source_peak_label);
  if(object(p.source_run_ref).id!==intent.analysisRunId||!measured.has(peak)||cleared.has(peak))continue;
  const group=object(item.group);
  byPeak.set(peak,{peak,...(item.group?{group:{id:group.id,basis:group.basis,members:(group.members as Record<string,unknown>[]).map(m=>({compoundRef:m.compound_ref,...(m.declared_fraction!==undefined?{declaredFraction:m.declared_fraction}:{})}))}}:{compoundRef:item.compound_ref}),assignmentState:item.assignment_state,measuredRtMin:item.expected_rt_min,rtWindowMin:item.rt_window_min,...(object(item.reporting_basis_ref).label?{evidence:object(item.reporting_basis_ref).label}:{})});
 }
 for(const raw of intent.assignments as Record<string,unknown>[]??[])if(!cleared.has(Number(raw.peak)))byPeak.set(Number(raw.peak),raw);
 const changed=new Set<number>(),assignments=[];
 for(const change of intent.assignmentChanges as Record<string,unknown>[]){
  const peak=Number(change.peak),prior=byPeak.get(peak);
  if(!prior||!measured.has(peak))throw new Error(`Peak ${peak} needs an existing measured identity before changing its review state or window.`);
  if(changed.has(peak))throw new Error(`Peak ${peak} has duplicate identity changes.`);changed.add(peak);
  const {peak:_peak,...patch}=change;
  assignments.push({...prior,...patch});
 }
 const unchanged=(intent.assignments as Record<string,unknown>[]??[]).filter(a=>!changed.has(Number(a.peak)));
 const {assignmentChanges:_changes,...native}=intent;
 return {...native,assignments:[...unchanged,...assignments]};
}
/** A caption edit preserves the selected source's existing identities and
 * scientific states. No reference ordering or new peak identity is inferred. */
export function formatExistingGcIdentities(intent:Record<string,unknown>,reference:ReturnType<typeof referenceTable>,rows:Record<string,unknown>[],idField:string,saved:Record<string,unknown>[]) {
 const excluded=new Set((Array.isArray(intent.unassignedPeaks)?intent.unassignedPeaks:[]).map(Number));
 const measured=new Set(rows.map(row=>Number(row[idField]))),byPeak=new Map<number,Record<string,unknown>>();
 for(const item of saved){const p=object(item.provenance),peak=Number(p.source_peak_label);if(object(p.source_run_ref).id!==intent.analysisRunId||!measured.has(peak)||excluded.has(peak))continue;
  const group=object(item.group);
  byPeak.set(peak,{peak,...(item.group?{group:{id:group.id,basis:group.basis,members:(Array.isArray(group.members)?group.members:[]).map(value=>{const member=object(value);return {compoundRef:member.compound_ref,...(member.declared_fraction!==undefined?{declaredFraction:member.declared_fraction}:{})}})}}:{compoundRef:item.compound_ref}),assignmentState:item.assignment_state,measuredRtMin:item.expected_rt_min,rtWindowMin:item.rt_window_min??.15,...(object(item.reporting_basis_ref).label?{evidence:object(item.reporting_basis_ref).label}:{})});
 }
 for(const value of Array.isArray(intent.assignments)?intent.assignments:[]){const item=object(value);if(!measured.has(Number(item.peak)))throw new Error('Formatting requires a measured peak in the selected integration.');if(!excluded.has(Number(item.peak)))byPeak.set(Number(item.peak),item)}
 if(!byPeak.size)throw new Error('There are no assigned peaks in the selected integration to format.');
 const formatRef=(raw:unknown)=>{const ref=object(raw),component=reference.components.find(item=>item.compoundId===ref.id);if(!component)throw new Error(`Compound ${String(ref.id)} is not in the selected reference library; its label was not guessed.`);return {...ref,label:mappingLabel(component,intent.labelFormat)}};
 const assignments=[...byPeak.values()].map(item=>{
  if(!item.group)return {...item,compoundRef:formatRef(item.compoundRef)};
  const group=object(item.group);
  return {...item,group:{...group,members:(group.members as Record<string,unknown>[]).map(member=>({...member,compoundRef:formatRef(member.compoundRef)}))}};
 });
 return {...intent,assignments};
}
export function gcIdentificationFields(intent:Record<string,unknown>) {
 const draftNames=Object.fromEntries((intent.assignments as Record<string,unknown>[]??[]).map(item=>[String(item.peak),{peak:item.peak,...(intent.analysisRunId?{sourceRunId:intent.analysisRunId}:{}),...(item.group?{group:{...object(item.group),label:(object(item.group).members as Record<string,unknown>[]??[]).map(member=>String(object(member.compoundRef).label)).join(' + ')}}:{compoundRef:item.compoundRef}),state:item.assignmentState==='verified'?'confirmed':'suggested',evidence:item.evidence??'Scientist-reviewed proposal',rtWindowMin:item.rtWindowMin??0.15,...(item.measuredRtMin!==undefined?{measuredRtMin:item.measuredRtMin}:{})}]));
 return {'gc.draftNames':draftNames,'gc.clearedNames':Object.fromEntries((intent.unassignedPeaks as number[]??[]).map(peak=>[String(peak),true])),...(intent.unavailable?{'standard.unavailable':intent.unavailable}:{}),...(intent.libraryId?{'standard.libraryId':intent.libraryId}:{})};
}
export function gcAssignmentsFromFields(fields:Record<string,unknown>,analysisRunId?:unknown) {
 return Object.entries(object(fields['gc.draftNames'])).filter(([,value])=>!object(value).sourceRunId||!analysisRunId||object(value).sourceRunId===analysisRunId).map(([peak,value])=>{const draft=object(value);const group=object(draft.group);return {peak:Number(peak),...(draft.group?{group:{id:group.id,basis:group.basis,members:group.members}}:{compoundRef:draft.compoundRef}),assignmentState:draft.state==='confirmed'?'verified':'provisional',...(draft.evidence?{evidence:draft.evidence}:{}),...(draft.measuredRtMin!==undefined?{measuredRtMin:draft.measuredRtMin}:{}),rtWindowMin:draft.rtWindowMin??0.15}});
}

export function verifyGcReference(intent:Record<string,unknown>) {
 const revision=object(intent.mapping).libraryRevision??intent.referenceRevision;
 if(!revision)return;
 getCompoundClassRegistry().reload();
 if(gcReferenceTable(String(intent.libraryId)).revision!==revision)throw new Error('The GC reference library changed since this proposal was reviewed. Review the current table before saving.');
}
