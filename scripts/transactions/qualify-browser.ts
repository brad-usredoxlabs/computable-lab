/** Real browser -> controller -> native accept -> real Git, on an owned disposable stack. */
import { chromium } from 'playwright';
import { cp, mkdir, writeFile, lstat } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { execFileSync } from 'node:child_process';
import { gcAnalysisHarness, gcTestActor, gcTuple } from '../../server/src/contracts/gcAnalysisHarness.js';
import { ChatTaskService } from '../../server/src/agent-runtime/ChatTaskService.js';
import { GcAnalysisTaskService } from '../../server/src/agent-runtime/GcTaskService.js';
import { taskRoot } from '../../server/src/agent-runtime/WorkspaceTaskEntry.js';
import { pickFreePorts, materializeRunDirs, renderThrowawayConfig, spawnStack, waitForBackend, waitForFrontend, killStack, dirDigest } from '../trunk-journeys/lib/stack.js';
import type { EmbeddedGitRepoAdapter } from '../../server/src/repo/EmbeddedGitRepoAdapter.js';
const args=process.argv.slice(2);
if(args.length!==2||args[0]!=='--output'||!args[1])throw new Error('Usage: qualifyTransactionBrowser.ts --output NEW_DIRECTORY');
const output=resolve(args[1]);await lstat(output).then(()=>{throw new Error('Output already exists');},error=>{if(error.code!=='ENOENT')throw error;});await mkdir(output);
const root=fileURLToPath(new URL('../../',import.meta.url)),live=await dirDigest(join(process.env.HOME!,'.computable-lab'));
const fixture=await gcAnalysisHarness(),previousThreads=process.env.AI_THREADS_ROOT;
let stack:ReturnType<typeof spawnStack>|undefined,browser:Awaited<ReturnType<typeof chromium.launch>>|undefined;
const report:any={version:1,status:'failed',scope:'Real browser five-folder acceptance, refresh, reload and retry; no AI, instrument or integration execution.',startedAt:new Date().toISOString()};
try {
  process.env.AI_THREADS_ROOT=join(fixture.root,'browser-threads');
  const ports=await pickFreePorts([3198,3199,3200],[5298,5299,5300]);
  const dirs={runRoot:fixture.root,dataDir:join(fixture.root,'repository'),workspacesDir:join(fixture.root,'workspaces'),mountDir:fixture.source,configPath:join(fixture.root,'config.yaml')};
  await materializeRunDirs(dirs,ports);
  await writeFile(dirs.configPath,renderThrowawayConfig(dirs,ports).replace('id: journeys-mnt','id: source'));
  const binding={endpoint:'event-editor' as const,scope:'RUN-GCA-TEST',threadId:'transaction-browser'},workspace={operation:'compose-workstate',tabs:[{surface:'gc-analysis',target:{recordId:'RUN-GCA-TEST'}}],activeTab:{index:0}};
  const chat=new ChatTaskService(fixture.ctx,taskRoot(fixture.ctx));
  await chat.run(gcTestActor,'Prepare the five fixture samples','analysis',{runId:'RUN-GCA-TEST',vocabPackId:'liquid-handling/v1',labwares:[],availableVerbs:[],eventSummary:'Isolated transaction qualification',journeyThread:{...binding,messageId:'browser-start',originRoute:'/runs/RUN-GCA-TEST'}},async()=>({success:true,workstateProposal:workspace}),()=>{});
  const attached=(await chat.attach(gcTestActor,binding))!,owner={conversationId:attached.state.conversationId,taskId:attached.state.activeTaskId!};
  const entry=await fixture.native.compile({adapter:'workstate',intent:workspace,taskOwner:owner});
  if(!entry.canAccept)throw new Error(JSON.stringify(entry.diagnostics));await fixture.native.accept(gcTuple(entry));
  const service=new GcAnalysisTaskService(fixture.ctx,taskRoot(fixture.ctx),gcTestActor),view=await service.start({taskOwner:owner,review:gcTuple(entry)}),action=view.state.tasks[0]!.actions[0]!;
  const samples=[];
  for(let i=1;i<=5;i++){const name=`BROWSER-${i}.D`;await cp(join(fixture.source,'SAMPLE.D'),join(fixture.source,name),{recursive:true});samples.push({folder:{deviceId:'source',directoryKey:name},label:`Browser sample ${i}`});}
  const review=await service.compileReview(owner.conversationId,{taskId:owner.taskId,actionId:action.actionId,expectedRevision:view.state.revision,intent:{operation:'save-gc-sample-collection',runId:'RUN-GCA-TEST',title:'Transaction browser qualification',annotatedStandardRef:fixture.standard.annotatedStandardRef,samples}});
  if(!review.compiled.canAccept)throw new Error(JSON.stringify(review.compiled.diagnostics));
  stack=spawnStack({worktree:root,ports,dirs,logsDir:output});
  await waitForBackend(ports.backend);await waitForFrontend(ports.frontend);
  browser=await chromium.launch({headless:true});
  const page=await browser.newPage({extraHTTPHeaders:{'x-user-id':gcTestActor},viewport:{width:1440,height:1100}});
  const errors:string[]=[];page.on('pageerror',error=>errors.push(error.message));
  const base=`http://127.0.0.1:${ports.frontend}`;
  await page.goto(base+review.view.projection.route);await page.getByRole('button',{name:'Accept',exact:true}).waitFor({timeout:60000});
  await page.screenshot({path:join(output,'before.png'),fullPage:true});
  const repo=fixture.ctx.repoAdapter as EmbeddedGitRepoAdapter,count=()=>Number(execFileSync('git',['--git-dir',repo.bareRepoPath,'rev-list','--count','main'],{encoding:'utf8'}));
  const before=count(),started=performance.now();
  const savedResponse=page.waitForResponse(response=>response.request().method()==='POST'&&response.url().includes('/save'),{timeout:60000});
  await page.getByRole('button',{name:'Accept',exact:true}).click();
  const response=await savedResponse,body=await response.json();
  if(!response.ok())throw new Error(JSON.stringify(body));
  const acceptResponseMs=performance.now()-started;
  await page.getByRole('button',{name:'Prepare Browser sample 5',exact:true}).waitFor({timeout:60000});
  const visibleMs=performance.now()-started,commits=count()-before;
  if(commits!==1)throw new Error('Browser acceptance published '+commits+' commits');
  await page.screenshot({path:join(output,'saved.png'),fullPage:true});await page.reload();
  await page.getByRole('button',{name:'Prepare Browser sample 5',exact:true}).waitFor({timeout:60000});
  const retry=await new (await import('../../server/src/drafts/FormDraftService.js')).FormDraftService(fixture.ctx,gcTestActor).accept(gcTuple(review.compiled));
  if(count()-before!==1)throw new Error('Retry published additional scientific writes');
  const status:any=await (await fetch(`http://127.0.0.1:${ports.backend}/api/transactions/status`)).json();
  if(status.publicationMode!=='enabled'||status.capabilities?.atomicPublication!==true)throw new Error('Incorrect rollout diagnostics');
  if(errors.length)throw new Error('Browser errors: '+errors.join('; '));
  // Exercise the production config/factory/startup path under operational rollback.
  const frozen=await repo.captureSnapshot();
  await killStack(stack,'transactions-read-only-restart');stack=undefined;
  const readOnlyLogs=join(output,'read-only');await mkdir(readOnlyLogs);
  await writeFile(dirs.configPath,renderThrowawayConfig(dirs,ports).replace('id: journeys-mnt','id: source')+'\ntransactions:\n  publicationMode: read-only\n');
  stack=spawnStack({worktree:root,ports,dirs,logsDir:readOnlyLogs});
  await waitForBackend(ports.backend);await waitForFrontend(ports.frontend);
  await page.goto(base+review.view.projection.route);
  await page.getByRole('button',{name:'Prepare Browser sample 5',exact:true}).waitFor({timeout:60000});
  const headers={'x-user-id':gcTestActor,'content-type':'application/json'};
  const refused=await fetch(`http://127.0.0.1:${ports.backend}/api/records`,{method:'POST',headers,body:JSON.stringify({schemaId:'https://computable-lab.com/schema/computable-lab/study.schema.yaml',payload:{kind:'study',recordId:'STU-READONLY-BROWSER',title:'Must not save',shortSlug:'must-not-save'}})}),refusal=await refused.text();
  if(refused.ok||!refusal.includes('read-only'))throw new Error('Read-only HTTP publication did not fail closed: '+refusal);
  const replay=await fetch(`http://127.0.0.1:${ports.backend}/api/drafts/accept`,{method:'POST',headers,body:JSON.stringify(gcTuple(review.compiled))});
  if(!replay.ok)throw new Error('Read-only HTTP receipt recovery failed: '+await replay.text());
  const disabled:any=await (await fetch(`http://127.0.0.1:${ports.backend}/api/transactions/status`)).json();
  if(disabled.publicationMode!=='read-only'||(await repo.captureSnapshot()).commit!==frozen.commit)throw new Error('Read-only startup or requests changed the scientific reference');
  report.rollback={restarted:true,publicationMode:disabled.publicationMode,newSaveStatus:refused.status,acceptedRetryStatus:replay.status,commits:0,readableAfterReload:true};
  report.status='passed';Object.assign(report,{ports,commits,samples:5,acceptResponseMs,visibleMs,reloaded:true,retryCommits:0,collectionRef:retry.collectionRef,diagnostics:status,pageErrors:errors});
}catch(error){report.error=(error as Error).stack;process.exitCode=1;}
finally {
  await browser?.close();if(stack)await killStack(stack,'transactions-phase6');
  if(previousThreads===undefined)delete process.env.AI_THREADS_ROOT;else process.env.AI_THREADS_ROOT=previousThreads;
  await fixture.close();const after=await dirDigest(join(process.env.HOME!,'.computable-lab'));
  report.liveData={before:live,after};report.liveDataUnchanged=JSON.stringify(live)===JSON.stringify(after);if(!report.liveDataUnchanged){report.status='failed';process.exitCode=1;}
  report.finishedAt=new Date().toISOString();await writeFile(join(output,'report.json'),JSON.stringify(report,null,2)+'\n',{flag:'wx'});
}
console.log(JSON.stringify({output,status:report.status,error:report.error}));
