import {readFileSync} from 'node:fs';
import {parse} from 'yaml';
import type {AppContext} from '../server.js';
/** Readers receive no canonical mutation capability, including revision capture. */
export function readOnlyJourneyContext(ctx:AppContext):AppContext {
 const {maxReadRecords}=parse(readFileSync(new URL('../../../config/journey/presentation-policy.yaml',import.meta.url),'utf8'));
 if(!Number.isSafeInteger(maxReadRecords)||maxReadRecords<1)throw new Error('Invalid journey read bound.');
 const observedRecords=new Set<string>();
 const reads=new Set(['get','exists','list','getByPath','getWithValidation','getVerifiedCommit','validate','lint']);
 let authority:ReturnType<AppContext['authorizationService']['buildAclSnapshot']>|undefined;
 const snapshot=()=>authority??=ctx.authorizationService.buildAclSnapshot();
 const authorizationService=ctx.authorizationService?new Proxy(ctx.authorizationService,{get(target,key){if(key==='buildAclSnapshot')return snapshot;if(key==='canAccess')return async(actor:any,action:any,record:any)=>target.canAccess(actor,action,record,await snapshot());if(key==='ensureOwnerPolicy')return ()=>{throw new Error('Journey facts cannot mint authority.')};const value=Reflect.get(target,key);return typeof value==='function'?value.bind(target):value}}):ctx.authorizationService;
 const storageService=ctx.storageService?new Proxy(ctx.storageService,{get(target,key){if(key==='allDeviceConfigs')return target.allDeviceConfigs.bind(target);if(key==='getProvider')return(id:string)=>new Proxy(target.getProvider(id),{get(provider,name){if(['read','list','stat','exists'].includes(String(name))){const value=Reflect.get(provider,name);return typeof value==='function'?value.bind(provider):value}throw new Error('Journey fact readers have read-only storage access.')}});throw new Error('Journey fact readers have read-only storage access.')}}):ctx.storageService;
 const repoAdapter=new Proxy(ctx.repoAdapter,{get(){throw new Error('Journey fact readers must use the authorized read store.')}});
 return {...ctx,authorizationService,storageService,repoAdapter,store:new Proxy(ctx.store,{get(target,key){if(key==='get')return async(id:string)=>{observedRecords.add(id);if(observedRecords.size>maxReadRecords)throw new Error('Journey evidence exceeds the configured read bound; no partial projection is returned.');return target.get(id)};if(key==='list')return async(filter:any={})=>{const rows=await target.list({...filter,limit:Math.min(filter.limit??maxReadRecords+1,maxReadRecords+1)});if(rows.length>maxReadRecords)throw new Error('Journey evidence exceeds the configured read bound; no partial projection is returned.');return rows};if(typeof key==='string'&&reads.has(key)){const value=Reflect.get(target,key);return typeof value==='function'?value.bind(target):value}return ()=>{throw new Error('Journey fact readers cannot mutate scientific records.')}}})};
}
