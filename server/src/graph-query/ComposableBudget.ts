import {setImmediate} from 'node:timers/promises';
import {ComposableError,type ComposableCatalog} from './ComposableCatalog.js';
export class ComposableBudget {
 private readonly deadline:number;private steps=0;private candidates=0;private fields=0;private records=0;
 constructor(readonly limits:ComposableCatalog['limits'],readonly signal?:AbortSignal){this.deadline=performance.now()+limits.timeoutMs;}
 check(){if(this.signal?.aborted)throw new ComposableError('cancelled','The query was cancelled.','none');if(performance.now()>this.deadline)throw new ComposableError('budget-exceeded','Narrow the question to fit the configured read budget; no absence is established.','narrow-scope');}
 charge(kind:'step'|'candidate'|'field'|'record'='step'){
  this.check();let n:number,max:number;
  if(kind==='candidate'){n=++this.candidates;max=this.limits.maxCandidates;}
  else if(kind==='field'){n=++this.fields;max=this.limits.maxFieldReads;}
  else if(kind==='record'){n=++this.records;max=this.limits.maxRecordReads;}
  else{n=++this.steps;max=this.limits.maxSteps;}
  if(n>max)throw new ComposableError('budget-exceeded','Narrow the question to fit the configured '+kind+' budget; no absence is established.','narrow-scope');
 }
 bindings(n:number){this.check();if(n>this.limits.maxIntermediateBindings)throw new ComposableError('budget-exceeded','The intermediate binding budget was exceeded; no absence is established.','narrow-scope');}
 async yield(){this.charge();if(this.steps%128===0)await setImmediate();this.check();}
 async wait<T>(work:()=>Promise<T>):Promise<T>{
  this.check();let timer:ReturnType<typeof setTimeout>|undefined;let cancel:(()=>void)|undefined;
  try{return await Promise.race([work(),new Promise<never>((_,reject)=>{timer=setTimeout(()=>reject(new ComposableError('budget-exceeded','The query exceeded its time budget; no absence is established.','narrow-scope')),Math.max(1,this.deadline-performance.now()));cancel=()=>reject(new ComposableError('cancelled','The query was cancelled.','none'));this.signal?.addEventListener('abort',cancel,{once:true});})]);}
  finally{if(timer)clearTimeout(timer);if(cancel)this.signal?.removeEventListener('abort',cancel);}
 }
}
