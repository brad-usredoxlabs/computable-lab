import {contentHash} from '../revisions/RecordRevisionService.js';
import type {ComposableGraphQuery,QueryCondition,QueryPattern,QueryValue} from './composableTypes.js';
import type {QuestionRequest} from './questionTypes.js';
import {QuestionRefusal,type QuestionMeaning,type Obligation} from './QuestionSemantics.js';
const refuse=():never=>{throw new QuestionRefusal('unsupported','meaning-not-preserved','The proposed query does not preserve every requested clause. No broader or weaker query was executed.');};
const walk=(value:unknown,visit:(v:Record<string,any>)=>void)=>{if(!value||typeof value!=='object')return;if(!Array.isArray(value))visit(value as Record<string,any>);for(const child of Object.values(value))walk(child,visit);};
/** Independent semantic obligations, not the model's own coverage assertion.
 * Syntax/compiler repair cannot turn a missing clause into a ready plan. */
export function assertQuestionFidelity(q:ComposableGraphQuery,meaning:QuestionMeaning,request:QuestionRequest){
 const obs=meaning.obligations,aliases=new Map<string,string>();walk(q,v=>{if(Array.isArray(v.nodes))for(const n of v.nodes){if([...aliases].some(([as,kind])=>kind===n.kind&&as!==n.as))refuse();aliases.set(n.as,n.kind);}if(Array.isArray(v.edges))for(const e of v.edges)if(e.qualifiers&&Object.keys(e.qualifiers).length||e.length&&(e.length.min!==1||e.length.max!==1))refuse();});
 const value=(v:QueryValue|undefined):any=>{if(!v)return undefined;if(v.kind==='literal')return v.value;if(v.kind==='param'){const p=q.parameters?.[v.name];return p?.type==='quantity'?{value:p.value,unit:p.unit}:p?.value;}return undefined;};
 const positive=obs.filter(o=>o.category!=='negative'&&o.category!=='optional'),requiredKinds=new Set(positive.flatMap(o=>[...(o.kind?[o.kind]:[]),...(o.groupKind?[o.groupKind]:[])]));
 const rootAllowed=new Set([...requiredKinds,...positive.flatMap(o=>o.connectorKinds??[])]),allAllowed=new Set([...rootAllowed,...obs.flatMap(o=>[...(o.kind?[o.kind]:[]),...(o.connectorKinds??[])])]);
 if([...requiredKinds].some(k=>!q.match.nodes.some(n=>n.kind===k))||q.match.nodes.some(n=>!rootAllowed.has(n.kind))||[...aliases.values()].some(k=>!allAllowed.has(k)))refuse();
 const rootRelations=new Set(positive.flatMap(o=>[...(o.relation?[o.relation]:[]),...(o.connectorRelations??[])]));
 if(q.match.edges.some(e=>!rootRelations.has(e.via)))refuse();
 for(const o of obs.filter(o=>o.category==='relation'))if(!q.match.edges.some(e=>e.via===o.relation))refuse();
 const required:QueryCondition[]=[],negative:QueryPattern[]=[];
 const conditions=(c:QueryCondition|undefined)=>{if(!c)return;if(c.op==='and'){for(const a of c.args)conditions(a);}else if(c.op==='notExists')negative.push(c.match);else if(['or','not','exists'].includes(c.op))refuse();else required.push(c);};
 conditions(q.match.where);conditions(q.where);
 const expected:Array<{kind:string;field?:string;op:string;value:unknown;identity?:boolean}>=[];
 for(const o of obs){
  if(o.category==='field')expected.push({kind:o.kind!,field:o.field!,op:'eq',value:o.value});
  if(o.category==='quantity')expected.push({kind:o.kind!,field:o.field!,op:o.operator!,value:{value:o.number,unit:o.unit}});
  if(o.category==='time')expected.push({kind:o.kind!,field:o.field!,op:'gte',value:o.from},{kind:o.kind!,field:o.field!,op:'lt',value:o.to});
 }
 const same=(a:unknown,b:unknown)=>contentHash(a)===contentHash(b);
 const checks=required.map(c=>{
  if(!('left' in c)||c.left.kind!=='field'&&c.left.kind!=='reference')return refuse();
  const left=c.left,kind=aliases.get(left.node)!;
  if(left.kind==='reference'){
   const found=obs.find(o=>o.category==='entity'&&o.kind===kind&&o.id===value(c.right));if(!found||c.op!=='eq'||left.equality!=='identity')return refuse();return {entity:found};
  }
  const found=expected.find(e=>e.kind===kind&&e.field===left.field&&e.op===c.op&&same(e.value,value(c.right)));if(!found)return refuse();return {field:found};
 });
 if(expected.some(e=>!checks.some(c=>'field' in c&&c.field===e)))refuse();
 for(const o of obs.filter(o=>o.category==='entity')){
  if(!checks.some(c=>'entity' in c&&c.entity===o)&&!q.match.nodes.some(n=>n.kind===o.kind&&n.selector?.mode==='identity'&&value(n.selector.id)===o.id))refuse();
 }
 const negatives=obs.filter(o=>o.category==='negative');
 const negativeMatches=(p:QueryPattern,o:Obligation)=>p.nodes.some(n=>n.kind===o.kind)&&p.edges.some(e=>e.via===o.relation)&&p.edges.every(e=>e.via===o.relation||o.connectorRelations?.includes(e.via))&&!p.where;
 if(negative.some(p=>!negatives.some(o=>negativeMatches(p,o)))||negatives.some(o=>!negative.some(p=>negativeMatches(p,o))))refuse();
 const optionals=obs.filter(o=>o.category==='optional');
 if(q.optional?.length&&!meaning.optional)refuse();
 // Optional branches are admitted only for relationships explicitly present in
 // the request; they cannot replace required kinds or filters.
 if(q.optional?.some(p=>!optionals.some(o=>negativeMatches(p,o)))||optionals.some(o=>!q.optional?.some(p=>negativeMatches(p,o))))refuse();
 const seeds=obs.filter(o=>o.category==='seed');
 if(q.seeds?.some(s=>s.adapterIds?.length))refuse();
 if((q.seeds??[]).some(s=>!seeds.some(o=>aliases.get(s.node)===o.kind&&value(s.query)===o.search))||seeds.some(o=>!q.seeds?.some(s=>aliases.get(s.node)===o.kind&&value(s.query)===o.search)))refuse();
 const aggregates=obs.filter(o=>o.category==='aggregate');
 const projected=q.return.flatMap(c=>c.expression.kind==='aggregate'?[]:['node' in c.expression?aliases.get(c.expression.node):undefined]);
 if(optionals.some(o=>!projected.includes(o.kind)))refuse();
 if(aggregates.length){
  for(const o of aggregates){if(!q.return.some(c=>c.expression.kind==='aggregate'&&c.expression.op==='countDistinct'&&c.expression.value.kind==='reference'&&c.expression.value.equality==='identity'&&aliases.get(c.expression.value.node)===o.kind)||!q.groupBy?.some(v=>v.kind==='reference'&&v.equality==='identity'&&aliases.get(v.node)===o.groupKind))refuse();}
  if(q.return.some(c=>c.expression.kind==='aggregate'&&c.expression.op!=='countDistinct')||q.groupBy?.length!==aggregates.length)refuse();
 }else if(q.return.some(c=>c.expression.kind==='aggregate')||q.groupBy?.length||q.distinct)refuse();
 for(const k of requiredKinds)if(!projected.includes(k)&&!aggregates.some(o=>o.kind===k))refuse();
 const actions=obs.filter(o=>o.category==='actionVersion');
 if(actions.length){if(q.snapshot?.mode!=='action-bound'||!actions.some(o=>q.snapshot?.mode==='action-bound'&&q.snapshot.actionId===o.id))refuse();}
 else if(q.snapshot&&q.snapshot.mode!=='current'){
  if(!obs.some(o=>o.category==='version')||q.snapshot.mode!=='explicit'||!request.sources||q.snapshot.sources.some(s=>!request.sources!.some(r=>same(s,r))))refuse();
 }
 for(const p of Object.values(q.parameters??{}))if(p.type==='identity'&&!meaning.allowedIds.has(p.value)||p.type==='source'&&!request.sources?.some(s=>same(s,p.value)))refuse();
 for(const o of obs.filter(o=>o.category==='version'))if(!q.match.nodes.some(n=>n.kind===o.kind&&n.selector?.mode==='exact'&&same(value(n.selector.source),o.source)))refuse();
 walk(q,v=>{if(Array.isArray(v.nodes))for(const n of v.nodes)if(n.selector?.mode==='identity'&&!obs.some(o=>o.category==='entity'&&o.kind===n.kind&&o.id===value(n.selector.id)))refuse();});
 walk(q,v=>{if(v.mode==='identity'&&v.id&&typeof value(v.id)==='string'&&!meaning.allowedIds.has(value(v.id)))refuse();if(v.mode==='exact'&&(!obs.some(o=>o.category==='version'&&same(o.source,value(v.source)))||!request.sources?.some(s=>same(s,value(v.source)))))refuse();if(v.mode==='as-used'&&!actions.some(o=>o.id===value(v.action)))refuse();});
 if(!same(q.scope??null,request.scope??null))refuse();
}
