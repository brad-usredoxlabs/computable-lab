import {readFileSync,readdirSync} from 'node:fs';
import ts from 'typescript';
import {describe,it,expect,vi} from 'vitest';
import Fastify from 'fastify';
import {recordHarness,BASE} from '../contracts/recordHarness.js';
import {httpDecision} from './httpDecisions.js';
import type {EmbeddedGitRepoAdapter} from '../repo/EmbeddedGitRepoAdapter.js';

describe('HTTP publication barrier',()=>{
 it('buffers send until commit and replays a lost response under the same request identity',async()=>{
  const h=await recordHarness(),app=Fastify();
  h.ctx.localIdentityService={resolveRequestUser:async()=>({userId:'USR-CONTRACT',isSystem:false})} as any;
  const repo=h.ctx.repoAdapter as EmbeddedGitRepoAdapter,publish=repo.publish.bind(repo);
  let release!:()=>void,entered=false,calls=0;
  const wait=new Promise<void>(r=>{release=r;});
  const spy=vi.spyOn(repo,'publish').mockImplementationOnce(async(plan,checks)=>{entered=true;await wait;return publish(plan,checks);});
  app.post('/save',httpDecision(h.ctx,'test.save',async(_request,reply)=>{
   calls++;const result=await h.ctx.store.create({envelope:{recordId:'STU-HTTP-BARRIER',schemaId:BASE+'study.schema.yaml',payload:{kind:'study',recordId:'STU-HTTP-BARRIER',title:'Barrier',shortSlug:'barrier'}}});
   if(!result.success)throw new Error(result.error);
   return reply.code(201).send({recordId:'STU-HTTP-BARRIER'});
  }));
  try{
   let responded=false;const pending=app.inject({method:'POST',url:'/save',headers:{'idempotency-key':'one-save'},payload:{title:'Barrier'}}).then(r=>{responded=true;return r;});
   await vi.waitFor(()=>expect(entered).toBe(true));expect(responded).toBe(false);expect(await h.ctx.store.get('STU-HTTP-BARRIER')).toBeNull();
   release();const response=await pending;expect(response.statusCode).toBe(201);expect(response.json()).toMatchObject({recordId:'STU-HTTP-BARRIER',transaction:{status:'committed'}});
   spy.mockRestore();const replay=await app.inject({method:'POST',url:'/save',headers:{'idempotency-key':'one-save'},payload:{title:'Barrier'}});
   expect(replay.statusCode).toBe(200);expect(replay.json().recordId).toBe('STU-HTTP-BARRIER');expect(calls).toBe(1);
   const conflict=await app.inject({method:'POST',url:'/save',headers:{'idempotency-key':'one-save'},payload:{title:'Different'}});
   expect(conflict.statusCode).toBe(409);expect(calls).toBe(1);
  }finally{release();vi.restoreAllMocks();await app.close();await h.close();}
 });
 it('rolls back a buffered refusal even after a handler stages a primary record',async()=>{
  const h=await recordHarness(),app=Fastify();h.ctx.localIdentityService={resolveRequestUser:async()=>({userId:'USR-CONTRACT',isSystem:false})} as any;
  app.post('/refuse',httpDecision(h.ctx,'test.refuse',async(_request,reply)=>{
   await h.ctx.store.create({envelope:{recordId:'STU-REFUSED',schemaId:BASE+'study.schema.yaml',payload:{kind:'study',recordId:'STU-REFUSED',title:'Refused',shortSlug:'refused'}}});
   return reply.code(422).send({error:'REFUSED',message:'Review needed'});
  }));
  try{const response=await app.inject({method:'POST',url:'/refuse',payload:{}});expect(response.statusCode).toBe(422);expect(response.json().error).toBe('REFUSED');expect(await h.ctx.store.get('STU-REFUSED')).toBeNull();}
  finally{await app.close();await h.close();}
 });
 it('declares real handler methods and keeps external/streaming methods out of the short-save catalogue',()=>{
  const directory=new URL('../api/handlers/',import.meta.url),files=readdirSync(directory);
  const catalogues=['http-boundaries.json','http-preparations.json','http-actors.json'].map(name=>JSON.parse(readFileSync(new URL('../../../config/transactions/'+name,import.meta.url),'utf8')) as Record<string,string[]>);
  for(const catalogue of catalogues)for(const [group,names]of Object.entries(catalogue)){
   const file=files.find(file=>file.toLowerCase()===group.toLowerCase()+'.ts');expect(file,group).toBeTruthy();
   const source=ts.createSourceFile(file!,readFileSync(new URL(file!,directory),'utf8'),ts.ScriptTarget.Latest,true),methods=new Set<string>();
   const visit=(node:ts.Node)=>{if(ts.isMethodDeclaration(node)||ts.isPropertyAssignment(node))methods.add(node.name.getText(source));ts.forEachChild(node,visit);};visit(source);
   for(const name of names)expect(methods.has(name),group+'.'+name).toBe(true);
  }
  const short=Object.values(catalogues[0]!).flat();for(const name of ['executeRun','executeRobotPlan','runJob','createSessionStream','activeReadMeasurement'])expect(short).not.toContain(name);
 });

});
