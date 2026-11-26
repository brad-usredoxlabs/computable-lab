import {readFileSync} from 'node:fs';
import {parse} from 'yaml';
import {contentHash} from '../revisions/RecordRevisionService.js';
import type {AlignmentRow} from './conservationCompute.js';
export const primerPolicy=()=>parse(readFileSync(new URL('../../../config/sequence-analysis/primer-design.yaml',import.meta.url),'utf8')) as Record<string,any>;
export type DesignSource={template:string;reference:AlignmentRow;rows:AlignmentRow[];region:Record<string,any>;groups:{target:string[];outgroup:string[];excluded:unknown[]};studyId:string;projectIds?:string[];regionSetId:string;regionId:string;sourceRef:{id:string};scope:string};
export class PrimerDesignError extends Error{constructor(message:string,public status=422){super(message)}}
const fail=(s:string):never=>{throw new PrimerDesignError(s)};
const complement=(s:string)=>s.toUpperCase().split('').reverse().map(c=>({A:'T',C:'G',G:'C',T:'A'}[c]??fail('Design needs unambiguous DNA.'))).join('');
export function primerInput(source:DesignSource,settings:Record<string,any>,thermoPath:string){
 const cfg=primerPolicy(),s=settings,c=s.constraints;
 if(!/^[ACGT]+$/i.test(source.template)||source.template.length>cfg.maxReferenceBases)fail('Select an unambiguous DNA reference within the declared engine length limit. No bases are imputed.');
 if(!c||Object.keys(c).some(k=>!cfg.fields[k])||Object.keys(cfg.fields).some(k=>!Number.isFinite(c[k])))fail('Supply all supported numeric constraints; unknown design criteria are refused.');
 for(const [key,field] of Object.entries(cfg.fields) as Array<[string,any]>)if(c[key]<field.minimum||c[key]>field.maximum||field.type==='integer'&&!Number.isInteger(c[key]))fail('Invalid declared constraint: '+key);
 for(const prefix of ['PRIMER_','PRIMER_INTERNAL_'])for(const suffix of ['SIZE','TM'])if(!(c[prefix+'MIN_'+suffix]<=c[prefix+'OPT_'+suffix]&&c[prefix+'OPT_'+suffix]<=c[prefix+'MAX_'+suffix]))fail('Minimum, preferred and maximum constraints must be ordered.');
 for(const prefix of ['PRIMER_','PRIMER_INTERNAL_'])if(c[prefix+'MIN_GC']>c[prefix+'MAX_GC'])fail('Minimum GC must not exceed maximum GC.');
 if(!Number.isInteger(s.productMin)||!Number.isInteger(s.productMax)||s.productMin<1||s.productMin>s.productMax||s.productMax>source.template.length)fail('Choose an ordered product range within the source sequence.');
 if(!['generate','check'].includes(s.mode)||!['within','flank'].includes(s.placement)||typeof s.pickProbe!=='boolean'||typeof s.requireAllTargets!=='boolean')fail('Choose the design mode, binding placement and target-agreement policy.');
 const mapped=source.region.perSequence.find((r:any)=>r.sequenceId===source.reference.sequenceId),positions=(mapped?.positions??[]).filter((p:any)=>p!==null) as number[];
 if(!positions.length||mapped.discontinuous||new Set(positions).size!==Math.max(...positions)-Math.min(...positions)+1)fail('The chosen reference needs a contiguous, mapped selected region.');
 const low=Math.min(...positions)-1,high=Math.max(...positions),length=high-low;
 let left:[number,number]=[low,length],right:[number,number]=[low,length];
 if(s.placement==='flank'){
  if(!Number.isInteger(s.flankBases)||s.flankBases<1||s.flankBases>cfg.maxReferenceBases)fail('Choose the reviewed maximum flank length in source bases.');
  left=[Math.max(0,low-s.flankBases),Math.min(low,s.flankBases)];right=[high,Math.min(source.template.length-high,s.flankBases)];
 }
 if(left[1]<c.PRIMER_MIN_SIZE||right[1]<c.PRIMER_MIN_SIZE)fail('The selected binding windows are shorter than the declared minimum primer length.');
 const excluded=(s.excludedRegions??[]) as Array<{start:number;end:number}>;
 for(const e of excluded)if(!Number.isInteger(e.start)||!Number.isInteger(e.end)||e.start<1||e.end<e.start||e.end>source.template.length)fail('Excluded intervals use integer, 1-based inclusive source positions.');
 const args:Record<string,string|number>={...cfg.fixedSettings,...c,SEQUENCE_ID:'reviewed-design',SEQUENCE_TEMPLATE:source.template.toUpperCase(),PRIMER_PICK_INTERNAL_OLIGO:s.pickProbe?1:0,PRIMER_THERMODYNAMIC_PARAMETERS_PATH:thermoPath,PRIMER_PRODUCT_SIZE_RANGE:s.productMin+'-'+s.productMax,SEQUENCE_PRIMER_PAIR_OK_REGION_LIST:[...left,...right].join(','),SEQUENCE_EXCLUDED_REGION:excluded.map(e=>[e.start-1,e.end-e.start+1].join(',')).join(' ')};
 // Internal oligos are constrained to the selected region, including in flank mode.
 args.SEQUENCE_INTERNAL_EXCLUDED_REGION=[...(low>0?[[0,low]]:[]),...(high<source.template.length?[[high,source.template.length-high]]:[]),...excluded.map(e=>[e.start-1,e.end-e.start+1])].map(v=>v.join(',')).join(' ');
 if(s.mode==='check'){
  if(!s.authored||s.pickProbe&&!s.authored.probe||!s.pickProbe&&s.authored.probe)fail('Supply exactly the reviewed forward, reverse and optional probe bases.');
  args.PRIMER_TASK='check_primers';
  for(const [role,key] of Object.entries({forward_primer:'SEQUENCE_PRIMER',reverse_primer:'SEQUENCE_PRIMER_REVCOMP',probe:'SEQUENCE_INTERNAL_OLIGO'})){
   const value=s.authored[role];if(value===undefined&&role==='probe')continue;
   if(typeof value!=='string'||!/^[ACGT]+$/i.test(value))fail('Supplied oligos must be unambiguous DNA; degenerate or modified-base thermodynamics are not implemented.');args[key]=value.toUpperCase();
  }
 }else if(s.authored&&Object.keys(s.authored).length)fail('Supplied bases belong to Check supplied primers, not generated-candidate mode.');
 if(Object.values(args).some(v=>/[\r\n]/.test(String(v))))fail('Engine values may not contain newlines.');
 return {args,left,right,probe:[low,length] as [number,number],boulder:Object.entries(args).map(([k,v])=>k+'='+v).join('\n')+'\n=\n',inputHash:contentHash({source:source.sourceRef,region:source.regionId,settings,args})};
}
/** Primer3's -D trace preserves effective version-pinned defaults. Only Boulder
 * keys are interpreted; the full trace remains an immutable native artifact. */
