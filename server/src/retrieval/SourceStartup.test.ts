import {it,expect,vi} from 'vitest';
import {mkdtemp,mkdir,writeFile,symlink,rm} from 'node:fs/promises';
import {join} from 'node:path';
import {tmpdir} from 'node:os';
import {fileURLToPath} from 'node:url';
import {writeFile as evidenceFile} from 'node:fs/promises';
import {LOCAL_ADMIN_USER_ID} from '../security/LocalIdentityService.js';

it('boots actual initializeApp-only and HTTP readers over isolated data before lane rollout',async()=>{
 const root=await mkdtemp(join(tmpdir(),'cl-source-startup-'));
 let app:any,ctx:any;
 try{
  await mkdir(join(root,'records'));await symlink(fileURLToPath(new URL('../../../schema',import.meta.url)),join(root,'schema'));
  await writeFile(join(root,'config.yaml'),JSON.stringify({server:{dataDir:join(root,'data'),workspaceDir:join(root,'workspaces')},repositories:[{id:'main',mode:'embedded-git',default:true,git:{url:'',branch:'main',auth:{type:'none'}}}],provenanceRetrieval:{stage:'workflow-read-only',featureVersion:'sources-v1'},graphQueries:{stage:'gc-read-only',featureVersion:'graph-queries-v2'}}));
  vi.stubEnv('CONFIG_PATH',join(root,'config.yaml'));vi.stubEnv('AI_THREADS_ROOT',join(root,'threads'));vi.stubEnv('JSONLD_INDEX_PATH',join(root,'jsonld.sqlite'));vi.stubEnv('GRAPH_INDEX_PATH',join(root,'graph.sqlite'));
  const {initializeApp,createServer}=await import('../server.js');ctx=await initializeApp(root);
  expect(ctx.actionProvenance).toBeDefined();expect(ctx.sourceRetrieval.historical).toBeDefined();
  expect(ctx.dataDir.startsWith(root)).toBe(true);
  app=await createServer(ctx,{logLevel:'silent',host:'127.0.0.1',port:0});await app.ready();
  // The actual installed actor resolver and routes must load; no model or scientific Save is submitted.
  const health=await app.inject('/api/health');expect(health.statusCode,health.body).toBe(200);
  const actor=LOCAL_ADMIN_USER_ID;expect(await ctx.store.get(actor)).toBeTruthy();const before=await ctx.repoAdapter.captureSnapshot();
  const status=await app.inject({url:'/api/sources/status',headers:{'x-user-id':actor}});expect(status.statusCode,status.body).toBe(200);expect(status.json()).toMatchObject({stage:'workflow-read-only',readerEnabled:true,captureAffected:false});
  const inventory=await app.inject({method:'POST',url:'/api/sources/historical-inventory',headers:{'x-user-id':actor},payload:{limit:1}});expect(inventory.statusCode,inventory.body).toBe(200);
  const capabilities=await app.inject({url:'/api/search/graph/capabilities',headers:{'x-user-id':actor}});expect(capabilities.statusCode,capabilities.body).toBe(200);expect(capabilities.json()).toMatchObject({queryVersions:[1,2],readOnly:true,admission:{stage:'gc-read-only',allowed:true,captureAffected:false}});
  const plan=await app.inject({method:'POST',url:'/api/search/graph/plan',headers:{'x-user-id':actor},payload:{queryVersion:2,text:'Find protocols',execute:false}});expect(plan.statusCode,plan.body).toBe(200);expect(plan.json()).toMatchObject({status:'ready',deterministic:true});
  const query=await app.inject({method:'POST',url:'/api/search/graph',headers:{'x-user-id':actor},payload:{queryVersion:2,op:'match',match:{nodes:[{as:'protocol',kind:'protocol',selector:{mode:'identity',id:{kind:'literal',value:'PRT-ABSENT-STARTUP-FIXTURE'}}}],edges:[]},return:[{as:'protocol',expression:{kind:'reference',node:'protocol',equality:'version'}}]}});expect(query.statusCode,query.body).toBe(200);expect(query.json()).toMatchObject({queryVersion:2,resultType:'bindings',rows:[]});
  ctx.appConfig.graphQueries.stage='workflow-read-only';
  const workflow=await app.inject({url:'/api/search/graph/capabilities',headers:{'x-user-id':actor}});expect(workflow.json()).toMatchObject({admission:{stage:'workflow-read-only',allowed:true}});
  ctx.appConfig.graphQueries.stage='disabled';
  const rollback=await app.inject({method:'POST',url:'/api/search/graph',headers:{'x-user-id':actor},payload:{queryVersion:2,op:'match',match:{nodes:[{as:'p',kind:'protocol'}],edges:[]},return:[{as:'p',expression:{kind:'reference',node:'p',equality:'version'}}]}});expect(rollback.statusCode).toBe(503);expect(rollback.json()).toMatchObject({error:{code:'version-not-admitted'}});
  const legacy=await app.inject({method:'POST',url:'/api/search/graph',headers:{'x-user-id':actor},payload:{op:'find',type:'protocol'}});expect(legacy.statusCode,legacy.body).toBe(200);expect(legacy.json()).toHaveProperty('objects');
  const sources=await app.inject({url:'/api/sources/status',headers:{'x-user-id':actor}});expect(sources.json()).toMatchObject({readerEnabled:true,captureAffected:false});
  expect(await ctx.repoAdapter.captureSnapshot()).toEqual(before);
  if(process.env['PROVENANCE_QUALIFICATION_OUTPUT'])await evidenceFile(join(process.env['PROVENANCE_QUALIFICATION_OUTPUT'],'startup.json'),JSON.stringify({fixture:'isolated-embedded-git',initializeAppReader:true,httpHealth:health.statusCode,readerStatus:status.json(),queryAdmission:capabilities.json().admission,workflowAdmission:workflow.json().admission,offlinePlan:plan.json().status,rollbackV2:rollback.statusCode,legacyAfterRollback:legacy.statusCode,sourcesAfterRollback:sources.json(),inventoryStatus:inventory.statusCode,readOnlyCommitUnchanged:true},null,2)+'\n',{flag:'wx',mode:0o600});
 }finally{await app?.close();if(!app){await ctx?.sourceRetrieval?.close();await ctx?.graphQueryService?.close();ctx?.jsonLdIndex?.close();ctx?.indexManager?.close();}vi.unstubAllEnvs();await rm(root,{recursive:true,force:true});}
},180000);
