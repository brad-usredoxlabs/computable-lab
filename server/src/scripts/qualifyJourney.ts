import {readFile} from 'node:fs/promises';
import {fileURLToPath} from 'node:url';
import {resolve,dirname} from 'node:path';
import {spawnSync} from 'node:child_process';
import {loadAllSchemas} from '../schema/SchemaLoader.js';
import {createSchemaRegistry} from '../schema/SchemaRegistry.js';
import {createValidator} from '../validation/AjvValidator.js';
import {journeyQualificationPlan,checkJourneyEvidence,verifyJourneyEvidenceFiles} from '../agent-runtime/JourneyQualification.js';
import {componentQualificationPlan} from '../agent-runtime/ComponentQualification.js';

async function main(){
 const args=process.argv.slice(2),id=args[1];
 if(args[0]!=='--id'||!id||!/^[a-z][a-z0-9-]*$/.test(id)||![2,4].includes(args.length)||(args.length===4&&!['--evidence','--plan'].includes(args[2]!)))throw new Error('Usage: qualify:journey -- --id <journey> [--evidence <receipt.json> | --plan <plan.json>]');
 const root=fileURLToPath(new URL('../../../',import.meta.url)),schemaDir=resolve(root,'schema'),validator=createValidator(),registry=createSchemaRegistry(),schemas=await loadAllSchemas({basePath:schemaDir,recursive:true});
 if(schemas.errors.length)throw new Error('Schema corpus failed to load.');registry.addSchemas(schemas.entries);
 for(const key of registry.getTopologicalOrder())validator.addSchema(registry.getById(key)!.schema,key);
 const ctx={validator,schemaDir},plan=await journeyQualificationPlan(ctx,id);
 if(args[2]==='--plan'){const {writeFile}=await import('node:fs/promises');await writeFile(resolve(args[3]!),JSON.stringify(plan,null,2)+'\n');return}
 const plans=await Promise.all(plan.components.map(c=>componentQualificationPlan(ctx,c))),results=[];
 for(const workspace of ['server','app'] as const){
  const tests=[...new Set([...plans.flatMap(p=>p.tests[workspace]),...plan.tests[workspace]])];
  const run=spawnSync(process.execPath,[resolve(root,workspace,'node_modules/vitest/vitest.mjs'),'run',...tests,'--poolOptions.threads.maxThreads=2','--poolOptions.threads.minThreads=1'],{cwd:resolve(root,workspace),stdio:'inherit'});
  results.push({workspace,status:run.status===0&&!run.error?'passed':'failed'});if(run.status!==0||run.error)break;
 }
 const evidence=args[2]==='--evidence'?JSON.parse(await readFile(resolve(args[3]!),'utf8')):null;
 if(evidence)await verifyJourneyEvidenceFiles(evidence,dirname(resolve(args[3]!)),{ctx,required:!!plan.campaign.experience});
 const browser=checkJourneyEvidence(plan,evidence),unchanged=(await journeyQualificationPlan(ctx,id)).contractHash===plan.contractHash,automated=unchanged&&results.length===2&&results.every(r=>r.status==='passed');
 if(!unchanged)browser.reasons.push('The contract or campaign files changed during qualification. Rerun on stable sources.');
 const dimensions={installation:'passed',component:automated?'passed':'failed',transition:automated?'passed':'failed',browser:browser.status,configuredModel:plan.campaign.modelPrompt?(browser.reasons.some(r=>r.includes('configured-model'))?'missing-or-failed':'passed'):'not-required',scientific:browser.scientific};
 const status=automated&&browser.status==='passed'?'journey-passed':'incomplete';
 process.stdout.write(JSON.stringify({...plan,checkedAt:new Date().toISOString(),status,dimensions,results,reasons:browser.reasons},null,2)+'\n');
 if(status!=='journey-passed')process.exitCode=1;
}
main().catch(error=>{process.stderr.write((error as Error).message+'\n');process.exitCode=1});
