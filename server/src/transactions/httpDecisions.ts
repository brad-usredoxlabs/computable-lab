import { readFileSync } from 'node:fs';
import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import type { AppContext } from '../server.js';
import { contentHash, object } from '../revisions/RecordRevisionService.js';
import { recordDecision, prepareRecordDecision, RecordDecisionError, transactionHttpStatus } from './recordOperation.js';
import type { PublishedTransactionReceipt } from './contract.js';

const catalogue = JSON.parse(readFileSync(new URL('../../../config/transactions/http-boundaries.json',import.meta.url),'utf8')) as Record<string,string[]>;
class Refused extends Error { constructor(readonly value:unknown){super('The HTTP decision was refused.');} }
function reviewedInput(value:unknown):unknown {
  if (Array.isArray(value)) return value.map(reviewedInput);
  if (!value || typeof value !== 'object') return value;
  return Object.fromEntries(Object.entries(value).filter(([key])=>!['password','token','secret','authorization'].includes(key.toLowerCase())).map(([key,item])=>[key,reviewedInput(item)]));
}

/** Buffer send() until publication. No streaming/inference/device handler belongs here. */
export function httpDecision(ctx:AppContext, name:string, handler:(request:any,reply:any)=>any,prepared=false) {
  return async function(this:unknown,request:FastifyRequest,reply:FastifyReply):Promise<unknown> {
    if (!ctx.store.transactionRequest) return handler.call(this,request,reply);
    const user = await ctx.localIdentityService.resolveRequestUser(request);
    if(!user.userId)return reply.code(401).send({error:'UNAUTHENTICATED',message:'Select or sign in as a user.'});
    let sent=false,body:unknown,receipt:PublishedTransactionReceipt|undefined;
    let buffered:FastifyReply;
    buffered = new Proxy(reply,{get(target,key){
      if(key==='then')return undefined; // FastifyReply is thenable; buffered replies must not await their own publication.
      if(key==='send')return(value:unknown)=>{sent=true;body=value;return buffered;};
      const value=Reflect.get(target,key);
      return typeof value==='function'?(...args:unknown[])=>{const result=value.apply(target,args);return result===target?buffered:result;}:value;
    }});
    try {
      const key=request.headers['idempotency-key'];
      const value=await (prepared?prepareRecordDecision:recordDecision)(ctx.store,{
        ...(typeof key==='string'?{operationId:'http/'+name+'/'+contentHash(key)}:{}),
        actorId:user.userId??'service:http',input:reviewedInput({params:request.params,body:request.body,query:request.query}),message:'HTTP '+name,
        onCommitted:value=>{receipt=value;},
      },async()=>{
        const value=await handler.call(this,request,buffered),result=sent?body:value;
        if(reply.statusCode>=400||object(result).success===false||object(result).error)throw new Refused(result);
        return result;
      });
      return receipt?{...object(value),transaction:{status:'committed',receipt}}:value;
    } catch(error) {
      if(error instanceof Refused)return error.value;
      if(error instanceof RecordDecisionError){reply.code(error.status);return {success:error.transaction.status==='committed',error:error.transaction.status==='not-committed'?'RECORD_SAVE_FAILED':'RECORD_DECISION_PENDING',message:error.message,transaction:error.transaction};}
      const outcome=(error as {transaction?:any}).transaction;
      if(outcome?.status==='not-committed'){reply.code(transactionHttpStatus(outcome));return {success:false,error:'RECORD_SAVE_FAILED',message:(error as Error).message,transaction:outcome};}
      throw error;
    }
  };
}

const preparations = JSON.parse(readFileSync(new URL('../../../config/transactions/http-preparations.json',import.meta.url),'utf8')) as Record<string,string[]>;
const actors=JSON.parse(readFileSync(new URL('../../../config/transactions/http-actors.json',import.meta.url),'utf8')) as Record<string,string[]>;
export function installHttpDecisions(ctx:AppContext, groups:object):void {
  for(const [group,names] of Object.entries({...catalogue,...preparations})){
    const handlers=(groups as Record<string,unknown>)[group] as Record<string,unknown>|undefined;
    if(!handlers)continue;
    for(const name of names){
      const handler=handlers[name];
      if(typeof handler!=='function')throw new Error('Unknown transaction boundary: '+group+'.'+name);
      handlers[name]=httpDecision(ctx,group+'.'+name,handler as never,Boolean(preparations[group]));
    }
  }
  for(const [group,names] of Object.entries(actors)){
    const handlers=(groups as Record<string,any>)[group];if(!handlers)continue;
    for(const name of names){
      if(typeof handlers[name]!=='function')throw new Error('Unknown actor boundary: '+group+'.'+name);
      handlers[name]=actorHandler(ctx,handlers[name]);
    }
  }
}

/** These two route modules contain only saved manual decisions, never dispatch. */
export function transactionRoutes(instance:FastifyInstance,ctx:AppContext,name:string):FastifyInstance {
  return new Proxy(instance,{get(target,key){
    const value=Reflect.get(target,key);
    if(!['post','put','patch','delete'].includes(String(key)))return typeof value==='function'?value.bind(target):value;
    return(...args:unknown[])=>{
      const last=args.length-1;
      if(typeof args[last]!=='function')throw new Error('Transaction route requires an explicit handler.');
      args[last]=httpDecision(ctx,name+':'+String(args[0]),args[last] as never);
      return value.apply(target,args);
    };
  }});
}

/** Carry an authenticated actor across preparation/execution without opening a transaction. */
export function actorHandler(ctx:AppContext,handler:(request:any,reply:any)=>any){
  return async function(this:unknown,request:FastifyRequest,reply:FastifyReply){
    const user=await ctx.localIdentityService.resolveRequestUser(request);
    if(!user.userId)return reply.code(401).send({error:'UNAUTHENTICATED',message:'Select or sign in as a user.'});
    return ctx.store.withActor?ctx.store.withActor(user.userId!,()=>handler.call(this,request,reply)):handler.call(this,request,reply);
  };
}
