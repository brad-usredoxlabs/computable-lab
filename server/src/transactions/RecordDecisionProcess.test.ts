/** Isolated real-process worker; invoked only by RecordDecisionCrashes.test.ts. */
import { it } from 'vitest';
import { writeFile, readFile } from 'node:fs/promises';
import { recordHarness, BASE } from '../contracts/recordHarness.js';
import { recordDecision } from './recordOperation.js';
const input=process.env.CL_RECORD_DECISION_PROCESS;
it.skipIf(!input)('runs the disposable record decision worker',async()=>{
  const config=JSON.parse(input!),h=await recordHarness(config.root);
  const objects=await (h.ctx.repoAdapter as any).repository();
  objects.options.onPhase=async(phase:string)=>{
    if(phase!==config.stop)return;
    process.stdout.write('RECORD_DECISION_READY\n');
    while(!await readFile(config.result+'.release','utf8').then(()=>true).catch(()=>false)) await new Promise(resolve=>setTimeout(resolve,25));
  };
  try {
    const value=await recordDecision(h.ctx.store,{actorId:'USR-CONTRACT',operationId:config.operationId,input:{v:1},message:'Cross-process reviewed decision'},async()=>{
      for(const id of ['STU-PROCESS-A','STU-PROCESS-B']) {
        const result=await h.ctx.store.create({envelope:{schemaId:BASE+'study.schema.yaml',recordId:id,payload:{kind:'study',recordId:id,title:id,shortSlug:id.toLowerCase()}}});
        if(!result.success)throw new Error(result.error);
      }
      return {ids:['STU-PROCESS-A','STU-PROCESS-B'],winner:config.name};
    });
    await writeFile(config.result,JSON.stringify({ok:true,value}));
  }catch(error) {await writeFile(config.result,JSON.stringify({ok:false,error:(error as Error).message}));}
},60000);
