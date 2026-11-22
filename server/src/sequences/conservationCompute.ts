import {readFileSync} from 'node:fs';
import {parse} from 'yaml';
import {validateConservationAnalysisDeclaration} from './conservationAnalysisDecl.js';

export type AlignmentRow={sequenceId:string;revisionId?:string;taxonId?:string;strand?:'forward'|'reverse_complement';aligned:string;coordinateMap:Array<number|null>};
export type Region={start:number;end:number};
export type ConservationInterval=Record<string,any>&{metricValue:number|'unresolved';perSequence:Array<Record<string,any>>};
export const conservationPolicy=()=>parse(readFileSync(new URL('../../../config/sequence-analysis/conservation.yaml',import.meta.url),'utf8')) as Record<string,any>;
const symbols:Record<string,string>={A:'A',C:'C',G:'G',T:'T',U:'T',R:'AG',Y:'CT',M:'AC',K:'GT',S:'CG',W:'AT',B:'CGT',D:'AGT',H:'ACT',V:'ACG',N:'ACGT'};
const bases=['A','C','G','T'];
export function alignmentDiagnostics(rows:AlignmentRow[]):string[]{
 if(!Array.isArray(rows)||!rows.length)return ['conservation_alignment_inconsistent: an alignment needs rows'];
 const width=rows[0]?.aligned?.length,ids=new Set<string>();
 for(const row of rows){
  if(!row||typeof row!=='object')return ['conservation_alignment_inconsistent: each row must be an object'];
  if(!row.sequenceId||ids.has(row.sequenceId)||!width||typeof row.aligned!=='string'||row.aligned.length!==width||row.coordinateMap?.length!==width)return ['conservation_alignment_inconsistent: unique rows, equal nonempty widths and complete maps are required'];
  ids.add(row.sequenceId);let previous:number|undefined;
  if(row.strand&&!['forward','reverse_complement'].includes(row.strand))return ['conservation_coordinate_invalid: unsupported row strand'];
  for(let i=0;i<width;i++){
   const c=row.aligned[i]!.toUpperCase(),position=row.coordinateMap[i];
   if(c==='-'||c==='.') {if(position!==null)return ['conservation_coordinate_invalid: a gap must map to null'];continue}
   if(!symbols[c]||!Number.isInteger(position)||position!<=0)return ['conservation_coordinate_invalid: nucleotide positions must be positive integers'];
   if(previous!==undefined&&(row.strand==='reverse_complement'?position!>=previous:position!<=previous))return ['conservation_coordinate_invalid: source positions must follow the declared row strand'];
   previous=position!;
  }
 }
 return [];
}

