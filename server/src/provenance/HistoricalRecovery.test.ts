import {it,expect} from 'vitest';
import {join} from 'node:path';
import {readFile,stat,rm} from 'node:fs/promises';
import {vi} from 'vitest';
import Fastify from 'fastify';
import {LocalIdentityService} from '../security/LocalIdentityService.js';
import {registerSourceRetrievalRoutes} from '../api/routes/source-retrieval.js';
import {ActionProvenanceService} from './ActionProvenanceService.js';
import {McpServer} from '@modelcontextprotocol/sdk/server/mcp.js';
import {ToolRegistry} from '../ai/ToolRegistry.js';
import {registerRecordTools} from '../mcp/tools/recordTools.js';
import {executeSourceTool} from '../retrieval/SourceTools.js';
import {contentHash} from '../revisions/RecordRevisionService.js';
import {currentAction} from './ActionContext.js';
import {recordHarness,create} from '../contracts/recordHarness.js';
import {retrievalFixture} from '../test-support/retrievalFixture.js';
import {withReadActor} from '../security/SourceReadService.js';
import {ChatTaskService} from '../agent-runtime/ChatTaskService.js';
import {HistoricalRecovery} from './HistoricalRecovery.js';

it('inventories and resumably retains only explicit historical links without rewriting tasks or scientific records',async()=>{
 const f=await recordHarness(),r=await retrievalFixture(f.ctx,f.root),root=join(f.root,'threads');
 try{
  const run=await create(f.ctx,'run',{kind:'run',recordId:'RUN-HISTORY',title:'Historical recovery fixture',status:'planned'});
  await f.ctx.authorizationService.ensureOwnerPolicy(run,'USR-CONTRACT');
  const chat=new ChatTaskService(f.ctx,root);
  await chat.run('USR-CONTRACT','Exclude the solvent front.','run-workspace',{runId:run.recordId,journeyThread:{endpoint:'event-editor',scope:run.recordId,threadId:'original-thread',messageId:'original-message',originRoute:'/runs/RUN-HISTORY'}},async()=>({success:true,notes:['Synthetic historical response']}),()=>{});
  await r.refresh();const before=await f.ctx.repoAdapter.captureSnapshot!();
  const service=new HistoricalRecovery(f.ctx,root);
  await withReadActor({userId:'USR-CONTRACT'},async()=>{
   const page=await service.inventory({limit:1});
   expect(page.items[0]?.kind).toBe('task');
   expect(page.items[0]?.requests[0]).toMatchObject({messageId:'original-message',text:'Exclude the solvent front.',status:'responded'});
   expect(page.items[0]?.requests[0]?.occurredAt).toBeUndefined();
   const taskFile=join(root,page.items[0]!.source.path!);const original=await readFile(taskFile,'utf8');
   const imported=await service.migrate({limit:1});
   expect(imported.imported).toBe(1);
   const replay=await new HistoricalRecovery(f.ctx,root).migrate({limit:1,restart:true});
   expect(replay.imported).toBe(0);
   expect(await readFile(taskFile,'utf8')).toBe(original);
   expect(await f.ctx.repoAdapter.captureSnapshot!()).toEqual(before);
   const history=await service.history({kind:'task',conversationId:page.items[0]!.identity,taskId:page.items[0]!.requests[0]!.taskId!});
   expect(history.entries[0]?.capturedAt).toBeTruthy();
   expect(history.entries[0]?.requests[0]?.occurredAt).toBeUndefined();
   expect(history.entries[0]?.links.every(l=>l.proof.fieldPath)).toBe(true);
   expect(history.entries[0]?.confirmation).toBe('not-inferred');
   expect((await stat(service.projectionPath('USR-CONTRACT',history.entries[0]!.id))).mode&0o777).toBe(0o600);
   const target={kind:'task' as const,conversationId:page.items[0]!.identity,taskId:page.items[0]!.requests[0]!.taskId!};
   await rm(service.capture.journal.path('USR-CONTRACT','history-bindings',contentHash(target)));
   expect((await service.history(target)).entries).toEqual([]);
   expect((await service.migrate({limit:1,restart:true})).imported).toBe(0);
   expect((await service.history(target)).entries[0]?.id).toBe(history.entries[0]?.id);
   const citation=history.citations![0]!;
   expect(citation.locator.kind).toBe('historical-capture');
   f.ctx.actionProvenance=service.capture;
   let inquiry='';
   await service.capture.withRequest('USR-CONTRACT',{key:'historical-inquiry',origin:{kind:'chat',endpoint:'event-editor',threadId:'history',messageId:'inquiry'},text:'What was the original exclusion request?'},async()=>{
    inquiry=currentAction()!.actionId;
    const result=await executeSourceTool(f.ctx,'lab.action_history',{target:{kind:'record',id:run.recordId}}) as {observations:{citations:unknown[]}};
    expect(result.observations.citations.length).toBeGreaterThan(0);
   });
   const journal=await service.capture.journal.read<any>('USR-CONTRACT','actions',inquiry,'action');
   expect(journal.retrievals.some((ref:any)=>ref.locator.kind==='historical-capture'&&ref.usage==='retrieved-context')).toBe(true);
   f.ctx.appConfig={...f.ctx.appConfig,provenanceRetrieval:{historicalReaderEnabled:false}} as any;
   const ordinary=await r.service.actionHistory({target:{kind:'record',id:run.recordId}});expect(ordinary.observations).toBeUndefined();
   f.ctx.appConfig={...f.ctx.appConfig,provenanceRetrieval:{historicalReaderEnabled:true}} as any;
   // Clear the original task, construct a new reader and open the retained observation.
   await rm(taskFile);
   new HistoricalRecovery(f.ctx,root);
   const opened=await r.service.readSource({locator:citation.locator,offset:8,length:11});
   expect(opened.excerpt).toBe('the solvent');
   expect((await r.service.readSource({locator:opened.locator})).excerpt).toBe(opened.excerpt);
   await expect(r.service.readSource({locator:{...citation.locator,textHash:'0'.repeat(64)}})).rejects.toThrow();
   f.ctx.appConfig={...f.ctx.appConfig,provenanceRetrieval:{readerEnabled:false}} as any;
   await expect(r.service.readSource({locator:citation.locator})).rejects.toThrow();
   await expect(service.inventory()).rejects.toThrow();
   // Rollback preserves the private capture; re-enabling reopens the same source.
   f.ctx.appConfig={...f.ctx.appConfig,provenanceRetrieval:{readerEnabled:true}} as any;
   expect((await r.service.readSource({locator:citation.locator})).excerpt).toBe(citation.excerpt);
   await expect(withReadActor({userId:'USR-OTHER'},()=>r.service.readSource({locator:citation.locator}))).rejects.toThrow();
   expect(await f.ctx.repoAdapter.captureSnapshot!()).toEqual(before);
  });
  expect(await withReadActor({userId:'USR-OTHER'},()=>service.history({kind:'record',id:run.recordId}))).toMatchObject({entries:[],coverage:'missing'});
 }finally{await r.close();await f.close();}
},90000);

