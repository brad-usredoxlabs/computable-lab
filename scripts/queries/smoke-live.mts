/** Bounded read-only release probe. Never initializes a server or dispatches scientific work. */
import {mkdir,writeFile} from 'node:fs/promises';
import {execFileSync} from 'node:child_process';
import {resolve,join} from 'node:path';
import {createHash} from 'node:crypto';
const args=process.argv.slice(2),options:Record<string,string>={};
const names=['--url','--actor','--kind','--record','--stage','--source-dir','--data-repo','--output'];
for(let i=0;i<args.length;i+=2){if(!names.includes(args[i]!)||!args[i+1])throw new Error('Required pairs: '+names.join(', '));options[args[i]!]=args[i+1]!;}
for(const name of names)if(!options[name])throw new Error('Missing '+name);
if(!['run','protocol','gc-annotated-standard'].includes(options['--kind']!))throw new Error('Choose a qualified small metadata kind.');
if(!['gc-read-only','workflow-read-only'].includes(options['--stage']!))throw new Error('Choose an admitted read stage.');
const output=resolve(options['--output']!);await mkdir(output,{mode:0o700});
const head=()=>execFileSync('git',['--git-dir='+options['--data-repo'],'rev-parse','refs/heads/main'],{encoding:'utf8'}).trim();
const report:any={version:1,scope:'live bounded read-only metadata; no scientific Save, job dispatch or model call',url:options['--url'],revision:execFileSync('git',['rev-parse','HEAD'],{cwd:options['--source-dir'],encoding:'utf8'}).trim(),startedAt:new Date().toISOString(),scientificCommitBefore:head(),requests:[],status:'failed'};
async function read(path:string,payload?:unknown){
 const start=performance.now(),response=await fetch(new URL(path,options['--url']),{method:payload?'POST':'GET',headers:{'x-user-id':options['--actor']!,'content-type':'application/json'},...(payload?{body:JSON.stringify(payload)}:{}),signal:AbortSignal.timeout(30000)});
 const text=await response.text();report.requests.push({path,status:response.status,ms:performance.now()-start,bytes:Buffer.byteLength(text)});
 if(!response.ok)throw new Error(path+' returned '+response.status);if(Buffer.byteLength(text)>262144)throw new Error('Unexpectedly large metadata response');return JSON.parse(text);
}
try{
 await read('/api/health');const me=await read('/api/me');
 if(me.user?.recordId!==options['--actor']&&me.userId!==options['--actor'])throw new Error('The server did not resolve the requested actor.');
 const sources=await read('/api/sources/status'),caps=await read('/api/search/graph/capabilities');
 if(!sources.readerEnabled||sources.captureAffected!==false||caps.readOnly!==true||caps.admission?.stage!==options['--stage']||!caps.admission?.allowed)throw new Error('Source/query admission differs from the qualified scope.');
 report.sourceAdmission=sources;report.queryAdmission=caps.admission;
 const query={queryVersion:2,op:'match',match:{nodes:[{as:'n',kind:options['--kind'],selector:{mode:'identity',id:{kind:'literal',value:options['--record']}}}],edges:[]},return:[{as:'source',expression:{kind:'reference',node:'n',equality:'version'}}]};
 const result=await read('/api/search/graph',query);if(result.error||result.rows?.length!==1)throw new Error('The selected permitted source did not produce one metadata binding.');
 const cell=result.rows[0].values.source;if(cell?.type!=='reference'||cell.value.id!==options['--record'])throw new Error('The returned identity differs from the selected source.');
 const exact=structuredClone(query);(exact.match.nodes[0] as any).selector={mode:'exact',source:{kind:'param',name:'version'}};(exact as any).parameters={version:{type:'source',value:cell.value.source}};
 const reopened=await read('/api/search/graph',exact);if(reopened.error||reopened.rows?.length!==1||JSON.stringify(reopened.rows[0].values.source)!==JSON.stringify(cell))throw new Error('The exact source could not be reopened.');
 const plan=await read('/api/search/graph/plan',{queryVersion:2,text:'Find protocols',execute:false});if(plan.status!=='ready'||!plan.deterministic)throw new Error('Offline planning unavailable.');
 report.binding={kind:options['--kind'],identityHash:createHash('sha256').update(options['--record']!).digest('hex'),rows:result.rows.length,coverage:result.coverage,proofCount:result.proofs.length,exactReopened:true};report.offlinePlan=plan.status;report.status='passed';
}catch(error){report.error=error instanceof Error?error.message:String(error);process.exitCode=1}
finally{report.scientificCommitAfter=head();report.scientificCommitUnchanged=report.scientificCommitBefore===report.scientificCommitAfter;if(!report.scientificCommitUnchanged){report.status='failed';report.error='Scientific repository changed during the read-only probe; inspect concurrent activity.';process.exitCode=1}report.finishedAt=new Date().toISOString();await writeFile(join(output,'report.json'),JSON.stringify(report,null,2)+'\n',{flag:'wx',mode:0o600});}
process.stdout.write(JSON.stringify({status:report.status,error:report.error,output})+'\n');