/** Versioned algorithms. Shape validation never licenses an unimplemented policy. */
export function computeConservationIntervals(declaration:unknown,rows:AlignmentRow[],region:Region):{ok:true;intervals:ConservationInterval[];columns:Array<{column:number;value:number|'unresolved';included:boolean}>}|{ok:false;diagnostics:string[]}{
 const verdict=validateConservationAnalysisDeclaration(declaration);if(!verdict.ok)return verdict;
 const diagnostics=alignmentDiagnostics(rows);if(diagnostics.length)return {ok:false,diagnostics};
 const refuse=(message:string):{ok:false;diagnostics:string[]}=>({ok:false,diagnostics:['conservation_policy_unsupported: '+message]});
 const d=declaration as Record<string,any>,config=conservationPolicy(),method=config.metrics[d.metric.id];
 if(!Number.isInteger(region.start)||!Number.isInteger(region.end)||region.start<1||region.end>rows[0]!.aligned.length||region.start>region.end)return {ok:false,diagnostics:['conservation_region_out_of_range: use integer 1-based inclusive alignment columns']};
 if(!method||d.objective.kind!==method.objective||d.metric.numerator!==method.numerator)return refuse('Choose a registered metric and its actual numerator/objective.');
 if(!method.denominators.includes(d.metric.denominator)||!method.weightings.includes(d.metric.weighting))return refuse('This metric does not implement the requested denominator or weighting.');
 if(!config.gapEffects[d.gap_policy.treatment]||d.gap_policy.denominator_effect!==config.gapEffects[d.gap_policy.treatment])return refuse('Gap imputation and unimplemented denominator descriptions are refused.');
 if(!method.ambiguity.includes(d.ambiguity_policy.treatment)||[...d.ambiguity_policy.codes].sort().join()!==[...config.ambiguityCodes].sort().join())return refuse('Use the declared complete IUPAC ambiguity policy; imputation is not implemented.');
 if(d.metric.denominator==='non_gap_columns'&&d.gap_policy.treatment!=='exclude_column'||d.metric.denominator==='all_columns'&&d.gap_policy.treatment!=='count_as_mismatch')return refuse('non_gap_columns requires exclusion; all_columns requires gaps to retain the denominator.');
 if(d.uncertainty.method!==config.uncertainty.id)return refuse('Only '+config.uncertainty.id+' is implemented; no jackknife or confidence interval is inferred.');
 if(d.coordinate_mapping.convention!=='one_based'||!['as_aligned','forward'].includes(d.coordinate_mapping.strand))return refuse('Only native 1-based source coordinates are supported; reverse or zero-based relabelling is refused.');
 if(d.coordinate_mapping.strand==='forward'&&rows.some(r=>r.strand==='reverse_complement'))return refuse('A reverse-aligned row cannot be relabelled forward.');
 const groups=d.groups??{},target=new Set<string>(groups.target??rows.map(r=>r.sequenceId)),outgroup=new Set<string>(groups.outgroup??[]),excluded=new Set<string>((groups.excluded??[]).map((r:any)=>r.sequenceId)),all=new Set(rows.map(r=>r.sequenceId));
 if((groups.target&&groups.target.length!==target.size)||(groups.outgroup&&groups.outgroup.length!==outgroup.size)||(groups.excluded&&groups.excluded.length!==excluded.size))return refuse('A source row can appear only once in each group.');
 if(!target.size||[...target,...outgroup,...excluded].some(id=>!all.has(id))||[...target].some(id=>outgroup.has(id)||excluded.has(id))||[...outgroup].some(id=>excluded.has(id))||target.size+outgroup.size+excluded.size!==all.size)return refuse('Choose disjoint target/outgroup/excluded membership for every pinned row.');
 if(method.objective==='taxon_discrimination'&&!outgroup.size||method.objective==='broadly_conserved'&&outgroup.size)return refuse('Separation needs an explicit outgroup; pooled conservation has no outgroup.');
 const included=rows.filter(r=>target.has(r.sequenceId)||outgroup.has(r.sequenceId));
 const weights=(group:Set<string>)=>{
  const counts=new Map<string,number>();
  for(const row of included.filter(r=>group.has(r.sequenceId))){const taxon=groups.taxa?.[row.sequenceId]??row.taxonId;if(d.metric.weighting==='unique_taxa'&&!/^NCBITaxon:[0-9]+$/.test(taxon??''))throw new Error('conservation_taxa_unresolved: unique_taxa needs an explicit NCBITaxon assignment on every included row');counts.set(taxon,(counts.get(taxon)??0)+1)}
  return included.filter(r=>group.has(r.sequenceId)).map(row=>({row,weight:d.metric.weighting==='unique_taxa'?1/counts.get(groups.taxa?.[row.sequenceId]??row.taxonId)!:1}));
 };
 let t:ReturnType<typeof weights>,o:ReturnType<typeof weights>;try{t=weights(target);o=weights(outgroup)}catch(error){return {ok:false,diagnostics:[(error as Error).message]}}
 const frequency=(entries:ReturnType<typeof weights>,index:number)=>{const total=entries.reduce((n,e)=>n+e.weight,0);return bases.map(base=>entries.reduce((n,e)=>{const set=symbols[e.row.aligned[index]!.toUpperCase()];return n+(set?.includes(base)?e.weight/set.length:0)},0)/total)};
 const columns:Array<{column:number;value:number|'unresolved';included:boolean}>=[];let defined=0,covered=0,numerator=0,denominator=0;
 for(let col=region.start;col<=region.end;col++){
  const chars=included.map(r=>r.aligned[col-1]!.toUpperCase()),hasData=chars.some(c=>symbols[c]),hasGap=chars.some(c=>!symbols[c]),hasAmbiguity=chars.some(c=>(symbols[c]?.length??0)>1);
  if(hasData)defined++;
  const eligible=!(hasGap&&d.gap_policy.treatment==='exclude_column'||hasAmbiguity&&d.ambiguity_policy.treatment==='exclude_column');
  if(!eligible){columns.push({column:col,value:'unresolved',included:false});continue}
  const scorable=hasData&&(method.objective!=='taxon_discrimination'||t.some(e=>symbols[e.row.aligned[col-1]!.toUpperCase()])&&o.some(e=>symbols[e.row.aligned[col-1]!.toUpperCase()]));
  if(scorable)covered++;
  let score=0;
  if(d.metric.id==='identical_columns_v1')score=!hasGap&&!hasAmbiguity&&new Set(chars.map(c=>symbols[c])).size===1?1:0;
  else if(scorable){const tf=frequency(t,col-1);score=d.metric.id==='modal_agreement_v1'?Math.max(...tf):Math.max(...tf.map((p,i)=>p*(1-frequency(o,col-1)[i]!)))}
  const weight=d.metric.denominator==='weighted_bases'?t.reduce((n,e)=>n+e.weight,0):1;
  numerator+=score*weight;denominator+=weight;columns.push({column:col,value:scorable?score:'unresolved',included:true});
 }
 const coverageDenominator=d.coverage.denominator==='defined_bases'?defined:region.end-region.start+1,coverage=coverageDenominator?covered/coverageDenominator:0;
 const values=columns.filter(c=>typeof c.value==='number').map(c=>c.value as number),mean=values.reduce((a,b)=>a+b,0)/(values.length||1);
 const uncertainty=values.length<2?'unresolved':Math.sqrt(values.reduce((n,v)=>n+(v-mean)**2,0)/(values.length-1)/values.length);
 const perSequence=rows.map(row=>{
  const positions=row.coordinateMap.slice(region.start-1,region.end),mapped=positions.filter((p):p is number=>p!==null),direction=row.strand==='reverse_complement'?-1:1;
  const segments:Array<{start:number;end:number}>=[];
  for(const p of mapped){const prior=segments.at(-1);if(prior&&p===prior.end+direction)prior.end=p;else segments.push({start:p,end:p})}
  return {sequenceId:row.sequenceId,...(row.revisionId?{revisionId:row.revisionId}:{}),start:mapped[0]??null,end:mapped.at(-1)??null,strand:row.strand??'forward',convention:'one_based',positions,segments,discontinuous:segments.length>1};
 });
 return {ok:true,columns,intervals:[{declarationId:d.id,declarationVersion:d.version,regionStart:region.start,regionEnd:region.end,metricId:d.metric.id,metricUnit:d.metric.unit,metricValue:!covered||!denominator||coverage<d.coverage.threshold?'unresolved':numerator/denominator,metricDenominator:d.metric.denominator,metricWeighting:d.metric.weighting,gapTreatment:d.gap_policy.treatment,ambiguityTreatment:d.ambiguity_policy.treatment,coverage,coverageThreshold:d.coverage.threshold,uncertainty,uncertaintyMethod:d.uncertainty.method,source:d.coordinate_mapping.source,perSequence,numerator,denominator,algorithm:config.algorithm}]};
}
