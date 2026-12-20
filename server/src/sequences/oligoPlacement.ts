import type {AlphabetSpec} from './sequenceEngine.js';
export interface AlignmentRow {sequenceId:string;revisionId:string;aligned:string;coordinateMap:Array<number|null>}
export type Orientation='as-supplied'|'reverse-complement';
export interface PlacementPolicy {version:number;alphabet:string;ambiguity:string;scores:{exact:number;compatible:number;mismatch:number;referenceGap:number;queryGap:number;unmapped:number};forbidInternalQueryGaps?:boolean;forbidUnmappedQueryBases?:boolean}

/** MAFFT mapout retains one entry per original query base, even deleted insertions. */
export function parsePlacementMap(text:string,expected:Map<string,string>):Map<string,Array<number|null>> {
 const maps=new Map<string,Array<number|null>>();const lastColumns=new Map<string,number>();let key='';
 for(const raw of text.split(/\r?\n/)) {
  const line=raw.trim();if(!line||line.startsWith('#'))continue;
  if(line.startsWith('>')) {key=line.slice(1).trim().split(/\s/)[0]!;if(!expected.has(key)||maps.has(key))throw new Error('Unknown or repeated fragment in MAFFT map.');maps.set(key,[]);continue;}
  const parts=line.split(',').map(p=>p.trim());const positions=maps.get(key);const sequence=expected.get(key);
  if(!positions||!sequence||parts.length!==3)throw new Error('Malformed MAFFT map.');
  if(Number(parts[1])!==positions.length+1)throw new Error('Incomplete or repeated original base position in MAFFT map.');
  if(parts[0]!.toUpperCase()!==sequence[positions.length])throw new Error('MAFFT map changed an original base.');
  const column=parts[2]==='-'?null:Number(parts[2]);
  if(column!==null&&(!Number.isInteger(column)||column<1||(lastColumns.get(key)??0)>=column))throw new Error('Invalid alignment column in MAFFT map.');
  if(column!==null)lastColumns.set(key,column);
  positions.push(column);
 }
 for(const [id,sequence] of expected)if(maps.get(id)?.length!==sequence.length)throw new Error('Incomplete fragment map from MAFFT.');
 return maps;
}

export function scorePlacement(reference:AlignmentRow,query:string,map:Array<number|null>,orientation:Orientation,alphabet:AlphabetSpec,policy:PlacementPolicy) {
 if(query.length!==map.length)throw new Error('Incomplete oligo coordinate map.');
 let exact=0,compatible=0,mismatches=0,referenceGaps=0,queryGaps=0,unmappedBases=0;
 const baseMap=map.map((column,i)=>{
  const oligoPosition=orientation==='as-supplied'?i+1:query.length-i;
  let state:'exact'|'compatible'|'mismatch'|'reference-gap'|'unmapped';
  const referencePosition=column===null?null:reference.coordinateMap[column-1];
  if(column===null){unmappedBases++;state='unmapped';}
  else {
   if(column>reference.aligned.length)throw new Error('Fragment map exceeds the fixed alignment.');
   const subject=reference.aligned[column-1]!.toUpperCase();const q=alphabet.symbols[query[i]!]!;
   if(subject==='-'){referenceGaps++;state='reference-gap';}
   else {
    const r=alphabet.symbols[subject];if(!r||!q)throw new Error('Unsupported nucleotide in placement.');
    if(q.length===1&&r.length===1&&q===r){exact++;state='exact';}
    else if([...r].every(base=>q.includes(base))){compatible++;state='compatible';}
    else{mismatches++;state='mismatch';}
   }
  }
  return {oligoPosition,orientedPosition:i+1,alignmentColumn:column,referencePosition:referencePosition??null,state};
 });
 const columns=map.filter((c):c is number=>c!==null);const used=new Set(columns);
 const alignmentStart=columns.length?Math.min(...columns):null;const alignmentEnd=columns.length?Math.max(...columns):null;
 const queryGapColumns:number[]=[];
 if(alignmentStart!==null&&alignmentEnd!==null)for(let col=alignmentStart;col<=alignmentEnd;col++)if(!used.has(col)&&reference.aligned[col-1]!=='-'){queryGaps++;queryGapColumns.push(col);}
 const coordinates=baseMap.map(row=>row.referencePosition).filter((c):c is number=>c!==null);
 const score=exact*policy.scores.exact+compatible*policy.scores.compatible+mismatches*policy.scores.mismatch+referenceGaps*policy.scores.referenceGap+queryGaps*policy.scores.queryGap+unmappedBases*policy.scores.unmapped;
 return {referenceId:reference.sequenceId,referenceRevisionId:reference.revisionId,orientation,exact,compatible,mismatches,referenceGaps,queryGaps,unmappedBases,mappedBases:columns.length,score,queryLength:query.length,
  alignmentStart,alignmentEnd,referenceStart:coordinates.length?Math.min(...coordinates):null,referenceEnd:coordinates.length?Math.max(...coordinates):null,
  fivePrimeReference:baseMap.find(row=>row.oligoPosition===1)?.referencePosition??null,threePrimeReference:baseMap.find(row=>row.oligoPosition===query.length)?.referencePosition??null,baseMap,queryGapColumns};
}
export function comparePlacementOrientations(a:{score:number;mappedBases:number},b:{score:number;mappedBases:number}):Orientation|'tie'|'unplaced' {
 if(a.mappedBases===0&&b.mappedBases===0)return 'unplaced';
 return a.score===b.score?'tie':a.score>b.score?'as-supplied':'reverse-complement';
}

