import {readFile,mkdir,writeFile,copyFile,realpath} from 'node:fs/promises';
import {resolve,dirname,basename} from 'node:path';
import {createHash} from 'node:crypto';
// Collect only successful executions. This does not execute or certify science;
// qualify:journey independently checks contracts, suites and each proof hash.
const args=process.argv.slice(2),value=name=>args[args.indexOf(name)+1],all=name=>args.flatMap((v,i)=>v===name?[args[i+1]]:[]);
if(!args.includes('--plan')||!args.includes('--out')||!args.includes('--proof'))throw new Error('Usage: node scripts/collect-journey-evidence.mjs --plan plan.json --proof proof.json [--proof another.json] [--model-failure failure.json] --out receipt.json');
const plan=JSON.parse(await readFile(resolve(value('--plan')),'utf8')),out=resolve(value('--out')),directory=dirname(out),cases=[],modelAttempts=[];
await mkdir(directory,{recursive:true});
for(const [i,path]of all('--proof').entries()){
 const bytes=await readFile(resolve(path)),proof=JSON.parse(bytes);
 if(proof.contractHash!==plan.contractHash||proof.journey!==plan.journey||proof.status!=='passed'||!proof.browserVersion||!Array.isArray(proof.caseIds)||!proof.checks?.length)throw new Error('Not a passing native browser execution: '+path);
 const name=plan.journey+'-'+i+'-proof.json',target=resolve(directory,name);if(await realpath(resolve(path))!==await realpath(target).catch(()=>''))await copyFile(resolve(path),target);
 const hash=createHash('sha256').update(bytes).digest('hex');
 for(const id of proof.caseIds)if(plan.campaign.cases.includes(id)&&!cases.some(c=>c.id===id))cases.push({id,status:'passed',proofFile:name,proofHash:hash,browserVersion:proof.browserVersion});
 modelAttempts.push(...(proof.modelAttempts??[]));
}
for(const path of all('--model-failure')){const failure=JSON.parse(await readFile(resolve(path),'utf8'));modelAttempts.unshift({prompt:failure.prompt,configuredModel:failure.model,status:'failed',error:failure.delivery?.result?.error??failure.error,requestId:failure.requestId})}
await writeFile(out,JSON.stringify({version:1,journey:plan.journey,contractHash:plan.contractHash,checkedAt:new Date().toISOString(),cases,modelAttempts},null,2)+'\n');
console.log('Collected '+cases.length+'/'+plan.campaign.cases.length+' required browser cases. Run qualify:journey to evaluate the receipt.');
