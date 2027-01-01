import {contentHash} from '../revisions/RecordRevisionService.js';
import type {Product} from './sequenceEngine.js';

export class SpecificityError extends Error {constructor(message:string,public status=422){super(message)}}
export const specificityFail=(message:string,status=422):never=>{throw new SpecificityError(message,status)};
export function summarizeSpecificity(scope:Record<string,any>,kind:string,value:any,queries:Array<{role:string;id:string;revisionId?:string}>){
 const included=scope.members.filter((m:any)=>m.included),rows:Array<Record<string,any>>=[];
 for(const member of scope.members){
  if(!member.included){rows.push({sequenceId:member.sequenceId,revisionId:member.revisionRef.id,label:member.label,group:member.group,status:'unsearched-excluded',reason:member.reason});continue;}
  const ambiguity=Number(member.ambiguousBases)>0;
  if(kind==='blastn')for(const query of queries){
   const evidence=value.queries.find((q:any)=>q.queryId===query.id&&q.queryRevisionId===query.revisionId);
   if(!evidence)specificityFail('A selected oligo has no completed BLAST query evidence.');
   const hits=value.hits.filter((h:any)=>h.queryId===query.id&&h.queryRevisionId===query.revisionId&&h.referenceRevisionId===member.revisionRef.id);
   rows.push({sequenceId:member.sequenceId,revisionId:member.revisionRef.id,label:member.label,group:member.group,role:query.role,reportedHits:hits.length,status:hits.length?'hits-reported':evidence.limitMayHaveBeenReached?'unresolved-hit-limit':ambiguity?'unresolved-ambiguous-reference':'no-hit-reported-under-settings',limitMayHaveBeenReached:evidence.limitMayHaveBeenReached,ambiguousBases:member.ambiguousBases});
  }else{
   const products=(value as Product[]).filter(p=>p.referenceId===member.sequenceId&&p.referenceRevisionId===member.revisionRef.id);
   rows.push({sequenceId:member.sequenceId,revisionId:member.revisionRef.id,label:member.label,group:member.group,status:products.length?'products-reported':ambiguity?'unresolved-ambiguous-reference':'no-product-reported-under-settings',reportedProducts:products.length,withExactInternalProbe:products.filter(p=>p.probeSites.length).length,ambiguousBases:member.ambiguousBases});
  }
 }
 for(const member of scope.coverage.missingObjectiveMembers)rows.push({...member,status:'unsearched-missing-from-comparators'});
 return {kind,scopeId:scope.id,scopeHash:scope.contentHash,scopeDescription:scope.coverage.description,searchedMembers:included.length,excludedMembers:scope.members.length-included.length,missingObjectiveMembers:scope.coverage.missingObjectiveMembers,rows,completePublicDatabaseSearch:false,negativeInterpretation:'No reported hit/product is bounded by included revisions, declared settings, reporting limits and ambiguity; it is not universal specificity or experimental performance.',resultHash:contentHash(value)};
}
