import {reverseComplement,type AlphabetSpec,type Template} from './sequenceEngine.js';

/** Interpret complete BLAST format 7, retaining original orientations and the
 * reporting boundary. A bare empty stdout is not a completed negative search. */
export function parseBlastEvidence(raw:string,queries:Template[],references:Template[],parameters:Record<string,any>,alphabet:AlphabetSpec){
 const lines=raw.split(/\r?\n/),counts=new Map<string,number>(),observed:string[]=[],hits:Array<Record<string,any>>=[];
 let key='';
 for(const line of lines){
  const query=/^# Query: (q\d+)(?:\s|$)/.exec(line);
  if(query){key=query[1]!;if(observed.includes(key))throw new Error('BLAST returned a duplicate query block.');observed.push(key);continue;}
  const count=/^# (\d+) hits found$/.exec(line);if(count){if(!key||counts.has(key))throw new Error('BLAST query counts are incomplete.');counts.set(key,Number(count[1]));continue;}
  if(!line||line.startsWith('#'))continue;
  const cols=line.split('\t');if(cols.length!==19)throw new Error('Malformed BLAST alignment evidence.');
  const [q,s]=cols,qi=Number(q?.slice(1)),si=Number(s?.replace(/^lcl\|/,'').slice(1));
  const querySource=queries[qi],subject=references[si];
  if(!/^q\d+$/.test(q??'')||! /^(?:lcl\|)?r\d+$/.test(s??'')||!querySource||!subject||q!==key)throw new Error('BLAST returned an unknown or misplaced source identifier.');
  const [queryLength,subjectLength,identity,length,nident,mismatches,gaps,queryStart,queryEnd,subjectStart,subjectEnd,evalue,bitScore,coverage]=cols.slice(2,16).map(Number),queryAligned=cols[16]!.toUpperCase(),subjectAligned=cols[17]!.toUpperCase(),subjectStrand=cols[18];
  if(cols.slice(2,16).some(v=>v.trim()===''||!Number.isFinite(Number(v))))throw new Error('BLAST returned nonnumeric evidence.');
  for(const n of [queryLength,subjectLength,length,nident,mismatches,gaps,queryStart,queryEnd,subjectStart,subjectEnd])if(!Number.isInteger(n)||n!<0)throw new Error('BLAST returned invalid integer coordinates/counts.');
  if(queryLength!==querySource.residues.length||subjectLength!==subject.residues.length||queryAligned.length!==length||subjectAligned.length!==length||identity!<0||identity!>100||coverage!<0||coverage!>100||evalue!<0||evalue!>parameters.evalue||bitScore!<0)throw new Error('BLAST evidence exceeds its pinned source/settings.');
  const segment=(bases:string,start:number,end:number)=>{if(start<1||end<1||start>bases.length||end>bases.length)throw new Error('BLAST coordinates exceed their source.');const value=bases.slice(Math.min(start,end)-1,Math.max(start,end)).toUpperCase();return start<=end?value:reverseComplement(value,alphabet)};
  if(queryAligned.replaceAll('-','')!==segment(querySource.residues,queryStart!,queryEnd!)||subjectAligned.replaceAll('-','')!==segment(subject.residues,subjectStart!,subjectEnd!)||subjectStrand!==(subjectStart!<=subjectEnd!?'plus':'minus'))throw new Error('BLAST aligned bases or strand disagree with original source coordinates.');
  const exact=[...queryAligned].filter((c,i)=>c!=='-'&&c===subjectAligned[i]).length;
  if(!/[NRYKMSWBDHV]/.test(queryAligned+subjectAligned)&&(exact!==nident||Math.abs(100*exact/length!-identity!)>.001))throw new Error('BLAST identity disagrees with its aligned bases.');
  hits.push({queryId:querySource.id,queryRevisionId:querySource.revisionId,referenceId:subject.id,referenceRevisionId:subject.revisionId,identity,length,nident,mismatches,gaps,queryStart,queryEnd,subjectStart,subjectEnd,evalue,bitScore,coverage,queryAligned,subjectAligned,subjectStrand,queryStrand:queryStart!<=queryEnd!?'+':'-',referenceTopology:subject.topology,querySpanCoverage:100*(Math.abs(queryEnd!-queryStart!)+1)/queryLength!,convention:'one_based_inclusive',queryKey:q});
 }
 const processed=/^# BLAST processed (\d+) queries\s*$/m.exec(raw);
 if(!/^# BLASTN /m.test(raw)||!processed||Number(processed[1])!==queries.length||observed.length!==queries.length||queries.some((_,i)=>!counts.has('q'+i)))throw new Error('BLAST output ended before all submitted queries were accounted for.');
 const queryEvidence=queries.map((q,i)=>{const key='q'+i,rows=hits.filter(h=>h.queryKey===key),subjects=new Set(rows.map(h=>h.referenceRevisionId));if(rows.length!==counts.get(key))throw new Error('BLAST reported hit counts disagree with its saved rows.');return {queryId:q.id,queryRevisionId:q.revisionId,reportedHits:rows.length,reportedSubjects:subjects.size,subjectLimit:parameters.maxHits,limitMayHaveBeenReached:subjects.size>=parameters.maxHits&&references.length>parameters.maxHits};});
 return {version:1,format:'BLAST tabular format 7',raw,parameters,hits,queries:queryEvidence,referenceCount:references.length,queryCount:queries.length,scope:'Only the supplied pinned sequence revisions; heuristic local alignment under the recorded settings.'};
}