it('recovers native transaction receipts through the owning journal and exposes maintenance only through the explicit actor HTTP route',async()=>{
 const f=await recordHarness(),r=await retrievalFixture(f.ctx,f.root),root=join(f.root,'threads'),app=Fastify(),mcp=new McpServer({name:'historical-receipt-fixture',version:'1'}),registry=new ToolRegistry();
 try{
  f.ctx.localIdentityService=new LocalIdentityService(f.ctx.store);
  f.ctx.actionProvenance=new ActionProvenanceService(f.ctx,root);
  const service=new HistoricalRecovery(f.ctx,root);
  registerRecordTools(mcp,f.ctx,registry);registerSourceRetrievalRoutes(app,f.ctx);
  const saved=await registry.get('record_create')!.handler({schemaId:'https://computable-lab.com/schema/computable-lab/study.schema.yaml',payload:{kind:'study',recordId:'STU-HISTORICAL',title:'Historical receipt fixture',shortSlug:'historical-fixture'}},{userId:'USR-CONTRACT'});
  expect(saved.isError).not.toBe(true);await r.refresh();
  const before=await f.ctx.repoAdapter.captureSnapshot!(),originalRead=f.ctx.repoAdapter.getFile.bind(f.ctx.repoAdapter),sourceReads=vi.spyOn(f.ctx.repoAdapter,'getFile');
  const call=(url:string,payload:unknown,user='USR-CONTRACT')=>app.inject({method:'POST',url,payload,headers:{'x-user-id':user}});
  const inventory=await call('/sources/historical-inventory',{limit:20});expect(inventory.statusCode,inventory.body).toBe(200);
  const receipt=inventory.json().items.find((item:any)=>item.kind==='transaction-receipt'&&item.links.some((link:any)=>link.relation==='transaction-receipt'));
  expect(receipt,inventory.body).toBeTruthy();
  expect(receipt.links.some((link:any)=>link.relation==='transaction-receipt'&&link.target.occurredAt)).toBe(true);
  const output=receipt.links.find((link:any)=>link.target.id==='STU-HISTORICAL');expect(output).toBeTruthy();
  expect(output.proof.fieldPath).toMatch(/^\$\.writes\.\d+\.path$/);
  expect(output.proof.receiptSource).toMatchObject({kind:'transaction-receipt',repositoryId:before.repositoryId,commit:before.commit,contentHash:output.proof.sourceHash});
  expect(receipt.requests).toEqual([]);expect(receipt.coverage).toBe('partial');
  const migration=await call('/sources/recover-history',{limit:20});expect(migration.statusCode,migration.body).toBe(200);expect(migration.json().imported).toBeGreaterThan(0);
  const history=await withReadActor({userId:'USR-CONTRACT'},()=>service.history({kind:'record',id:'STU-HISTORICAL'}));
  expect(history.entries.some(entry=>entry.status==='verified-receipt-links')).toBe(true);
  expect(history.entries.every(entry=>entry.meaning==='historical-observation'&&entry.confirmation==='not-inferred')).toBe(true);
  const restart=await call('/sources/recover-history',{limit:20,restart:true});expect(restart.json().imported).toBe(0);
  expect((await call('/sources/recover-history',{actor:'USR-OTHER'})).statusCode).toBe(400);
  expect((await call('/sources/historical-inventory',{},'')).statusCode).toBe(401);
  const hidden=await withReadActor({userId:'USR-OTHER'},()=>service.inventory({limit:20}));
  expect(JSON.stringify(hidden)).not.toContain(receipt.identity);
  await expect(withReadActor({userId:'USR-CONTRACT'},()=>executeSourceTool(f.ctx,'lab.recover_history',{}))).rejects.toThrow(/unavailable/);
  expect(sourceReads.mock.calls.every(([path])=>!path.includes('analysis-output-artifact'))).toBe(true);
  expect(await f.ctx.repoAdapter.captureSnapshot!()).toEqual(before);
  // Corrupt native identity tuples cannot be upgraded into historical receipt evidence.
  sourceReads.mockImplementation(async(path,snapshot)=>{
   const file=await originalRead(path,snapshot);if(!file||path!==output.proof.receiptSource.path)return file;
   return {...file,content:JSON.stringify({...JSON.parse(file.content),transactionId:'TXN-'+('0'.repeat(64))})};
  });
  const corrupted=await withReadActor({userId:'USR-CONTRACT'},()=>service.inventory({limit:20}));
  expect(corrupted.items.filter(item=>item.kind==='transaction-receipt').flatMap(item=>item.links).some(link=>link.target.id===output.proof.receiptSource.identity)).toBe(false);
 }finally{vi.restoreAllMocks();await app.close();await mcp.close();await r.close();await f.close();}
},90000);
