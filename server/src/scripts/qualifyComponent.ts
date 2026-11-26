import {fileURLToPath} from 'node:url';
import {resolve} from 'node:path';
import {spawnSync} from 'node:child_process';
import {loadAllSchemas} from '../schema/SchemaLoader.js';
import {createSchemaRegistry} from '../schema/SchemaRegistry.js';
import {createValidator} from '../validation/AjvValidator.js';
import {loadInteractionAdapters,interactionInstallation} from '../agent-runtime/InteractionAdapters.js';
import {componentQualificationPlan} from '../agent-runtime/ComponentQualification.js';

// Installation-only context: no record store, actor credentials, scientific
// writer, engine or live application connection is constructed here.
async function main(){
 const args=process.argv.slice(2);if(!(args.length===1&&args[0]==='--list')&&!(args.length===2&&args[0]==='--id'&&/^[a-z][a-z0-9-]*$/.test(args[1]!)))throw new Error('Usage: npm run qualify:component -- --id <component> | --list');
 const root=fileURLToPath(new URL('../../../',import.meta.url)),schemaDir=resolve(root,'schema'),validator=createValidator(),registry=createSchemaRegistry(),schemas=await loadAllSchemas({basePath:schemaDir,recursive:true});
 if(schemas.errors.length)throw new Error('The schema corpus could not be loaded.');registry.addSchemas(schemas.entries);
 for(const id of registry.getTopologicalOrder())validator.addSchema(registry.getById(id)!.schema,id);
 const ctx={validator,schemaDir};
 if(args[0]==='--list'){
  const installed=await interactionInstallation(ctx,await loadInteractionAdapters(ctx));
  process.stdout.write(JSON.stringify({components:installed.components.map(({id,profile,reasons})=>({id,profile,installed:reasons.length===0,qualification:'not-evaluated'}))},null,2)+'\n');return;
 }
 const plan=await componentQualificationPlan(ctx,args[1]!),results=[];
 for(const workspace of ['server','app'] as const){
  const started=Date.now(),run=spawnSync(process.execPath,[resolve(root,workspace,'node_modules/vitest/vitest.mjs'),'run',...plan.tests[workspace],'--poolOptions.threads.maxThreads=2','--poolOptions.threads.minThreads=1'],{cwd:resolve(root,workspace),stdio:'inherit'});
  results.push({workspace,passed:run.status===0&&!run.error,elapsedMs:Date.now()-started});if(run.error||run.status!==0)break;
 }
 const unchanged=(await componentQualificationPlan(ctx,args[1]!)).contractHash===plan.contractHash,passed=unchanged&&results.length===2&&results.every(result=>result.passed);
 process.stdout.write(JSON.stringify({...plan,unchanged,dimensions:{...plan.dimensions,component:passed?'passed':'failed'},checkedAt:new Date().toISOString(),status:passed?'automated-suites-passed':'failed',results},null,2)+'\n');if(!passed)process.exitCode=1;
}
main().catch(error=>{process.stderr.write((error as Error).message+'\n');process.exitCode=1});
