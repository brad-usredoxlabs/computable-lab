import {readFileSync} from 'node:fs';
import {parse} from 'yaml';

/** Plain engine-semantics data for fixed-backbone oligo placement, following
 * the GC engine-contract precedent. Read-only: it never invokes an engine and
 * never substitutes for the frozen parameters, endpoint identity or saved
 * artifact of a comparison run. */
const contract=parse(readFileSync(new URL('../../../config/sequence-analysis/oligo-placement-semantics.yaml',import.meta.url),'utf8')) as Record<string,any>;

export function oligoPlacementEngineContract(){
 return {known:true as const,operation:contract.operation,engine:contract.engine,semantics:contract.semantics,hardConstraints:contract.semantics?.hardConstraints??{},inspection:contract.inspection,nonClaims:Array.isArray(contract.nonClaims)?contract.nonClaims:[]};
}
/** Evidence limits shown to the model and the review surface come from the
 * declared non-claims, never from prose policy hardcoded in TypeScript. */
export function oligoPlacementEvidenceLimits():string[]{return Array.isArray(contract.nonClaims)?[...contract.nonClaims]:[]}