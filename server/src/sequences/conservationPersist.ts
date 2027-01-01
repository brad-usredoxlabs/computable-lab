import {contentHash} from '../revisions/RecordRevisionService.js';
import {alignmentDiagnostics,computeConservationIntervals,type AlignmentRow,type Region} from './conservationCompute.js';

/** No store, no ctx, no route: native persistence remains with SequenceService.
 * Artifact rows are the sole coordinate authority; request rows are forbidden. */
export function alignmentRowsFromSnapshot(snapshot:unknown):{ok:true;rows:AlignmentRow[]}|{ok:false;diagnostics:string[]}{
 const s=snapshot as {dataKind?:string;inlineValue?:unknown}|null;
 if(s?.dataKind!=='alignment'||!Array.isArray(s.inlineValue))return {ok:false,diagnostics:['conservation_alignment_artifact_invalid: dataKind '+s?.dataKind+', inlineValue '+(Array.isArray(s?.inlineValue)?'is an array':'is not an array')]};
 const diagnostics=alignmentDiagnostics(s.inlineValue);
 return diagnostics.length?{ok:false,diagnostics}:{ok:true,rows:structuredClone(s.inlineValue)};
}
export function planConservationIntervals(declaration:unknown,rows:AlignmentRow[],regions:Region[],identity:{artifactRevisionId:string;artifactContentHash:string;declarationHash:string}):{ok:true;records:Array<{id:string;payload:Record<string,unknown>}>}|{ok:false;diagnostics:string[]}{
 if(!identity?.artifactRevisionId||!identity.artifactContentHash||!identity.declarationHash)return {ok:false,diagnostics:['conservation_source_identity_missing: pin the artifact content, artifact revision and declaration']};
 if(!regions.length||new Set(regions.map(r=>r.start+':'+r.end)).size!==regions.length)return {ok:false,diagnostics:['conservation_regions_invalid: choose distinct regions']};
 const records=[];
 for(const region of regions){
  const result=computeConservationIntervals(declaration,rows,region);if(!result.ok)return result;
  const interval=result.intervals[0]!,id='CINT-'+contentHash({identity,rows,region,interval}).slice(0,24);
  records.push({id,payload:{kind:'conservation-interval',id,...interval}});
 }
 return {ok:true,records};
}
