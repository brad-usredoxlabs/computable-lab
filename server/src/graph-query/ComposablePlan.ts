/** Typed logical plan. Ajv owns syntax; this compiler resolves the installed
 * vocabulary, lexical scope, types and bounded relational semantics. */
import type {Validator} from '../validation/types.js';
import {contentHash} from '../revisions/RecordRevisionService.js';
import {COMPOSABLE_BASE,ComposableError,type ComposableCatalog,type QueryIssue} from './ComposableCatalog.js';
import type {ComposableGraphQuery,QueryValue,QueryCondition,QueryPattern,BindingColumn,QueryAggregate} from './composableTypes.js';
export interface ValueType {type:BindingColumn['type']|'identity'|'source'|'list'|'null';unit?:string;equality?:'identity'|'version';nullable?:boolean}
export interface Variable {kind:string;nullable:boolean}
export interface ComposablePlan {query:ComposableGraphQuery;variables:Map<string,Variable>;columns:BindingColumn[];aggregate:boolean;hash:string}
export function compileComposable(input:unknown,catalog:ComposableCatalog,validator:Validator):ComposablePlan {
 const fail=(code:QueryIssue['code'],path:string,message:string,allowed?:string[]):never=>{throw new ComposableError(code,message,'repair-query',[{code,path,message,...(allowed?{allowed}: {})}]);};
 let raw:string;try{raw=JSON.stringify(input);}catch{return fail('invalid-query','/','The query must be finite JSON.');}
 if(!raw||Buffer.byteLength(raw)>catalog.limits.maxQueryBytes)return fail('budget-exceeded','/','The query exceeds the configured input budget.');
 // Bound recursion before handing recursive schemas to Ajv.
 const stack:Array<[unknown,number]>=[[input,0]];let visited=0;
 while(stack.length){const [v,d]=stack.pop()!;if(d>64||++visited>catalog.limits.maxSteps)return fail('budget-exceeded','/','The query exceeds the configured structural budget.');if(v&&typeof v==='object')for(const child of Object.values(v))stack.push([child,d+1]);}
 if(input&&typeof input==='object'&&'queryVersion' in input&&input.queryVersion!==2)return fail('unsupported-version','/queryVersion','This executor supports query version 2.');
 const checked=validator.validate(input,COMPOSABLE_BASE+'composable-graph-query.schema.yaml');
 if(!checked.valid)return fail('invalid-query','/','The query does not match the installed version-2 grammar.');
 const q=structuredClone(input) as ComposableGraphQuery;let patterns=0;
 const kinds=new Map(catalog.nodes.map(n=>[n.id,n]));const relations=new Map(catalog.relations.map(r=>[r.id,r]));
 const type=(v:QueryValue,vars:Map<string,Variable>,path:string):ValueType=>{
  if(v.kind==='param'){const p=q.parameters?.[v.name];if(!p)return fail('unbound-parameter',path,'The named parameter is not bound.');return {type:p.type,...(p.type==='quantity'?{unit:p.unit}:{})};}
  if(v.kind==='list')return {type:'list'};
  if(v.kind==='literal')return {type:v.value===null?'null':typeof v.value==='string'?'text':typeof v.value==='number'?'number':'boolean',nullable:v.value===null};
  const n=vars.get(v.node);if(!n)return fail('unknown-variable',path,'The node variable is not in scope.',[...vars.keys()]);
  if(v.kind==='reference')return {type:'reference',equality:v.equality,nullable:n.nullable};
  if(v.kind==='passages')return {type:'citations',nullable:n.nullable};
  const f=kinds.get(n.kind)!.fields.find(f=>f.id===v.field);if(!f)return fail('invalid-field',path,'The field is not declared for this node kind.',kinds.get(n.kind)!.fields.map(f=>f.id));
  return {type:f.unit?'quantity':f.type,...(f.unit?{unit:f.unit}:{}),nullable:true};
 };
 const compatible=(a:ValueType,b:ValueType,path:string)=>{
  if(a.type==='null'||b.type==='null')return;
  if(a.unit!==b.unit)return fail('unit-mismatch',path,'Values require the same declared unit; implicit conversion is unavailable.');
  const normalize=(t:ValueType)=>t.type==='reference'&&t.equality==='identity'||t.type==='identity'?'text':t.type;
  if(normalize(a)!==normalize(b)||(a.type==='reference'&&b.type==='reference'&&a.equality!==b.equality))return fail('type-mismatch',path,'These value types cannot be compared.');
 };
 const condition=(c:QueryCondition,vars:Map<string,Variable>,path:string,depth=1):void=>{
  if(depth>catalog.limits.maxBooleanDepth)fail('budget-exceeded',path,'The boolean nesting budget was exceeded.');
  if('args' in c){c.args.forEach((a,i)=>condition(a,vars,path+'/args/'+i,depth+1));return;}
  if('arg' in c){condition(c.arg,vars,path+'/arg',depth+1);return;}
  if('match' in c){pattern(c.match,vars,path+'/match',true,false,depth+1);return;}
  if('value' in c){const t=type(c.value,vars,path+'/value');if(['source','list'].includes(t.type))fail('type-mismatch',path,'Null tests require a scalar or bound node value.');return;}
  const a=type(c.left,vars,path+'/left'),b=type(c.right,vars,path+'/right');
  if(c.op==='in'||c.op==='notIn'){
   if(b.type!=='list'||!['number','text','identity','boolean','null'].includes(a.type))fail('type-mismatch',path,'Membership requires a scalar and a flat scalar list.');
   const items=c.right.kind==='list'?c.right.items:c.right.kind==='param'?q.parameters?.[c.right.name]?.value:undefined;
   if(Array.isArray(items))for(const item of items)compatible(a,type({kind:'literal',value:item},vars,path),path);
   return;
  }
  if(['source','list'].includes(a.type)||['source','list'].includes(b.type))fail('type-mismatch',path,'Use exact node selectors for sources and membership predicates for lists.');
  compatible(a,b,path);
  if(c.op==='contains'&&a.type!=='text'&&a.type!=='null')fail('type-mismatch',path,'Contains requires text values.');
  if(['gt','gte','lt','lte'].includes(c.op)&&!['number','quantity','datetime','text','null'].includes(a.type))fail('type-mismatch',path,'Ordering requires scalar numbers, dates or text.');
 };
 const pattern=(p:QueryPattern,outer:Map<string,Variable>,path:string,correlated=false,nullable=false,booleanDepth=1):Map<string,Variable>=>{
  if(++patterns>catalog.limits.maxPatterns)fail('budget-exceeded',path,'The pattern budget was exceeded.');
  const vars=new Map(outer),declared=new Set<string>(),aliases=new Set<string>();
  for(const [i,n] of p.nodes.entries()){
   if(!kinds.has(n.kind))fail('invalid-kind',path+'/nodes/'+i,'This node kind is not in the installed catalog.',[...kinds.keys()]);
   if(declared.has(n.as)||outer.has(n.as)&&outer.get(n.as)!.kind!==n.kind)fail('invalid-query',path+'/nodes/'+i,'A node alias must have one kind in its lexical scope.');
   declared.add(n.as);vars.set(n.as,outer.get(n.as)??{kind:n.kind,nullable});
  }
  const used=new Set(p.nodes.map(n=>n.as)),links=new Map<string,Set<string>>();
  const link=(a:string,b:string)=>{used.add(a);used.add(b);if(!links.has(a))links.set(a,new Set());if(!links.has(b))links.set(b,new Set());links.get(a)!.add(b);links.get(b)!.add(a);};
  for(const [i,e] of p.edges.entries()){
   const at=path+'/edges/'+i,r=relations.get(e.via);if(!r)fail('invalid-relationship',at,'The relationship is not in the installed catalog.',[...relations.keys()]);
   if(!vars.has(e.from)||!vars.has(e.to))fail('unknown-variable',at,'Declare each endpoint or correlate it to an outer variable.');
   if(!r!.from.some(k=>k==='*'||k===vars.get(e.from)!.kind)||!r!.to.some(k=>k==='*'||k===vars.get(e.to)!.kind))fail('invalid-relationship',at,'The relationship does not connect these node kinds in this direction.');
   if(e.as){if(vars.has(e.as)||aliases.has(e.as))fail('invalid-query',at,'The edge alias must be unique.');aliases.add(e.as);}
   if(e.length&&(e.length.min>e.length.max||e.length.max>catalog.limits.maxPathLength))fail('invalid-query',at,'Path minimum and maximum must satisfy the configured bounds.');
   link(e.from,e.to);
   for(const qualifier of r!.qualifiers??[])if(qualifier.required&&!e.qualifiers?.[qualifier.id])fail('invalid-relationship',at,'A required same-item relationship qualifier is missing.');
   for(const [name,v] of Object.entries(e.qualifiers??{})){
    const qualifier=r!.qualifiers?.find(f=>f.id===name);if(!qualifier)fail('invalid-relationship',at,'The relationship qualifier is undeclared.');
    const t=type(v,vars,at+'/qualifiers/'+name);if(t.type!==qualifier!.type)fail('type-mismatch',at,'The qualifier has an incompatible type.');
    if('node' in v)link(e.from,v.node);
   }
  }
  const referencedOuter=[...used].filter(n=>outer.has(n));
  if(correlated&&!referencedOuter.length)fail('disconnected-pattern',path,'Optional and existence branches must correlate with an outer node.');
  const first=referencedOuter[0]??[...used][0],seen=new Set<string>(),todo=first?[first]:[];
  while(todo.length){const n=todo.pop()!;if(seen.has(n))continue;seen.add(n);todo.push(...(links.get(n)??[]));}
  if([...used].some(n=>!seen.has(n)))fail('disconnected-pattern',path,'Disconnected graph products are not admitted.');
  for(const [i,n] of p.nodes.entries())if(n.selector){
   const s=n.selector,v=s.mode==='identity'?s.id:s.mode==='exact'?s.source:s.action,t=type(v,outer,path+'/nodes/'+i+'/selector');
   if(s.mode==='exact'?t.type!=='source':!['text','identity','reference'].includes(t.type))fail('type-mismatch',path,'The node selector requires an identity or exact source of the declared type.');
  }
  if(p.where)condition(p.where,vars,path+'/where',booleanDepth);return vars;
 };
 let vars=pattern(q.match,new Map(),'/match');
 if((q.optional?.length??0)>catalog.limits.maxOptionalPatterns)fail('budget-exceeded','/optional','Too many optional branches.');
 for(const [i,p] of (q.optional??[]).entries())vars=pattern(p,vars,'/optional/'+i,true,true);
 if(q.where)condition(q.where,vars,'/where');
 for(const [i,s] of (q.seeds??[]).entries()){
  if(!vars.has(s.node))fail('unknown-variable','/seeds/'+i,'A search seed must name a declared node.');
  if(type(s.query,new Map(),'/seeds/'+i+'/query').type!=='text')fail('type-mismatch','/seeds/'+i,'A text seed requires a bound text value.');
 }
 const aggregate=q.return.some(c=>c.expression.kind==='aggregate');const names=new Set<string>();
 const grouped=new Set((q.groupBy??[]).map(v=>{type(v,vars,'/groupBy');return contentHash(v);}));
 const columns=q.return.map((c,i):BindingColumn=>{
  const path='/return/'+i; if(names.has(c.as))fail('invalid-query',path,'Return aliases must be unique.');names.add(c.as);
  let t:ValueType;
  if(c.expression.kind==='aggregate'){
   const a:QueryAggregate=c.expression;
   t=a.op==='countRows'?{type:'number'}:type(a.value,vars,path);
   if(a.op==='countDistinct')t={type:'number'};
   else if(a.op!=='countRows'&&!['number','quantity'].includes(t.type))fail('type-mismatch',path,'Numeric aggregates require declared numeric fields or quantities.');
  }else{
   t=type(c.expression,vars,path);
   if((aggregate||q.groupBy)&&!grouped.has(contentHash(c.expression)))fail('invalid-query',path,'Every nonaggregate return value must be grouped.');
  }
  if(['list','source'].includes(t.type))fail('type-mismatch',path,'Return scalar values, typed references or citations.');
  const ct=t.type==='identity'||t.type==='null'?'text':t.type;
  return {id:c.as,label:c.label??c.as,type:ct as BindingColumn['type'],nullable:true,...(t.unit?{unit:t.unit}:{})};
 });
 for(const [i,o] of (q.orderBy??[]).entries())if(!names.has(o.column))fail('invalid-field','/orderBy/'+i,'Sort by a returned column.',[...names]);
 // Cursor position is not part of the logical query; all other parameters are.
 const identity=structuredClone(q);identity.page={size:identity.page?.size??catalog.defaults.pageSize};
 return {query:q,variables:vars,columns,aggregate,hash:contentHash(identity)};
}
