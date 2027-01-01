import {reverseComplement,type AlphabetSpec,type PcrParameters,type Product,type Template,type BindingSite} from './sequenceEngine.js';
import {contentHash} from '../revisions/RecordRevisionService.js';

/** Validate the reported products locally against their pinned source bases.
 * Inspection does not scan comparator sequences or rerun the PCR search. */
export function validatePcrEvidence(products:Product[],references:Template[],forward:string,reverse:string,probe:string|undefined,parameters:PcrParameters,alphabet:AlphabetSpec){
 const refuse=(s:string):never=>{throw new Error('Saved PCR evidence: '+s)};
 if(!Array.isArray(products)||products.length>parameters.maxProducts)refuse('invalid product list or exceeded limit.');
 const mismatch=(query:string,site:string)=>{const offsets:number[]=[];for(let i=0;i<query.length;i++){const q=alphabet.symbols[query[i]!],s=alphabet.symbols[site[i]!];if(!q||!s)refuse('invalid binding symbol.');if(![...s!].every(b=>q!.includes(b)))offsets.push(i+1)}return offsets};
 for(const product of products){
  const source=references.find(r=>r.id===product.referenceId&&r.revisionId===product.referenceRevisionId);if(!source)refuse('unknown reference revision.');
  const original=source!.residues.toUpperCase(),n=original.length;
  if(!['+','-'].includes(product.strand)||![product.start,product.end,product.length].every(Number.isInteger)||product.start<1||product.start>n||product.end<1||product.end>n||product.length<parameters.minLength||product.length>parameters.maxLength||product.length>n||product.length<forward.length+reverse.length)refuse('invalid product bounds.');
  const oriented=product.strand==='+'?original:reverseComplement(original,alphabet),offset=product.strand==='+'?product.start-1:n-product.start,extended=source!.topology==='circular'?oriented+oriented:oriented,coordinate=(i:number)=>product.strand==='+'?(i%n)+1:n-(i%n),end=offset+product.length;
  if(product.wrapsOrigin!==(end>n)||end>n&&source!.topology!=='circular'||coordinate(end-1)!==product.end)refuse('strand/origin endpoints changed.');
  const template=extended.slice(offset,end),residues=forward+template.slice(forward.length,-reverse.length)+reverseComplement(reverse,alphabet),f=mismatch(forward,template.slice(0,forward.length)),r=mismatch(reverse,reverseComplement(template.slice(-reverse.length),alphabet));
  if(product.templateResidues!==template||product.residues!==residues||f.length>parameters.maxMismatches||r.length>parameters.maxMismatches||f.some(p=>p>forward.length-parameters.exactThreePrime)||r.some(p=>p>reverse.length-parameters.exactThreePrime))refuse('binding bases/mismatch rules changed.');
  const forwardSite={start:coordinate(offset),end:coordinate(offset+forward.length-1),strand:product.strand,mismatches:f},reverseSite={start:coordinate(end-1),end:coordinate(end-reverse.length),strand:product.strand==='+'?'-':'+',mismatches:r};
  if(contentHash(forwardSite)!==contentHash(product.forward)||contentHash(reverseSite)!==contentHash(product.reverse))refuse('oriented primer binding sites changed.');
  const expected:BindingSite[]=[];
  if(probe){const internal=template.slice(forward.length,-reverse.length);for(const ps of ['+','-'] as const){const search=ps==='+'?internal:reverseComplement(internal,alphabet);for(let i=0;i<=search.length-probe.length;i++)if(!mismatch(probe,search.slice(i,i+probe.length)).length){const start=offset+forward.length+(ps==='+'?i:internal.length-i-probe.length);expected.push({start:coordinate(start),end:coordinate(start+probe.length-1),strand:ps==='+'?product.strand:product.strand==='+'?'-':'+',mismatches:[]})}}}
  if(contentHash(expected)!==contentHash(product.probeSites))refuse('exact internal probe sites changed.');
 }
 return products;
}
