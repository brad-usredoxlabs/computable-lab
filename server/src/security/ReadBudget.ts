import {AsyncLocalStorage} from 'node:async_hooks';
const budgets=new AsyncLocalStorage<{deadline:number;expired:boolean}>();
function exceeded():Error{return Object.assign(new Error('The authorized read exceeded its budget; no absence is established.'),{status:422});}
export function checkReadBudget():void{const scope=budgets.getStore();if(scope&&(scope.expired||performance.now()>scope.deadline))throw exceeded();}
/** Timeouts only stop reads. They cannot submit or repeat a native action. */
export function withReadBudget<T>(milliseconds:number,work:()=>Promise<T>):Promise<T>{
 const parent=budgets.getStore();
 if(parent){checkReadBudget();return work();}
 const scope={deadline:performance.now()+milliseconds,expired:false};
 return budgets.run(scope,async()=>{
  let timer:ReturnType<typeof setTimeout>|undefined;
  const timeout=new Promise<never>((_,reject)=>{timer=setTimeout(()=>{scope.expired=true;reject(exceeded());},milliseconds);});
  try{return await Promise.race([work(),timeout]);}finally{if(timer)clearTimeout(timer);}
 });
}