export function parsePrimerOutput(raw:string):Record<string,string>{
 if(raw.split(/\r?\n/).filter(l=>l==='=').length!==1)fail('Primer3 must return exactly one Boulder result.');
 const result:Record<string,string>={};for(const line of raw.split(/\r?\n/)){const match=/^([A-Z][A-Z0-9_]*)=(.*)$/.exec(line);if(match){if(result[match[1]!]!==undefined&&result[match[1]!]!==match[2])fail('Primer3 returned conflicting result fields.');result[match[1]!]=match[2]!}}
 if(result.PRIMER_ERROR)fail('Primer3: '+result.PRIMER_ERROR);if(!/^[0-9]+$/.test(result.PRIMER_PAIR_NUM_RETURNED??''))fail('Primer3 returned no explicit pair count.');return result;
}
export function interpretPrimerOutput(source:DesignSource,settings:Record<string,any>,raw:string,thermoPath:string){
 const input=primerInput(source,settings,thermoPath),r=parsePrimerOutput(raw),count=Number(r.PRIMER_PAIR_NUM_RETURNED),cfg=primerPolicy();
 if(count>settings.constraints.PRIMER_NUM_RETURN)fail('Primer3 returned more pairs than the reviewed limit.');
 if(r.SEQUENCE_TEMPLATE?.toUpperCase()!==source.template.toUpperCase())fail('The engine output belongs to a different reference template.');
 const numeric=(key:string)=>{const n=Number(r[key]);if(r[key]===undefined||!Number.isFinite(n))fail('Missing or nonnumeric Primer3 evidence: '+key);return n};
 const inverse=new Map<number,number>();source.reference.coordinateMap.forEach((p,i)=>{if(p!==null)inverse.set(p,i+1)});
 const candidates=[];
 for(let index=0;index<count;index++){
  const oligos:Record<string,any>={},criteria:Array<Record<string,any>>=[];
  for(const [role,type] of Object.entries({forward_primer:'LEFT',reverse_primer:'RIGHT',...(settings.pickProbe?{probe:'INTERNAL'}:{})})){
   const prefix='PRIMER_'+type+'_'+index,tuple=(r[prefix]??'').split(',').map(Number),start=tuple[0]!,length=tuple[1]!;
   if(tuple.length!==2||!Number.isInteger(start)||!Number.isInteger(length)||length<1)fail('Malformed Primer3 oligo coordinates.');
   const reverse=role==='reverse_primer',first=reverse?start-length+1:start,last=reverse?start:start+length-1;
   if(first<0||last>=source.template.length)fail('Primer3 oligo exceeds its pinned source.');
   const sequence=String(r[prefix+'_SEQUENCE']??'').toUpperCase(),site=source.template.slice(first,last+1).toUpperCase();
   if(sequence!==(reverse?complement(site):site))fail('Primer3 bases disagree with the native source map.');
   if(settings.mode==='check'&&sequence!==settings.authored[role]?.toUpperCase())fail('Primer3 changed the authored oligo.');
   const window=role==='forward_primer'?input.left:reverse?input.right:input.probe;
   if(first<window[0]||last>=window[0]+window[1]||(settings.excludedRegions??[]).some((e:any)=>first<e.end&&last>=e.start-1))fail('Primer3 returned an oligo outside its reviewed binding window or in an exclusion.');
   const sourcePositions=Array.from({length},(_,i)=>reverse?last+1-i:first+1+i),alignmentColumns=sourcePositions.map(p=>inverse.get(p)??null);
   if(alignmentColumns.some(c=>c===null))fail('A candidate binding base is outside the pinned alignment map. Review a complete source alignment.');
   const gc=100*[...sequence].filter(c=>c==='G'||c==='C').length/length,engineGc=numeric(prefix+'_GC_PERCENT');if(Math.abs(gc-engineGc)>.001)fail('Primer3 GC content disagrees with its returned sequence.');
   const p=role==='probe'?'PRIMER_INTERNAL_':'PRIMER_',metrics={length,gc,tm:numeric(prefix+'_TM'),selfAnyTm:numeric(prefix+'_SELF_ANY_TH'),selfEndTm:numeric(prefix+'_SELF_END_TH'),hairpinTm:numeric(prefix+'_HAIRPIN_TH'),penalty:numeric(prefix+'_PENALTY')},limits=settings.constraints;
   const checks:[string,number,number|null,number][]=[['length',length,limits[p+'MIN_SIZE'],limits[p+'MAX_SIZE']],['GC',gc,limits[p+'MIN_GC'],limits[p+'MAX_GC']],['Tm',metrics.tm,limits[p+'MIN_TM'],limits[p+'MAX_TM']],['self-complementarity Tm',metrics.selfAnyTm,null,limits[p+'MAX_SELF_ANY_TH']],['3′ self-complementarity Tm',metrics.selfEndTm,null,limits[p+'MAX_SELF_END_TH']],['hairpin Tm',metrics.hairpinTm,null,limits[p+'MAX_HAIRPIN_TH']]];
   for(const [criterion,value,min,max] of checks)criteria.push({criterion:role+' '+criterion,status:(min===null||value>=min-.001)&&value<=max+.001?'pass':'failed',value,min,max,source:'Primer3 model; length/GC/source bounds independently checked'});
   const alignedReverse=reverse!==(source.reference.strand==='reverse_complement'),comparison=source.rows.filter(row=>source.groups.target.includes(row.sequenceId)||source.groups.outgroup.includes(row.sequenceId)).map(row=>{
    let exact=0,mismatches=0,unresolved=0;const positions=[];
    for(let i=0;i<length;i++){const column=alignmentColumns[i]!,observed=row.aligned[column!-1]!.toUpperCase(),wanted=alignedReverse?complement(sequence[i]!):sequence[i]!;positions.push(row.coordinateMap[column!-1]);if(!/^[ACGT]$/.test(observed))unresolved++;else if(observed===wanted)exact++;else mismatches++}
    return {sequenceId:row.sequenceId,revisionId:row.revisionId,group:source.groups.target.includes(row.sequenceId)?'target':'outgroup',status:mismatches?'mismatch':unresolved?'unresolved':'exact',exact,mismatches,unresolved,sourcePositions:positions,strand:row.strand??'forward'};
   });
   oligos[role]={sequence,role,metrics,sourceSequenceId:source.reference.sequenceId,sourceRevisionId:source.reference.revisionId,sourcePositions,alignmentColumns,strand:reverse?'reverse_complement':'forward',convention:'one_based_inclusive',comparison};
  }
  const f=oligos.forward_primer,b=oligos.reverse_primer,productLength=b.sourcePositions[0]-f.sourcePositions[0]+1;
  if(f.sourcePositions.at(-1)>=b.sourcePositions.at(-1)||productLength!==numeric('PRIMER_PAIR_'+index+'_PRODUCT_SIZE'))fail('The primer pair product coordinates are inconsistent.');
  if(settings.pickProbe&&(oligos.probe.sourcePositions[0]<=f.sourcePositions.at(-1)||oligos.probe.sourcePositions.at(-1)>=b.sourcePositions.at(-1)))fail('The probe is not internal to the selected primers.');
  const pair={productLength,tmDifference:Math.abs(f.metrics.tm-b.metrics.tm),anyTm:numeric('PRIMER_PAIR_'+index+'_COMPL_ANY_TH'),endTm:numeric('PRIMER_PAIR_'+index+'_COMPL_END_TH'),penalty:numeric('PRIMER_PAIR_'+index+'_PENALTY')};
  for(const [name,value,min,max] of [['product length',pair.productLength,settings.productMin,settings.productMax],['primer Tm difference',pair.tmDifference,0,settings.constraints.PRIMER_PAIR_MAX_DIFF_TM],['pair complementarity Tm',pair.anyTm,null,settings.constraints.PRIMER_PAIR_MAX_COMPL_ANY_TH],['pair 3′ complementarity Tm',pair.endTm,null,settings.constraints.PRIMER_PAIR_MAX_COMPL_END_TH]] as [string,number,number|null,number][])criteria.push({criterion:name,status:(min===null||value>=min-.001)&&value<=max+.001?'pass':'failed',value,min,max,source:'Primer3; product endpoints independently checked'});
  const targetRows=source.groups.target.map(id=>({sequenceId:id,status:Object.values(oligos).some((o:any)=>o.comparison.find((v:any)=>v.sequenceId===id)?.status==='mismatch')?'mismatch':Object.values(oligos).some((o:any)=>o.comparison.find((v:any)=>v.sequenceId===id)?.status!=='exact')?'unresolved':'exact'}));
  criteria.push({criterion:'exact agreement at all supplied target binding sites',status:targetRows.some(v=>v.status==='mismatch')?'failed':targetRows.some(v=>v.status==='unresolved')?'unresolved':'pass',required:settings.requireAllTargets,details:targetRows});
  criteria.push(...cfg.limitations.map((message:string)=>({criterion:message,status:'unresolved',required:false})));
  candidates.push({index,origin:settings.mode==='check'?'authored':'algorithm-designed',oligos,pair,criteria,eligible:!criteria.some(c=>(c.required??true)&&c.status!=='pass'),product:{start:f.sourcePositions[0],end:b.sourcePositions[0],length:productLength,convention:'one_based_inclusive'}});
 }
 return {algorithm:cfg.algorithm,engineVersion:cfg.engineVersion,inputHash:input.inputHash,scope:source.scope,groups:source.groups,regionSetId:source.regionSetId,regionId:source.regionId,referenceId:source.reference.sequenceId,referenceRevisionId:source.reference.revisionId,settings,candidates,explanations:Object.fromEntries(Object.entries(r).filter(([k])=>k.endsWith('_EXPLAIN')||k==='PRIMER_WARNING')),raw,scopeLimitations:cfg.limitations,outcome:count?'candidates-returned':'no-candidates-under-reviewed-settings'};
}
