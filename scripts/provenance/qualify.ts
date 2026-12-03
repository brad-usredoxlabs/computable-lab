/** Reproducible release campaign. All mutations occur in disposable native fixtures. */
import {readFile,mkdir,writeFile,open} from 'node:fs/promises';
import {fileURLToPath} from 'node:url';
import {join,resolve} from 'node:path';
import {spawn,execFileSync} from 'node:child_process';
import {createHash} from 'node:crypto';
import {createRequire} from 'node:module';
import {AjvValidator} from '../../server/src/validation/AjvValidator.js';
const root=fileURLToPath(new URL('../../',import.meta.url)),args=process.argv.slice(2),options:Record<string,string>={};
const {parse}=createRequire(join(root,'server/package.json'))('yaml');
for(let i=0;i<args.length;i+=2){if(!['--output','--baseline','--manifest'].includes(args[i]!)||!args[i+1])throw new Error('Usage: qualify.ts --output NEW_DIRECTORY [--baseline PREVIOUS_REPORT_DIRECTORY] [--manifest WORKTREE_MANIFEST]');options[args[i]!]=args[i+1]!;}
if(!options['--output'])throw new Error('A new evidence directory is required.');const output=resolve(options['--output']);await mkdir(output,{mode:0o700});
const manifestPath=options['--manifest']??'config/agent/source-qualification.yaml';if(manifestPath.startsWith('/')||manifestPath.split('/').includes('..'))throw new Error('Manifest must belong to this source worktree.');
const manifest=parse(await readFile(join(root,manifestPath),'utf8'));
const schema=parse(await readFile(join(root,'schema/query/source-qualification.schema.yaml'),'utf8'));
if(!new AjvValidator().validateWithSchema(manifest,schema).valid)throw new Error('Invalid source qualification manifest.');
for(const path of [...manifest.fingerprintRoots,...manifest.serverSuites,...manifest.appSuites,...manifest.browserCampaigns.map((c:any)=>c.script),manifest.performanceFile??'performance.json'])if(path.startsWith('/')||path.split('/').includes('..'))throw new Error('Campaign paths must remain in the source worktree.');
const fingerprint=async()=>{
 const files=execFileSync('git',['ls-files','-z','--cached','--others','--exclude-standard','--',...manifest.fingerprintRoots],{cwd:root,encoding:'utf8'}).split('\0').filter(Boolean).sort();
 const sources=[];for(const path of [...new Set(files)]){const hash=createHash('sha256').update(await readFile(join(root,path))).digest('hex');sources.push({path,hash});}
 return {hash:createHash('sha256').update(JSON.stringify(sources)).digest('hex'),sources};
};
const before=await fingerprint(),report:any={version:1,featureVersion:manifest.featureVersion,manifest:manifestPath,revision:execFileSync('git',['rev-parse','HEAD'],{cwd:root,encoding:'utf8'}).trim(),status:'failed',scope:manifest.scope,startedAt:new Date().toISOString(),sourceFingerprint:before.hash,cases:manifest.cases,commands:[]};
await writeFile(join(output,'sources.json'),JSON.stringify(before,null,2)+'\n',{mode:0o600});
async function run(id:string,commandArgs:string[],cwd:string){
 const log=await open(join(output,id+'.log'),'wx',0o600),started=Date.now();
 try{
  const exit=await new Promise<number>((resolveExit,reject)=>{const child=spawn(process.execPath,commandArgs,{cwd,stdio:['ignore',log.fd,log.fd],env:{...process.env,PROVENANCE_QUALIFICATION_OUTPUT:output}});const timer=setTimeout(()=>{child.kill('SIGTERM');reject(new Error(id+' exceeded its qualification budget.'));},manifest.limits.processTimeoutMs);child.on('error',error=>{clearTimeout(timer);reject(error);});child.on('exit',code=>{clearTimeout(timer);resolveExit(code??1);});});
  report.commands.push({id,args:commandArgs,cwd,exit,elapsedMs:Date.now()-started});process.stdout.write(id+': '+(exit===0?'passed':'failed')+'\n');if(exit!==0)throw new Error(id+' failed; inspect its evidence log.');
 }finally{await log.close();}
}
try{
 const vitest=join(root,'node_modules/vitest/vitest.mjs');
 // Run the same loader used to launch this script, independent of workspace executable shims.
 const loaderArgs=process.execArgv;
 for(const [id,suites]of [['server',manifest.serverSuites],['app',manifest.appSuites]] as const)await run(id,[vitest,'run','--config','vitest.config.ts',...suites,'--testTimeout='+manifest.limits.testTimeoutMs,'--maxWorkers='+manifest.limits.workers,'--minWorkers=1'],join(root,id));
 for(const campaign of manifest.browserCampaigns)await run(campaign.id,[...loaderArgs,join(root,campaign.script),'--output',join(output,campaign.id),...campaign.arguments],root);
 const after=await fingerprint();if(after.hash!==before.hash)throw new Error('Campaign sources changed during qualification. Rerun against stable source files.');
 report.performance=JSON.parse(await readFile(join(output,manifest.performanceFile??'performance.json'),'utf8'));
 if(options['--baseline']){
  const baseline=JSON.parse(await readFile(join(resolve(options['--baseline']),manifest.performanceFile??'performance.json'),'utf8'));report.baseline={metrics:baseline,ratios:{}};
  if(manifest.featureVersion==='graph-queries-v2'){
   const shape=(v:any)=>JSON.stringify({fixture:v.fixture,numericPoints:v.numericPoints,planningMode:v.planningMode,datasets:v.datasets.map((d:any)=>({id:d.id,branches:d.branches,anchoredBranch:d.anchoredBranch}))});
   if(shape(baseline)!==shape(report.performance))throw new Error('Baseline corpus, scope or planning mode differs from this campaign.');
  }
  for(const key of ['coldMs','warmMs','indexCatchupMs']){if(![report.performance[key],baseline[key]].every(v=>typeof v==='number'&&Number.isFinite(v)&&v>=0))throw new Error('Missing or invalid measured performance for '+key);const ratio=report.performance[key]/Math.max(baseline[key],1);report.baseline.ratios[key]=ratio;if(ratio>manifest.limits.baselineLatencyRatio)throw new Error('Lookup performance exceeded the declared baseline ratio for '+key);}
 }
 report.status='passed';
}catch(error){report.error=error instanceof Error?error.message:String(error);process.exitCode=1;}
finally{report.finishedAt=new Date().toISOString();await writeFile(join(output,'report.json'),JSON.stringify(report,null,2)+'\n',{mode:0o600});}
process.stdout.write('Evidence: '+output+'\n');
