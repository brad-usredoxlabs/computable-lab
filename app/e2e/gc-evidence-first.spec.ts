import {test,expect} from '@playwright/test';
import {execFile} from 'node:child_process';
import {promisify} from 'node:util';
import {readFile,writeFile} from 'node:fs/promises';
import {resolve} from 'node:path';
/** Runs isolated production owners, real decoding/Python and a real browser.
 * No live scientific repository, synthetic UI board or engine stub participates. */
test('biologist-first GC campaign',async({},info)=>{
 test.setTimeout(1800000);
 const loader=process.env.CLAB_TYPESCRIPT_LOADER??'tsx',repo=resolve(import.meta.dirname,'../..'),run=promisify(execFile);
 const entries=[
  ['regulated','qualify-visual.ts',['--samples','10','--policy','regulated']],
  ['ordinary','qualify-visual.ts',['--samples','2','--policy','ordinary']],
  ['strict','qualify-visual.ts',['--samples','2','--policy','strict']],
  ['standard','qualify-standard.ts',[]],
 ] as const;
 const results=await Promise.allSettled(entries.map(async([name,script,args])=>{
  const output=info.outputPath(name);
  await run(process.execPath,['--import',loader,resolve(repo,'scripts/gc',script),'--output',output,...args],{cwd:repo,timeout:1200000,maxBuffer:10*1024*1024});
  const report=JSON.parse(await readFile(resolve(output,'report.json'),'utf8'));expect(report.status).toBe('passed');return report;
 }));
 for(const result of results)if(result.status==='rejected')throw result.reason;
 const reports=results.map(result=>(result as PromiseFulfilledResult<any>).value);
 const plan=process.env.GC_EVIDENCE_PLAN?JSON.parse(await readFile(process.env.GC_EVIDENCE_PLAN,'utf8')):null;
 for(const report of reports)expect(report.contractHash).toBe(plan?.contractHash??reports[0].contractHash);
 const proof={status:'passed',journey:'gc-evidence-first',contractHash:plan?.contractHash??reports[0].contractHash,browserVersion:reports[0].browserVersion,checks:reports.flatMap(r=>r.checks),caseIds:[...new Set(reports.flatMap(r=>r.caseIds))],reports};
 await writeFile(info.outputPath('gc-evidence-proof.json'),JSON.stringify(proof,null,2));
});