/** Hard post-run constraints, evaluated from the saved base maps. Ajv stays the
 * sole structural authority; this evaluator is a pure read of the scored rows.
 * An omitted constraint field inherits the declared default of true. */
export interface PlacementConstraintPolicy{forbidInternalQueryGaps?:boolean;forbidUnmappedQueryBases?:boolean}
export interface ConstraintViolation{constraint:'internal-query-gap'|'unmapped-base';orientation:Orientation;referenceId:string|null;columns:number[];positions:Array<{oligoPosition:number;base:string|null}>}
export interface OrientationConstraintStatus{orientation:Orientation;status:'pass'|'fail'|'unknown';violations:ConstraintViolation[]}
export interface OligoConstraintStatus{recordId:string;label:string|null;role:string|null;status:'pass'|'fail'|'unknown';orientations:OrientationConstraintStatus[]}
export interface ScoredOrientationRow{orientation:Orientation;residues?:string;perReference?:Array<{referenceId:string;queryGapColumns?:number[];baseMap?:Array<{oligoPosition:number;alignmentColumn:number|null;state:string}>}>}
export interface OligoPlacementEvidence{recordId:string;label?:string;role?:string;residues?:string;orientations?:ScoredOrientationRow[]}
export function evaluateOrientationConstraints(policy:PlacementConstraintPolicy,row:ScoredOrientationRow,originalResidues?:string):OrientationConstraintStatus{
 const violations:ConstraintViolation[]=[];const references=row.perReference??[];
 if(!references.length)return {orientation:row.orientation,status:'unknown',violations};
 if(policy.forbidInternalQueryGaps!==false){
  // One concrete violation per orientation: the union of unused reference-bearing
  // columns between the fragment's first and last mapped columns, across references.
  const columns=[...new Set(references.flatMap(reference=>reference.queryGapColumns??[]))].sort((a,b)=>a-b);
  if(columns.length)violations.push({constraint:'internal-query-gap',orientation:row.orientation,referenceId:null,columns,positions:[]});
 }
 if(policy.forbidUnmappedQueryBases!==false){
  // Unmapped bases are orientation-independent; one scored reference row fixes the
  // positions. baseMap.oligoPosition is as-given numbering, so the reported base
  // letter must come from the as-given residues (the display convention), never
  // from an orientation-local (reverse-complement) query string.
  const source=originalResidues??row.residues;
  const positions=(references[0]?.baseMap??[]).filter(entry=>entry.state==='unmapped').map(entry=>({oligoPosition:entry.oligoPosition,base:source?source[entry.oligoPosition-1]??null:null}));
  if(positions.length)violations.push({constraint:'unmapped-base',orientation:row.orientation,referenceId:references[0]?.referenceId??null,columns:[],positions});
 }
 return {orientation:row.orientation,status:violations.length?'fail':'pass',violations};
}
export function evaluatePlacementConstraints(policy:PlacementConstraintPolicy,oligos:Array<OligoPlacementEvidence>):OligoConstraintStatus[]{
 return oligos.map(oligo=>{
  const orientations=(oligo.orientations??[]).map(row=>evaluateOrientationConstraints(policy,row,oligo.residues));
  const status=orientations.some(row=>row.status==='fail')?'fail' as const:orientations.some(row=>row.status==='pass')?'pass' as const:'unknown' as const;
  return {recordId:oligo.recordId,label:oligo.label??null,role:oligo.role??null,status,orientations};
 });
}

export function validateBackbone(rows:AlignmentRow[]):void {
 if(!Array.isArray(rows)||!rows.length)throw new Error('The saved alignment has no reference rows.');
 const width=rows[0]!.aligned.length;const ids=new Set<string>();if(width===0)throw new Error('The saved alignment is empty.');
 for(const row of rows){
  if(!row.sequenceId||!row.revisionId||ids.has(row.sequenceId)||row.aligned.length!==width||row.coordinateMap?.length!==width)throw new Error('Incomplete or inconsistent saved alignment.');
  ids.add(row.sequenceId);let position=0;
  for(let col=0;col<width;col++){const expected=row.aligned[col]==='-'?null:++position;if(row.coordinateMap[col]!==expected)throw new Error('Saved reference coordinate map is inconsistent.');}
 }
}
