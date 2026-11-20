/** Isolate native Apply bookkeeping from unrelated changes to the run. The
 * baseline is captured by the controller before writes; the receipt identifies
 * this exact placement attempt. Missing evidence always fails closed. */
export interface PlacementRecoveryPolicy {receiptPath:string;managedFields:string[]}
function object(value:unknown):Record<string,unknown>{return value&&typeof value==='object'&&!Array.isArray(value)?value as Record<string,unknown>:{}}
function canonical(value:unknown):string{
 if(Array.isArray(value))return '['+value.map(canonical).join(',')+']'
 if(value&&typeof value==='object')return '{'+Object.entries(value).filter(([,v])=>v!==undefined).sort(([a],[b])=>a.localeCompare(b)).map(([key,v])=>JSON.stringify(key)+':'+canonical(v)).join(',')+'}'
 return JSON.stringify(value)??'null'
}
export function samePlacementOrigin(current:unknown,baseline:unknown,attempt:unknown,policy:PlacementRecoveryPolicy){
 if(!baseline||!attempt)return false
 let receipt:unknown=current
 for(const key of policy.receiptPath.split('.'))receipt=object(receipt)[key]
 if(receipt!==attempt)return false
 const strip=(payload:unknown)=>Object.fromEntries(Object.entries(object(payload)).filter(([key])=>!policy.managedFields.includes(key)))
 return canonical(strip(current))===canonical(strip(baseline))
}
