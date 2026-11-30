/** Fixed isolated campaigns; never accepts a live repository/config/data directory. */
import { spawn } from 'node:child_process';
import { mkdtemp, readFile, rm, writeFile, lstat } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { benchmarkGcAcceptance } from '../transactions/gcBenchmark.js';
const canary=['src/transactions/rollout.test.ts','src/transactions/workflowQualification.test.ts'];
const expanded=[
  'src/config/loader.test.ts','src/repo/RepoAdapter.test.ts','src/repo/EmbeddedGitRepoAdapter.test.ts','src/repo/withFileLock.test.ts',
  'src/transactions/trace.test.ts','src/api/handlers/RecordHandlers.authoring.test.ts',
  'src/ingestion/IngestionWorker.extractionRunner.test.ts','src/terms/MigrateTerms.test.ts',
  'src/terms/seedBiologicalTerms.test.ts','src/scripts/applyOwnershipDefaults.test.ts',
  'src/scripts/migrateRecordLifecycles.test.ts','src/ingestion/vendor-protocol/Wave2SemanticFamilyPass.test.ts',
  'src/ingestion/vendor-protocol/VendorProtocolCandidateService.test.ts','src/sequences/SequenceService.test.ts',
  'src/protocol-intake/ProtocolIntakeService.test.ts',
  'src/transactions/RecordDecisionCrashes.test.ts','src/transactions/recordOperation.test.ts',
  'src/transactions/httpDecisions.test.ts','src/mcp/tools/decisionRegister.test.ts',
  'src/transactions/applicationBoundaries.test.ts','src/transactions/inventory.test.ts',
  'src/transactions/contract.test.ts','src/repo/GitTransactions.test.ts',
  'src/repo/GitTransactionCrashes.test.ts','src/repo/RemoteTransactions.test.ts',
  'src/store/RecordTransactions.test.ts','src/drafts/FormDraftTransactions.test.ts',
  'src/analysis/analysisRunner.test.ts','src/analysis/analysisRunner.engine.test.ts',
  'src/agent-runtime/GcAnalysisWorkflow.test.ts','src/analysis/GcSampleCollectionIntegration.test.ts',
  'src/materials/PreparationDraft.test.ts','src/execution/ExecutionTaskService.test.ts',
];
const root=fileURLToPath(new URL('../../../',import.meta.url)),args=process.argv.slice(2);
if(args[0]!=='--stage'||!['canary','all'].includes(args[1]??'')||args[2]!=='--output'||!args[3]||![4,5].includes(args.length)||(args.length===5&&(args[4]!=='--performance'||args[1]!=='all')))
  throw new Error('Usage: qualifyTransactions.ts --stage canary|all --output NEW_REPORT.json [--performance (all only)]');
const output=resolve(args[3]);
await lstat(output).then(()=>{throw new Error('Refusing to overwrite qualification report');},error=>{if(error.code!=='ENOENT')throw error;});
const directory=await mkdtemp(join(tmpdir(),'cl-transaction-qualification-'));
const report:any={version:1,stage:args[1],startedAt:new Date().toISOString(),isolation:'Disposable real Git repositories and explicit fixture configs only; no live configuration, data, hardware or AI calls.',defaultPublicationMode:'enabled',tests:null,performance:null,status:'failed'};
try {
  const tests=args[1]==='canary'?canary:[...canary,...expanded],json=join(directory,'tests.json');
  const code=await new Promise<number|null>((res,rej)=>{
    const child=spawn(process.execPath,[resolve(root,'server/node_modules/vitest/vitest.mjs'),'run',...tests,'--pool=forks','--poolOptions.forks.singleFork','--reporter=default','--reporter=json','--outputFile='+json],{cwd:resolve(root,'server'),stdio:'inherit',env:{...process.env,CONFIG_PATH:undefined,AI_THREADS_ROOT:join(directory,'threads'),CL_TRANSACTION_PROCESS:undefined,CL_RECORD_DECISION_PROCESS:undefined}});
    child.on('error',rej);child.on('close',res);
  });
  const result=JSON.parse(await readFile(json,'utf8'));
  const assertions=result.testResults.flatMap((suite:any)=>suite.assertionResults);
  report.tests={passed:assertions.filter((a:any)=>a.status==='passed').length,failed:assertions.filter((a:any)=>a.status==='failed').length,pending:assertions.filter((a:any)=>!['passed','failed'].includes(a.status)).length,suites:result.testResults.map((r:any)=>({file:r.name.replace(root+'/',''),status:r.status,passed:r.assertionResults.filter((a:any)=>a.status==='passed').length,failed:r.assertionResults.filter((a:any)=>a.status==='failed').length,durationMs:r.endTime-r.startTime,failures:r.assertionResults.flatMap((a:any)=>a.failureMessages)}))};
  if(code!==0||!result.success)throw new Error('Qualification tests failed; performance campaign was not started.');
  if(tests.some(test=>!result.testResults.some((r:any)=>r.name.endsWith('/'+test))))throw new Error('The test runner omitted a declared qualification suite.');
  if(args[4]==='--performance') {
    const baseline=JSON.parse(await readFile(resolve(root,'specifications/evidence/transactions-phase1-20261129/baseline-1.json'),'utf8'));
    const baselineMs=baseline.metrics.accept['end-to-end'].totalMs,runs=[];
    for(let i=0;i<3;i++) {
      const measured=await benchmarkGcAcceptance(phase=>process.stdout.write(JSON.stringify({run:i+1,phase})+'\n'));
      const ms=measured.metrics.accept?.['end-to-end']?.totalMs;
      if(!ms)throw new Error('Missing acceptance timing');
      const matched=measured.fixture.fingerprint===baseline.fixture.fingerprint;
      const passed=matched&&measured.acceptCommits===1&&measured.pushes<=1&&ms<=27000&&baselineMs/ms>=5;
      runs.push({temperature:i===0?'first invocation in this process':'warm process, fresh disposable fixture',speedup:baselineMs/ms,passed,...measured});
      report.performance={baselineMs,targetMs:Math.min(27000,baselineMs/5),cacheControl:'No OS cache flush. Warm runs reuse the process/schema corpus, with new repositories and source fixtures.',runs};
      if(!passed)throw new Error('GC performance/publication gate failed; investigate preserved validation, hashing and index metrics.');
    }
  }
  report.status='passed';
}catch(error){report.error=(error as Error).message;process.exitCode=1;}
finally{report.finishedAt=new Date().toISOString();await writeFile(output,JSON.stringify(report,null,2)+'\n',{flag:'wx'});await rm(directory,{recursive:true,force:true});}
console.log(JSON.stringify({output,status:report.status,passed:report.tests?.passed,failed:report.tests?.failed}));
