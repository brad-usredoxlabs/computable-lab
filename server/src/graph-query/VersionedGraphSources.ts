/** Qualified graph views over exact existing sources. Derived projections are
 * disposable; canonical records and actor journals are never written on read. */
import type {RepoAdapter} from '../repo/types.js';
import type {Validator} from '../validation/types.js';
import type {SourceReadService} from '../security/SourceReadService.js';
import type {ActionProvenanceService} from '../provenance/ActionProvenanceService.js';
import type {SourceRetrievalService} from '../retrieval/SourceRetrievalService.js';
import {retrievalAdmission} from '../retrieval/SourceRollout.js';
import type {SourceVersion,Citation} from '../retrieval/types.js';
import {contentHash,object} from '../revisions/RecordRevisionService.js';
import {bindingKey,referenceCell,type BindingView,type BindingNode,type BindingEdge,type BoundSelector} from './ComposableView.js';
import {ComposableError,type ComposableCatalog} from './ComposableCatalog.js';
import type {ComposablePlan} from './ComposablePlan.js';
import type {ComposableBudget} from './ComposableBudget.js';
import type {GraphEdgeIndex} from './GraphEdgeIndex.js';
import type {QuerySourceVersion,PrivateJournalSource,QueryGap,QueryPattern,BindingCell} from './composableTypes.js';
import {loadSourcePolicy,first,atPaths,scalarFields,type SourcePolicy,type ProjectedLink} from './QualifiedProjection.js';
import {VersionedSourceStore,type LoadedSource} from './VersionedSourceStore.js';
export interface QualifiedReaders {repoAdapter:RepoAdapter;validator:Validator;sourceRetrieval?:SourceRetrievalService;actionProvenance?:ActionProvenanceService}
interface Owner {loaded:LoadedSource;facts:Map<string,BindingNode>}
interface Pending {owner:Owner;link:ProjectedLink}
const sourceId=(s:QuerySourceVersion)=>s.kind==='record'?s.ref.id:s.kind==='record-commit'?s.recordId:s.entryId;
const canonical=(citation:Citation):SourceVersion|undefined=>{const l=citation.locator;return l.kind==='record'?{kind:'record',ref:l.ref}:l.kind==='record-commit'?{kind:'record-commit',recordId:l.recordId,schemaId:l.schemaId,repositoryId:l.repositoryId,commit:l.commit,path:l.path,blobHash:l.blobHash}:undefined;};
export class VersionedGraphSources {
 constructor(private reads:SourceReadService,private index:GraphEdgeIndex,private catalog:ComposableCatalog,private services:()=>QualifiedReaders|undefined,private collection:(id:string)=>Promise<string[]|undefined>){}
 async open(plan:ComposablePlan,budget:ComposableBudget):Promise<BindingView>{
  const services=this.services();if(!services)throw new ComposableError('version-not-admitted','Qualified graph source readers are not installed.','none');
  const view=await this.reads.view(),snapshot=await services.repoAdapter.captureSnapshot?.();
  if(!snapshot||!view.commit||view.commit!==snapshot.commit)throw new ComposableError('index-not-current','Refresh source metadata before querying exact versions.','refresh');
  const {actionProvenance,...ordinary}=services;const admitted=retrievalAdmission({appConfig:services.sourceRetrieval?.configuration()});const permittedReaders:QualifiedReaders=admitted.allowed?services:ordinary;
  const policy=loadSourcePolicy(services.validator),store=new VersionedSourceStore(services.repoAdapter,services.validator,this.index,this.catalog,policy,view,budget,permittedReaders.actionProvenance);
  const build=new SourceGraph(store,plan,policy,permittedReaders,budget);await build.prepare(this.collection);
  const permissionScopeHash=contentHash({actor:view.actor,ids:[...view.ids].sort()}),sourceSetHash=build.fingerprint();
  const result=build.result({repositoryId:snapshot.repositoryId,commit:snapshot.commit,graphGeneration:contentHash({policy:store.policyHash,sources:sourceSetHash}),permissionScopeHash,sourceSetHash});
  result.assertCurrent=async()=>{
   budget.check();const nowAdmission=retrievalAdmission({appConfig:services.sourceRetrieval?.configuration()});if(nowAdmission.allowed!==admitted.allowed||nowAdmission.historicalReaderEnabled!==admitted.historicalReaderEnabled)throw new ComposableError('index-not-current','Source reader admission changed; refresh this query.','refresh');
   const current=await services.repoAdapter.captureSnapshot!();if(current.commit!==snapshot.commit)throw new ComposableError('index-not-current','Source generation changed; refresh this query.','refresh');
   const fresh=await this.reads.view();
   if(fresh.commit!==view.commit||contentHash({actor:fresh.actor,ids:[...fresh.ids].sort()})!==permissionScopeHash)throw new ComposableError('index-not-current','Source access or generation changed; refresh this query.','refresh');
   await store.verifyPrivate();budget.check();
  };
  return result;
 }
}
class SourceGraph {
 private readonly owners:Owner[]=[];private readonly facts=new Map<string,BindingNode>();private readonly byKind=new Map<string,BindingNode[]>();
 private readonly edges:BindingEdge[]=[];private readonly outgoing=new Map<string,BindingEdge[]>();private readonly incoming=new Map<string,BindingEdge[]>();
 private readonly pending:Pending[]=[];private readonly gaps=new Map<string,QueryGap>();private readonly sourceCache=new Map<string,Promise<Owner|undefined>>();
 private readonly selected=new Map<string,QuerySourceVersion[]>();private readonly roots=new Map<string,Owner>();private readonly exactOwners=new Map<string,Owner>();
 private readonly usedByAction=new Map<string,Set<string>>();private readonly seeds=new Map<string,Set<string>>();private readonly wantedKinds=new Set<string>();private readonly relations=new Set<string>();
 private scopeIds:Set<string>|undefined;private readonly privateActions=new Set<string>();private readonly histories=new Set<string>();private readonly authorizedHistory=new Set<string>();
 constructor(private store:VersionedSourceStore,private plan:ComposablePlan,private policy:SourcePolicy,private services:QualifiedReaders,private budget:ComposableBudget){}
 private missing(code:QueryGap['code']='version-unavailable'){this.gaps.set(code,{code,message:'Some authorized graph evidence is unavailable; missing links do not establish absence.'});}
 private async attempt<T>(work:()=>Promise<T>):Promise<T|undefined>{try{return await work();}catch(error){if(error instanceof ComposableError&&['budget-exceeded','cancelled','index-not-current'].includes(error.code))throw error;this.missing();return undefined;}}
 private include(node:BindingNode){const key=bindingKey(node),old=this.facts.get(key);if(old)return old;this.facts.set(key,node);const list=this.byKind.get(node.kind)??[];list.push(node);this.byKind.set(node.kind,list);this.budget.bindings(this.facts.size);return node;}
 private add(loaded:LoadedSource):Owner{
  if(loaded.projection.complete===false)this.missing('incomplete-coverage');
  const actualKey=contentHash(loaded.source),existing=this.exactOwners.get(actualKey);if(existing)return existing;
  const facts=new Map<string,BindingNode>();
  for(const projected of loaded.projection.facts){
   if(!this.wantedKinds.has(projected.kind))continue;
   const node:BindingNode={id:projected.id,kind:projected.kind,source:loaded.source,...(projected.path!=='$'?{projectedPath:projected.path}:{}),fields:projected.fields,proofs:[this.store.proof(loaded.source,projected.path)]};facts.set(projected.path,this.include(node));
  }
  const owner={loaded,facts};this.owners.push(owner);this.exactOwners.set(actualKey,owner);
  for(const link of loaded.projection.links)if(this.relations.has(link.relation)&&facts.has(link.from))this.pending.push({owner,link});
  return owner;
 }
 private async load(source:QuerySourceVersion):Promise<Owner|undefined>{
  if(source.kind!=='private-journal'&&!this.permitted(sourceId(source))){this.missing('source-unavailable');return undefined;}
  const key=contentHash(source);if(!this.sourceCache.has(key))this.sourceCache.set(key,this.attempt(async()=>{
   if(source.kind==='private-journal'&&source.group!=='sources')return this.loadPrivate(source);
   const loaded=await this.store.explicit(source);if(!this.permitted(loaded.recordId)){this.missing('source-unavailable');return undefined;}return this.add(loaded);
  }));return this.sourceCache.get(key)!;
 }
 private async current(id:string,commit?:string):Promise<Owner|undefined>{
  if(!commit||commit===this.store.view.commit){if(this.roots.has(id))return this.roots.get(id);const selected=this.selected.get(id);if(selected?.length){const owners=await Promise.all(selected.map(s=>this.load(s)));return owners[0];}}
  const key='current/'+id+'/'+(commit??this.store.view.commit);
  if(!this.sourceCache.has(key))this.sourceCache.set(key,this.attempt(async()=>{const owner=this.add(await this.store.current(id,commit));if(!commit||commit===this.store.view.commit)this.roots.set(id,owner);return owner;}));return this.sourceCache.get(key)!;
 }
 private declaredKind(id:string):string|undefined{const entry=this.store.view.entries.get(id);return entry&&this.store.catalog.nodes.find(n=>n.schemaId===entry.schemaId)?.id;}
 private permitted(id:string){return this.store.view.ids.has(id)&&(!this.scopeIds||this.scopeIds.has(id));}
 private targetWanted(raw:unknown){const id=typeof raw==='string'?raw:String(object(raw).id??'');const kind=this.declaredKind(id);return this.permitted(id)&&Boolean(kind&&this.wantedKinds.has(kind));}
 private async target(raw:unknown,owner:Owner,pinned:boolean):Promise<BindingNode|undefined>{
  const ref=object(raw),id=typeof raw==='string'?raw:String(ref.id??'');
  if(!this.permitted(id)){this.missing('source-unavailable');return undefined;}
  if(!this.targetWanted(raw))return undefined;
  let target:Owner|undefined;
  if(pinned||ref.revisionRef){
   target=await this.attempt(async()=>this.add(await this.store.pin(raw)));
   if(target&&this.plan.query.snapshot?.mode!=='action-bound'&&target.loaded.source.kind==='record'){
    const head=await this.current(id);if(head&&head.loaded.projection.payloadHash===target.loaded.projection.payloadHash)target=head;
   }
  }else if(owner.loaded.source.kind==='record-commit')target=await this.current(id,owner.loaded.source.commit);
  else {this.missing();return undefined;}
  return target?.facts.get('$');
 }
 private connect(edge:BindingEdge){
  const key=contentHash({from:bindingKey(edge.from),to:bindingKey(edge.to),relation:edge.relation,proofs:edge.proofs.map(p=>p.id),qualifiers:edge.qualifiers??{}});
  if(this.edgeKeys.has(key))return;this.edgeKeys.add(key);this.edges.push(edge);
  const a=bindingKey(edge.from),b=bindingKey(edge.to);(this.outgoing.get(a)??this.outgoing.set(a,[]).get(a)!).push(edge);(this.incoming.get(b)??this.incoming.set(b,[]).get(b)!).push(edge);
 }
 private readonly edgeKeys=new Set<string>();
 private async resolvePending(){
  for(let i=0;i<this.pending.length;i++){
   await this.budget.yield();const {owner,link}=this.pending[i]!,from=owner.facts.get(link.from);if(!from||!this.facts.has(bindingKey(from)))continue;
   const to=link.mode==='local'?owner.facts.get(String(link.target)):await this.target(link.target,owner,link.mode==='pin');if(!to)continue;
   const qualifiers:Record<string,BindingCell>={};let valid=true;
   for(const [name,raw] of Object.entries(link.qualifiers??{})){const node=await this.target(raw,owner,false);if(!node){valid=false;break;}qualifiers[name]=referenceCell(node);}
   if(!valid)continue;
   this.connect({from,to,relation:link.relation,proofs:[this.store.proof(owner.loaded.source,link.fieldPath,link.meaning,link.relation)],...(Object.keys(qualifiers).length?{qualifiers}:{})});
   if(from.kind===this.policy.action.kind){const set=this.usedByAction.get(from.id)??new Set();set.add(bindingKey(to));this.usedByAction.set(from.id,set);}
  }
 }
 private patterns(){const result:QueryPattern[]=[];const visit=(v:unknown)=>{if(!v||typeof v!=='object')return;if('nodes' in v&&'edges' in v)result.push(v as QueryPattern);for(const child of Object.values(v))visit(child);};visit(this.plan.query);return result;}
 private select(source:QuerySourceVersion){const id=sourceId(source),list=this.selected.get(id)??[];if(!list.some(s=>contentHash(s)===contentHash(source)))list.push(source);this.selected.set(id,list);}
 async prepare(collection:(id:string)=>Promise<string[]|undefined>){
  const q=this.plan.query;
  for(const pattern of this.patterns()){for(const n of pattern.nodes)this.wantedKinds.add(n.kind);for(const e of pattern.edges){this.relations.add(e.via);if(this.policy.unavailableFrom[e.via]?.includes(this.plan.variables.get(e.from)?.kind??''))this.missing('incomplete-coverage');if((e.length?.max??1)>1)for(const n of this.store.catalog.nodes)this.wantedKinds.add(n.id);}}
  const declared=this.patterns().flatMap(p=>p.nodes),anchors=new Map<string,Set<string>>();
  for(const kind of this.wantedKinds){const nodes=declared.filter(n=>n.kind===kind),ids:string[]=[];let fixed=Boolean(nodes.length);
   for(const n of nodes){const selector=n.selector,value=selector?.mode==='identity'?selector.id:undefined,p=value?.kind==='param'?q.parameters?.[value.name]:undefined,id=value?.kind==='literal'?value.value:p?.type==='identity'||p?.type==='text'?p.value:undefined;
    if(selector?.mode==='exact'&&selector.source.kind==='param'){const bound=q.parameters?.[selector.source.name];if(bound?.type==='source'&&bound.value.kind!=='private-journal')ids.push(sourceId(bound.value));else fixed=false;}
    else if(typeof id==='string')ids.push(id);else fixed=false;
   }if(fixed)anchors.set(kind,new Set(ids));
  }
  if(this.wantedKinds.has('semantic-binding'))this.wantedKinds.add('semantic-object');
  if(this.wantedKinds.has(this.policy.members.kind))this.wantedKinds.add(this.policy.members.ownerKind);
  const asUsed=this.patterns().flatMap(p=>p.nodes).filter(n=>n.selector?.mode==='as-used');
  if(q.snapshot?.mode==='action-bound'||asUsed.length){this.wantedKinds.add(this.policy.action.kind);for(const rel of this.policy.action.relations)this.relations.add(rel.relation);this.relations.add(this.policy.action.protocolRelation);}
  for(const r of this.relations)if(this.policy.unavailableRelations.includes(r))this.missing('incomplete-coverage');
  if(q.scope){
   if(q.scope.type==='Collection'||q.scope.type==='Selection'){const ids=await collection(q.scope.id);if(!ids)throw new ComposableError('source-unavailable','Scope unavailable.','none');this.scopeIds=new Set(ids);}
   else{if(!this.store.view.ids.has(q.scope.id))throw new ComposableError('source-unavailable','Scope unavailable.','none');this.scopeIds=new Set([...this.store.view.entries.values()].filter(e=>e.recordId===q.scope!.id||Object.values(e.links??{}).includes(q.scope!.id)).map(e=>e.recordId));}
  }
  if(q.snapshot?.mode==='explicit')for(const source of q.snapshot.sources)this.select(source);
  for(const pattern of this.patterns())for(const n of pattern.nodes)if(n.selector?.mode==='exact'&&n.selector.source.kind==='param'){
   const param=q.parameters?.[n.selector.source.name];if(param?.type==='source')this.select(param.value);
  }
  const actionMode=q.snapshot?.mode==='action-bound';
  // Only catalog-admitted kinds are candidates. Audit owners are metadata-filtered
  // separately, before any source body is loaded.
  for(const entry of this.store.view.entries.values()){
   if(!this.permitted(entry.recordId))continue;
   const kind=this.declaredKind(entry.recordId),audit=entry.schemaId===this.policy.action.schemaId;
   if(kind&&this.wantedKinds.has(kind)&&(!anchors.has(kind)||anchors.get(kind)!.has(entry.recordId))&&!actionMode)await this.current(entry.recordId);
   if(audit&&this.wantedKinds.has(this.policy.action.kind)){
    const owner=await this.attempt(async()=>this.add(await this.store.current(entry.recordId)));
    if(actionMode&&owner&&![...owner.facts.values()].some(n=>n.id===(q.snapshot as {actionId:string}).actionId)){
     // Filter unrelated audit versions from this action-bound candidate domain.
     for(const n of owner.facts.values())this.remove(n);
     owner.facts.clear();
    }
   }
  }
  for(const sources of this.selected.values())for(const source of sources)await this.load(source);
  if(this.services.actionProvenance){
   const targets:Array<{kind:'record'|'action';id:string}>=actionMode?[{kind:'action',id:(q.snapshot as {actionId:string}).actionId}]:[...new Set([...this.roots.keys(),...this.selected.keys()].filter(id=>this.store.view.ids.has(id)))].map(id=>({kind:'record',id}));
   for(const n of this.patterns().flatMap(p=>p.nodes))if(n.selector?.mode==='identity'&&[this.policy.action.kind,this.policy.journal.requestKind].includes(n.kind)){
    const v=n.selector.id,p=v.kind==='param'?q.parameters?.[v.name]:undefined,id=v.kind==='literal'?v.value:p?.type==='identity'||p?.type==='text'?p.value:undefined;
    if(typeof id==='string'){
     if(n.kind===this.policy.action.kind)targets.push({kind:'action',id});
     else await this.attempt(async()=>{const request=await this.services.actionProvenance!.readRequest(this.store.view.actor.userId,id);return this.loadPrivate({kind:'private-journal',ownerId:this.store.view.actor.userId,group:'requests',entryId:request.id,integrityHash:contentHash(request)});});
    }
   }
   for(const n of asUsed){const value=n.selector!.mode==='as-used'?n.selector!.action:undefined;const p=value?.kind==='param'?q.parameters?.[value.name]:undefined;const id=value?.kind==='literal'?value.value:p?.type==='identity'||p?.type==='text'?p.value:undefined;if(typeof id==='string')targets.push({kind:'action',id});}
   if(this.wantedKinds.has(this.policy.action.kind)||this.wantedKinds.has(this.policy.journal.requestKind)||this.wantedKinds.has(this.policy.journal.observedKind))for(const target of targets)await this.loadHistory(target);
  }
  await this.resolvePending();
  if(this.relations.has('same_agent')){
   const claims=this.byKind.get('claim')??[];
   const targets=new Map<string,BindingNode[]>();
   for(const node of claims){
    const agent=node.fields.agentIdentity,predicate=node.fields.activityPredicate;
    if(agent?.type==='text'&&predicate?.type==='text'&&predicate.value==='CL:agonist_of')targets.set(agent.value,[...(targets.get(agent.value)??[]),node]);
   }
   for(const from of claims){
    const agent=from.fields.agentIdentity;if(agent?.type!=='text')continue;
    for(const to of targets.get(agent.value)??[]){
     this.budget.charge('step');if(from.id===to.id)continue;
     this.connect({from,to,relation:'same_agent',proofs:[from,to].map(n=>this.store.proof(n.source,'$.subject.id','recorded-reference','same_agent'))});
    }
   }
  }
  if(actionMode){
   const actionId=(q.snapshot as {actionId:string}).actionId,keys=this.usedByAction.get(actionId)??new Set<string>();
   for(const n of [...this.facts.values()])if(n.kind!==this.policy.action.kind&&!keys.has(bindingKey(n)))this.remove(n);
   if(!keys.size)this.missing();
  }
  await this.textSeeds();
 }
 private remove(n:BindingNode){this.facts.delete(bindingKey(n));this.byKind.set(n.kind,(this.byKind.get(n.kind)??[]).filter(x=>bindingKey(x)!==bindingKey(n)));}
 private async loadPrivate(source:PrivateJournalSource):Promise<Owner|undefined>{
  const known=this.exactOwners.get(contentHash(source));if(known)return known;
  const value=await this.store.privateValue(source),proof=this.store.proof(source,'$');
  if(source.group==='actions'){
   const id=String(value.id);if(!this.wantedKinds.has(this.policy.action.kind))return undefined;
   const node=this.include({id,kind:this.policy.action.kind,source,fields:scalarFields(value,this.policy.action.kind,this.store.catalog,this.policy.journal.actionFields),proofs:[proof]}),facts=new Map([['$',node]]);
   const loaded:LoadedSource={source,recordId:id,schemaId:this.policy.action.schemaId,projection:{payloadHash:source.integrityHash,facts:[],links:[]}},owner={loaded,facts};this.owners.push(owner);this.exactOwners.set(contentHash(source),owner);
   for(const [index,event] of (value.events??[]).entries()){
    if(first(event,this.policy.action.subjectPath)!==id||!this.policy.action.nativePhases.includes(String(first(event,this.policy.action.phasePath))))continue;
    for(const declaration of this.policy.action.relations)for(const target of atPaths(event,declaration.path,'$.events.'+index)){
     const link:ProjectedLink={from:'$',relation:declaration.relation,target:target.value,fieldPath:target.path,mode:'pin',meaning:declaration.meaning};
     if(this.relations.has(link.relation))this.pending.push({owner,link});
     if(link.relation===this.policy.action.inputRelation&&this.policy.action.protocolKinds.includes(String(object(link.target).type))&&this.relations.has(this.policy.action.protocolRelation))this.pending.push({owner,link:{...link,relation:this.policy.action.protocolRelation}});
    }
   }
   if(this.relations.has(this.policy.journal.initiatingRelation)){
    const requestId=value.requestIds?.[0];
    if(typeof requestId==='string'){
     const request=await this.store.provenance!.readRequest(source.ownerId,requestId),requestSource:PrivateJournalSource={kind:'private-journal',ownerId:source.ownerId,group:'requests',entryId:request.id,integrityHash:contentHash(request)},target=await this.loadPrivate(requestSource);
     const to=target?.facts.get('$');if(to)this.connect({from:node,to,relation:this.policy.journal.initiatingRelation,proofs:[this.store.proof(source,'$.requestIds.0','recorded-reference',this.policy.journal.initiatingRelation)]});
    }else this.missing();
   }
   return owner;
  }
  if(source.group==='requests'){
   const kind=this.policy.journal.requestKind,fields=scalarFields(value,kind,this.store.catalog);
   const n=this.include({id:value.id,kind,source,fields,proofs:[proof]});
   const owner:Owner={loaded:{source,recordId:value.id,schemaId:this.store.catalog.nodes.find(n=>n.id===kind)!.schemaId!,projection:{payloadHash:source.integrityHash,facts:[],links:[]}},facts:new Map([['$',n]])};this.owners.push(owner);this.exactOwners.set(contentHash(source),owner);return owner;
  }
  if(source.group==='history-projections'){
   if(!this.authorizedHistory.has(source.entryId)){
    const historical=this.services.sourceRetrieval?.historical,request=value.requests?.[0];if(!historical||!request)throw new ComposableError('source-unavailable','Historical source unavailable.','none');
    const locator={kind:'historical-capture' as const,captureId:value.id,captureHash:contentHash(value),requestIndex:0,sourceId:value.source.identity,fieldPath:request.fieldPath,adapter:{id:'historical-provenance' as const,version:'1' as const},anchor:request.messageId?{kind:'message' as const,quality:'observed' as const,messageId:request.messageId}:{kind:'document' as const,quality:'document-only' as const},textHash:(await import('../retrieval/PassageAdapters.js')).textHash(request.text)};
    if(!await historical.canReadLocator(locator,this.store.view))throw new ComposableError('source-unavailable','Historical source unavailable.','none');
   }
   if(value.source.recordId&&!this.permitted(value.source.recordId))return undefined;
   const n=this.include({id:value.id,kind:this.policy.journal.observedKind,source,fields:scalarFields(value,this.policy.journal.observedKind,this.store.catalog),proofs:[{...proof,meaning:'recovered-observation'}]});
   const owner:Owner={loaded:{source,recordId:value.id,schemaId:'',projection:{payloadHash:source.integrityHash,facts:[],links:[]}},facts:new Map([['$',n]])};this.owners.push(owner);this.exactOwners.set(contentHash(source),owner);return owner;
  }
  return undefined;
 }
 private async loadHistory(target:{kind:'record'|'action';id:string}){
  if(target.kind==='record'&&!this.permitted(target.id)||this.histories.has(target.kind+'/'+target.id))return;this.histories.add(target.kind+'/'+target.id);
  const provenance=this.services.actionProvenance!;
  const history=await this.attempt(()=>provenance.history(this.store.view.actor.userId,{target}));
  if(history)for(const action of history.actions){
   if(this.privateActions.has(action.actionId))continue;this.privateActions.add(action.actionId);
   const value=await provenance.journal.read<any>(this.store.view.actor.userId,'actions',action.actionId,'action');if(!value)continue;
   await this.loadPrivate({kind:'private-journal',ownerId:this.store.view.actor.userId,group:'actions',entryId:action.actionId,integrityHash:contentHash(value)});
  }
  if(this.wantedKinds.has(this.policy.journal.observedKind)&&this.services.sourceRetrieval?.historical){
   const observed=await this.attempt(()=>this.services.sourceRetrieval!.historical!.history(target));
   for(const entry of observed?.entries??[]){
    this.authorizedHistory.add(entry.id);
    const source:PrivateJournalSource={kind:'private-journal',ownerId:this.store.view.actor.userId,group:'history-projections',entryId:entry.id,integrityHash:contentHash(entry)};
    // Display history may filter links; only the immutable actual capture hash
    // is accepted. Never mint a journal hash from a redacted display object.
    const actual=await provenance.journal.read<any>(source.ownerId,source.group,source.entryId,'historicalProjection');if(!actual)continue;source.integrityHash=contentHash(actual);
    const owner=await this.loadPrivate(source),node=owner?.facts.get('$');if(!node)continue;
    const citations=(observed!.citations??[]).filter(c=>c.locator.kind==='historical-capture'&&c.locator.captureId===entry.id);
    node.passages={type:'citations',value:citations};
    if(target.kind==='record'&&this.relations.has(this.policy.journal.historicalRelation)){
     const from=(await this.current(target.id))?.facts.get('$');if(from)this.connect({from,to:node,relation:this.policy.journal.historicalRelation,proofs:citations.length?[{id:contentHash(citations[0]!.locator),source:citations[0]!.locator as import('../retrieval/types.js').HistoricalLocator,fieldPath:citations[0]!.locator.fieldPath,meaning:'recovered-observation'}]:[this.store.proof(source,'$.links','recovered-observation')]});
    }
   }
   if(observed?.coverage!=='exact')this.missing('incomplete-coverage');
  }
 }
 private async textSeeds(){
  const q=this.plan.query;
  for(const seed of q.seeds??[]){
   const kind=this.plan.variables.get(seed.node)?.kind,param=seed.query.kind==='param'?q.parameters?.[seed.query.name]:undefined;
   const text=seed.query.kind==='literal'?seed.query.value:param?.type==='text'?param.value:undefined;
   if(typeof text!=='string'||!this.services.sourceRetrieval)throw new ComposableError('source-unavailable','Admitted passage search is unavailable.','none');
   const ids=[...new Set([...this.facts.values()].filter(n=>n.kind===kind).flatMap(n=>n.source.kind==='private-journal'?[]:[sourceId(n.source)]))];
   // Seed the versions actually bound in this graph, including per-node exact
   // and as-used selectors inside an otherwise current query.
   const sources=[...new Map([...this.facts.values()].filter(n=>n.kind===kind&&n.source.kind!=='private-journal').map(n=>[contentHash(n.source),n.source as SourceVersion])).values()];
   if(!ids.length){this.seeds.set(seed.node,new Set());continue;}
   const found=await this.services.sourceRetrieval.lexicalSeeds({query:text,scope:{recordIds:ids,...(seed.adapterIds?{adapterIds:seed.adapterIds}:{})},limit:seed.limit??8},sources);
   if(found.completeness!=='complete')this.missing('extraction-unavailable');
   const keys=new Set<string>();
   for(const hit of found.hits){
    const source=canonical(hit.citation);if(!source)continue;
    const loaded=await this.attempt(()=>this.store.explicit(source));if(!loaded)continue;
    // Immutable content equality is verified for the entire same record/schema;
    // this is source-version equivalence, never inferred scientific inheritance.
    const existing=this.owners.find(o=>o.loaded.recordId===loaded.recordId&&o.loaded.schemaId===loaded.schemaId&&o.loaded.projection.payloadHash===loaded.projection.payloadHash);
    const owner=existing??this.add(loaded),node=owner.facts.get('$');if(!node||node.kind!==kind)continue;
    node.passages={type:'citations',value:[...new Map([...(node.passages?.value??[]),hit.citation].map(c=>[c.id,c])).values()]};
    node.proofs.push(this.store.proof(node.source,hit.citation.locator.fieldPath,'text-relevance'));keys.add(bindingKey(node));
   }
   const prior=this.seeds.get(seed.node);this.seeds.set(seed.node,prior?new Set([...keys].filter(k=>prior.has(k))):keys);
  }
  await this.resolvePending();
 }
 fingerprint(){return contentHash({policy:this.store.policyHash,sources:this.owners.map(o=>[o.loaded.source,o.loaded.projection.payloadHash]).sort((a,b)=>contentHash(a).localeCompare(contentHash(b))),private:[...this.store.privateVersions.values()].sort((a,b)=>a.entryId.localeCompare(b.entryId))});}
 result(snapshot:BindingView['snapshot']):BindingView{
  const facts=(kind:string,selector?:BoundSelector)=>{
   let values=(this.byKind.get(kind)??[]).filter(n=>this.facts.has(bindingKey(n)));
   if(selector?.mode==='identity')values=values.filter(n=>n.id===selector.value);
   if(selector?.mode==='exact')values=values.filter(n=>contentHash(n.source)===contentHash(selector.value));
   if(selector?.mode==='as-used'){const allowed=this.usedByAction.get(selector.value);values=values.filter(n=>allowed?.has(bindingKey(n)));if(!allowed)this.missing();}
   return values.sort((a,b)=>bindingKey(a).localeCompare(bindingKey(b)));
  };
  const self=this;
  return {actorId:this.store.view.actor.userId,snapshot,coverage:()=>({complete:!this.gaps.size,gaps:[...this.gaps.values()]}),estimate:(kind,selector)=>facts(kind,selector).length,
   consultedProofs:()=>this.owners.map(o=>this.store.proof(o.loaded.source,'$',o.loaded.source.kind==='private-journal'&&o.loaded.source.group==='history-projections'?'recovered-observation':'recorded-reference')),
   candidates:async function*(kind,selector){yield* facts(kind,selector);},
   adjacent:async function*(n,relation,direction){for(const edge of (direction==='out'?self.outgoing:self.incoming).get(bindingKey(n))??[])if(edge.relation===relation&&self.facts.has(bindingKey(edge.from))&&self.facts.has(bindingKey(edge.to)))yield edge;},
   seedMatches:(alias,node)=>!this.seeds.has(alias)||this.seeds.get(alias)!.has(bindingKey(node)),assertCurrent:async()=>{}
  };
 }
}
