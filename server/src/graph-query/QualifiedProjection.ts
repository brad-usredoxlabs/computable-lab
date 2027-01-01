import {activityMapping} from '../knowledge/activityMapping.js';
import {knowledgeDependencyIds} from '../security/knowledgeDependencies.js';
import {paperEvidenceSources} from '../security/paperEvidenceSources.js';
import {projectPaperBindings,textKey} from '../knowledge/paper/PaperSearchTerms.js';
import {retrievalPolicy} from '../security/SourceReadService.js';
import {readFileSync} from 'node:fs';
import {parse} from 'yaml';
import type {Validator} from '../validation/types.js';
import {contentHash,object} from '../revisions/RecordRevisionService.js';
import {JsonLdProjector,sourcePathChild} from '../jsonld/JsonLdProjector.js';
import type {ComposableCatalog} from './ComposableCatalog.js';
import {COMPOSABLE_BASE,ComposableError} from './ComposableCatalog.js';
import type {BindingCell,BindingProof} from './composableTypes.js';
export interface SourceRule {ownerKind:string;relation:string;path:string;mode:'reference'|'pin'|'member';meaning:BindingProof['meaning'];when?:{path:string;value:string};sameItem?:string;targetKinds?:string[];qualifiers?:Record<string,string>}
export interface SourcePolicy {
 version:number;maxProjectionBytes:number;cacheVersion:string;revisionSchema:string;pinSchema:string;
 members:{ownerKind:string;kind:string;path:string;idPath:string;prefix:string;relation:string};
 action:{schemaId:string;kind:string;subjectPath:string;subjectTypePath:string;subjectType:string;phasePath:string;nativePhases:string[];relations:Array<{path:string;relation:string;meaning:BindingProof['meaning']}>;protocolKinds:string[];protocolRelation:string;inputRelation:string};
 journal:{requestKind:string;observedKind:string;initiatingRelation:string;historicalRelation:string;actionFields:Record<string,string>};
 unavailableFrom:Record<string,string[]>;unavailableRelations:string[];rules:SourceRule[];
}
export interface ProjectedLink {from:string;relation:string;target:unknown;fieldPath:string;mode:'reference'|'pin'|'local';meaning:BindingProof['meaning'];qualifiers?:Record<string,unknown>}
export interface ProjectedFact {id:string;kind:string;path:string;fields:Record<string,BindingCell>}
export interface QualifiedProjection {paperSources?:string[];payloadHash:string;complete?:boolean;facts:ProjectedFact[];links:ProjectedLink[]}
export function loadSourcePolicy(validator:Validator):SourcePolicy{
 const raw:unknown=parse(readFileSync(new URL('../../../config/agent/composable-graph-sources.yaml',import.meta.url),'utf8'));
 const checked=validator.validate(raw,COMPOSABLE_BASE+'composable-graph-sources.schema.yaml');if(!checked.valid)throw new Error('Invalid qualified graph source policy: '+JSON.stringify(checked.errors));
 return raw as SourcePolicy;
}
/** Each wildcard yields the original item and its concrete source path. */
export function atPaths(value:unknown,path:string,base='$'):Array<{value:unknown;path:string}>{
 let visited=0;
 const parts:string[]=[];const pattern=/(?:^\$)|(?:\.([^.[\]]+))|\[((?:"(?:\\.|[^"\\])*")|\d+)\]/g;let end=0;
 for(const match of path.matchAll(pattern)){if(match.index!==end)throw new Error('Unsupported source path.');end=match.index+match[0].length;if(match[1])parts.push(match[1]);if(match[2])parts.push(match[2].startsWith('"')?JSON.parse(match[2]):match[2]);}
 if(end!==path.length)throw new Error('Unsupported source path.');
 const walk=(v:unknown,tail:string[],p:string):Array<{value:unknown;path:string}>=>{
  if(++visited>retrievalPolicy.projection.maxVisitedValues)throw new ComposableError('budget-exceeded','The source path expansion exceeds its configured budget.','narrow-scope');
  if(!tail.length)return [{value:v,path:p}];if(!v||typeof v!=='object')return [];
  const [head,...rest]=tail;
  return head==='*'?Object.entries(v).flatMap(([k,x])=>walk(x,rest,sourcePathChild(p,k))):Object.hasOwn(v,head!)?walk((v as Record<string,unknown>)[head!],rest,sourcePathChild(p,head!)):[];
 };
 return walk(value,parts,base);
}
export const first=(value:unknown,path:string)=>atPaths(value,path)[0]?.value;
export function scalarFields(value:unknown,kind:string,catalog:ComposableCatalog,paths:Record<string,string>={}):Record<string,BindingCell>{
 const fields:Record<string,BindingCell>={};
 for(const f of catalog.nodes.find(n=>n.id===kind)!.fields){const v=first(value,paths[f.id]??f.path);if(v===undefined||v===null)continue;fields[f.id]=(f.unit?{type:'quantity',value:v,unit:f.unit}:{type:f.type==='identity'?'text':f.type,value:v}) as BindingCell;}
 return fields;
}
export function projectQualified(recordId:string,schemaId:string,payload:Record<string,unknown>,catalog:ComposableCatalog,policy:SourcePolicy):QualifiedProjection{
 const facts:ProjectedFact[]=[],links:ProjectedLink[]=[];
 const node=catalog.nodes.find(n=>n.schemaId===schemaId),action=policy.action;
 const kind=node?.id??(schemaId===action.schemaId&&first(payload,action.subjectTypePath)===action.subjectType?action.kind:undefined);
 if(!kind)return {payloadHash:contentHash(payload),facts,links};
 const add=(id:string,kind:string,path:string,value:unknown)=>{
  const fields=scalarFields(value,kind,catalog);facts.push({id,kind,path,fields});
 };
 const rootId=kind===action.kind?String(first(payload,action.subjectPath)):recordId;
 add(rootId,kind,'$',payload);
 if(kind==='semantic-object')projectPaperBindings(recordId,payload,facts,links);
 if(kind==='claim'){
   const fields=facts[0]!.fields;
   if(typeof payload.statement==='string')fields.statementKey={type:'text',value:textKey(payload.statement)};
   const obj=object(payload.object), subject=object(payload.subject);
   const mapping=activityMapping(payload);
   if(mapping.predicate)fields.activityPredicate={type:'text',value:mapping.predicate};
   if(obj.id && mapping.targetKey)fields.targetKey={type:'text',value:mapping.targetKey};
   if(payload.status!=='retracted'&&typeof subject.id==='string'&&['record','ontology'].includes(String(subject.kind)))fields.agentIdentity={type:'text',value:subject.kind+'|'+subject.id};
 }

 if(kind===policy.members.ownerKind)for(const member of atPaths(payload,policy.members.path)){
  const id=first(member.value,policy.members.idPath);if(typeof id==='string'){
   add(policy.members.prefix+recordId+':'+encodeURIComponent(id),policy.members.kind,member.path,member.value);
   links.push({from:'$',relation:policy.members.relation,target:member.path,fieldPath:member.path,mode:'local',meaning:'recorded-reference'});
  }
 }
 for(const fact of facts){const value=fact.path==='$'?payload:first(payload,fact.path);
  for(const rule of policy.rules.filter(r=>r.ownerKind===fact.kind&&r.mode!=='member')){
   if(rule.when&&first(value,rule.when.path)!==rule.when.value)continue;
   const items=rule.sameItem?atPaths(value,rule.sameItem,fact.path):[{value,path:fact.path}];
   for(const item of items){const relative=rule.sameItem?'$'+rule.path.slice(rule.sameItem.length):rule.path;
    for(const target of atPaths(item.value,relative,item.path)){
     if(rule.targetKinds&&!rule.targetKinds.includes(String(object(target.value).type)))continue;
     const qualifiers=rule.qualifiers?Object.fromEntries(Object.entries(rule.qualifiers).map(([k,p])=>[k,first(item.value,p)])):undefined;
     links.push({from:fact.path,relation:rule.relation,target:target.value,fieldPath:target.path,mode:rule.mode==='pin'?'pin':'reference',meaning:rule.meaning,...(qualifiers?{qualifiers}:{})});
    }
   }
  }
 }
 if(kind===action.kind&&action.nativePhases.includes(String(first(payload,action.phasePath)))){
  for(const declaration of action.relations)for(const pin of atPaths(payload,declaration.path)){
   const targetKind=object(pin.value).type;
   links.push({from:'$',relation:declaration.relation,target:pin.value,fieldPath:pin.path,mode:'pin',meaning:declaration.meaning});
   if(declaration.relation===action.inputRelation&&action.protocolKinds.includes(String(targetKind)))links.push({from:'$',relation:action.protocolRelation,target:pin.value,fieldPath:pin.path,mode:'pin',meaning:'used-input'});
  }
 }
 // Reuse the canonical JSON-LD reference extractor, including excluded bodies.
 // Paths preserve the actual referring field; no stronger relation is inferred.
 const extractor=new JsonLdProjector();
 if(kind!==action.kind)for(const ref of extractor.referencePaths(payload)){
  const accessor=ref.path.match(/(?:\.[A-Za-z0-9_-]+|\[(?:"(?:\\.|[^"\\])*"|\d+)\])$/)?.[0]??'';
  const enclosing=object(first(payload,accessor?ref.path.slice(0,-accessor.length):'$'));
  if(enclosing.kind==='ontology'||enclosing.kind==='record'&&typeof enclosing.type==='string'&&!catalog.nodes.some(n=>n.id===enclosing.type))continue;
  links.push({from:'$',relation:'refers_to',target:ref.recordId,fieldPath:ref.path,mode:'reference',meaning:'recorded-reference'});
 }
 const result={paperSources:[...knowledgeDependencyIds(payload),...(kind==='evidence'?paperEvidenceSources(payload):[])],payloadHash:contentHash(payload),complete:!extractor.lastReferencesTruncated,facts,links};
 if(Buffer.byteLength(JSON.stringify(result))>policy.maxProjectionBytes)throw new ComposableError('budget-exceeded','The qualified scalar projection exceeds its configured budget.','narrow-scope');
 return result;
}
