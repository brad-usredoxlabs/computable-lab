import {contentHash, object} from '../revisions/RecordRevisionService.js';

/** A form remains the working document. Adapters declare paths, not a second
 * writer. These operations are shared by native proposal owners. */
export function projectFormProposal(fields:Record<string,unknown>, intent:Record<string,unknown>, paths:Record<string,string>, compiledValues:Record<string,unknown>={}) {
 return {...fields,...Object.fromEntries(Object.entries(paths).filter(([key])=>intent[key]!==undefined).map(([key,path])=>[path,intent[key]])),...compiledValues};
}
export function reviseFormProposal(intent:Record<string,unknown>, before:Record<string,unknown>, after:Record<string,unknown>, paths:Record<string,string>) {
 const changed=Object.keys({...before,...after}).filter(key=>contentHash(before[key])!==contentHash(after[key]));
 const inverse=new Map(Object.entries(paths).map(([key,path])=>[path,key]));
 if(changed.some(path=>!inverse.has(path)))return null;
 const next={...intent};for(const path of changed){const key=inverse.get(path)!;if(after[path]===undefined)delete next[key];else next[key]=after[path]}
 return next;
}
export function proposalFields(value:unknown, allowed:string[]) {
 return Object.fromEntries(Object.entries(object(value)).filter(([key])=>allowed.includes(key)));
}
