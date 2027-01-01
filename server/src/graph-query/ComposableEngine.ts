import {createHmac,randomBytes,timingSafeEqual} from 'node:crypto';
import {currentReadActor} from '../security/SourceReadService.js';
import type {Validator} from '../validation/types.js';
import {contentHash} from '../revisions/RecordRevisionService.js';
import {COMPOSABLE_BASE,ComposableError,type ComposableCatalog} from './ComposableCatalog.js';
import {compileComposable} from './GraphValidation.js';
import type {ComposablePlan} from './ComposablePlan.js';
import {ComposableBudget} from './ComposableBudget.js';
import {explainQuery} from './QueryExplanation.js';
import {bindingKey,referenceCell,type BindingView,type BindingNode,type BoundSelector,type BindingEdge} from './ComposableView.js';
import type {BindingCell,BindingProof,BindingRow,ComposableGraphResult,ComposableQueryError,QueryValue,QueryCondition,QueryPattern,QueryAggregate,QueryGap} from './composableTypes.js';
export interface ComposableDeps {catalog:ComposableCatalog;validator:Validator;open(plan:ComposablePlan,budget:ComposableBudget):Promise<BindingView>}
interface Binding {nodes:Map<string,BindingNode|null>;proofs:Map<string,BindingProof>;missing?:'unavailable'}
type NullCell=Extract<BindingCell,{type:'null'}>;
const nil=(reason:NullCell['reason']='unbound'):NullCell=>({type:'null',reason});
const valueData=(v:BindingCell):unknown=>v.type==='null'?null:v.type==='datetime'?new Date(v.value).toISOString():v.type==='quantity'?{value:v.value,unit:v.unit}:v.value;
const identities=(v:BindingCell,expression?:QueryValue):unknown=>v.type==='reference'&&expression?.kind==='reference'&&expression.equality==='identity'?{id:v.value.id,kind:v.value.kind}:valueData(v);
/** Per-engine cursor secret. Restart invalidates cursors instead of reusing a
 * result across incompatible permission/source generations. */
export class ComposableEngine {
 private readonly cursorSecret=randomBytes(32);
 constructor(private readonly deps:ComposableDeps){}
 async execute(input:unknown,signal?:AbortSignal,trace?:(proofs:BindingProof[])=>void):Promise<ComposableGraphResult|ComposableQueryError>{
  try{
   if(!this.deps.catalog.admission.execute)throw new ComposableError('version-not-admitted','Version-2 query execution is not admitted.','none');
   const plan=compileComposable(input,this.deps.catalog,this.deps.validator),budget=new ComposableBudget(this.deps.catalog.limits,signal);
   return await budget.wait(async()=>{
    const actor=currentReadActor();const view=await this.deps.open(plan,budget);budget.check();
    if(!view.actorId||actor&&view.actorId!==actor.userId)throw new ComposableError('unauthenticated','The source view does not belong to the current read actor.','none');
    await view.assertCurrent();
    const session=new Execution(this.deps,plan,view,budget,this.cursorSecret);
    const result=await session.run();budget.check();await view.assertCurrent();
    const checked=this.deps.validator.validate(result,COMPOSABLE_BASE+'composable-graph-result.schema.yaml');
    if(!checked.valid)throw new Error('Invalid composable result: '+JSON.stringify(checked.errors));
    if(trace){
     const consulted=[...new Map([...(view.consultedProofs?.()??[]),...result.proofs].map(p=>[p.id,p])).values()];
     if(consulted.length>this.deps.catalog.limits.maxProofs)throw new ComposableError('budget-exceeded','The consulted source set exceeds its evidence budget.','narrow-scope');
     trace(consulted);
    }
    return result;
   });
  }catch(error){
   if(error instanceof ComposableError)return error.result();
   const status=(error as {status?:number}).status;
   if(status===401)return new ComposableError('unauthenticated','An authenticated read actor is required.','none').result();
   if(status===422)return new ComposableError('budget-exceeded','The authorized read budget was exceeded; no absence is established.','narrow-scope').result();
   if(status===503||status===404)return new ComposableError('source-unavailable','Source view unavailable; refresh before establishing a result.','refresh').result();
   throw error;
  }
 }
}
class Execution {
 private readonly gaps:QueryGap[]=[];private evaluated=0;
 constructor(private deps:ComposableDeps,private plan:ComposablePlan,private view:BindingView,private budget:ComposableBudget,private secret:Buffer){}
 private coverage(){const c=this.view.coverage();return {complete:c.complete&&!this.gaps.length,gaps:[...c.gaps,...this.gaps]};}
 private gap(){if(!this.gaps.length)this.gaps.push({code:'source-unavailable',message:'Some selected values are unavailable; no absence or exact aggregate is established.'});}
 private attach(b:Binding,name:string,node:BindingNode|null):Binding|null {
  if(node&&this.view.seedMatches&&!this.view.seedMatches(name,node))return null;
  if(b.nodes.has(name)){const before=b.nodes.get(name);return before&&node&&bindingKey(before)===bindingKey(node)?b:null;}
  return {...b,nodes:new Map([...b.nodes,[name,node]]),proofs:new Map([...b.proofs,...(node?.proofs??[]).map(p=>[p.id,p] as const)])};
 }
 private cell(v:QueryValue,b:Binding):BindingCell {
  this.budget.charge('field');
  if(v.kind==='literal')return v.value===null?nil('not-recorded'):{type:typeof v.value==='string'?'text':typeof v.value==='number'?'number':'boolean',value:v.value} as BindingCell;
  if(v.kind==='param'){
   const p=this.plan.query.parameters![v.name]!;
   if(p.type==='source'||p.type==='list')throw new ComposableError('type-mismatch','This value is not a scalar cell.');
   return {type:p.type==='identity'?'text':p.type,value:p.value,...(p.type==='quantity'?{unit:p.unit}:{})} as BindingCell;
  }
  if(v.kind==='list')throw new ComposableError('type-mismatch','A list is only available to a membership predicate.');
  const node=b.nodes.get(v.node);if(!node)return nil(b.missing??'unbound');
  if(v.kind==='reference')return referenceCell(node);
  if(v.kind==='passages'){if(!node.passages){this.gap();return nil('unavailable');}return node.passages;}
  const field=this.deps.catalog.nodes.find(k=>k.id===node.kind)!.fields.find(f=>f.id===v.field)!;
  const c=node.fields[v.field]??nil('not-recorded');
  if(c.type==='text'&&Buffer.byteLength(c.value)>this.deps.catalog.limits.maxResultBytes)throw new ComposableError('budget-exceeded','A selected scalar exceeds the configured result budget.','narrow-scope');
  if(c.type==='null'){if(c.reason==='unavailable')this.gap();return c;}
  if(!this.deps.validator.validate(c,COMPOSABLE_BASE+'composable-graph-result.schema.yaml#/$defs/cell').valid)throw new ComposableError('source-unavailable','The source field does not satisfy its typed cell contract.','none');
  const expected=field.unit?'quantity':field.type==='identity'?'text':field.type;
  if(c.type!==expected||field.unit&&(c.type!=='quantity'||c.unit!==field.unit))throw new ComposableError('source-unavailable','The source field does not satisfy its declared type and unit.','none');
  return c;
 }
 private selector(selector:NonNullable<QueryPattern['nodes'][number]['selector']>,b:Binding):BoundSelector{
  if(selector.mode==='exact'){
   const v=selector.source;if(v.kind!=='param'||this.plan.query.parameters?.[v.name]?.type!=='source')throw new ComposableError('type-mismatch','An exact selector requires a source parameter.');
   const p=this.plan.query.parameters[v.name]!;return {mode:'exact',value:(p as Extract<typeof p,{type:'source'}>).value};
  }
  const c=this.cell(selector.mode==='identity'?selector.id:selector.action,b);
  if(c.type==='null')throw new ComposableError('source-unavailable','The selector is unbound.','none');
  const value=c.type==='reference'?c.value.id:c.type==='text'?c.value:undefined;
  if(!value)throw new ComposableError('type-mismatch','The selector requires an identity.');
  return {mode:selector.mode,value};
 }
 private async matchesSelector(node:BindingNode,selector:NonNullable<QueryPattern['nodes'][number]['selector']>,b:Binding):Promise<boolean>{
  const s=this.selector(selector,b);if(s.mode==='identity')return s.value===node.id;if(s.mode==='exact')return contentHash(s.value)===contentHash(node.source);
  for await(const candidate of this.view.candidates(node.kind,s)){this.budget.charge('candidate');if(bindingKey(candidate)===bindingKey(node))return true;}return false;
 }
 private async test(c:QueryCondition,b:Binding):Promise<boolean|null>{
  await this.budget.yield();
  if('args' in c){const values=[];for(const a of c.args)values.push(await this.test(a,b));return c.op==='and'?values.includes(false)?false:values.includes(null)?null:true:values.includes(true)?true:values.includes(null)?null:false;}
  if('arg' in c){const value=await this.test(c.arg,b);return value===null?null:!value;}
  if('match' in c){
   // A positive witness is sufficient; negative existence requires coverage.
   const rows=await this.pattern(c.match,[b],true);const exists=rows.length>0;
   if(!exists&&!this.coverage().complete)return null;return c.op==='exists'?exists:!exists;
  }
  if('value' in c){const n=this.cell(c.value,b);if(n.type==='null'&&n.reason==='unavailable')return null;return c.op==='isNull'?n.type==='null':n.type!=='null';}
  const a=this.cell(c.left,b);if(a.type==='null')return null;
  if(c.op==='in'||c.op==='notIn'){
   const items=c.right.kind==='list'?c.right.items:c.right.kind==='param'?this.plan.query.parameters?.[c.right.name]?.value:undefined;
   if(!Array.isArray(items))return null;
   const match=items.some(v=>contentHash(v)===contentHash(valueData(a)));if(!match&&items.includes(null))return null;
   return c.op==='in'?match:!match;
  }
  const d=this.cell(c.right,b);if(d.type==='null')return null;
  const left=a.type==='reference'&&c.left.kind==='reference'&&c.left.equality==='identity'&&d.type==='text'?a.value.id:identities(a,c.left);
  const right=d.type==='reference'&&c.right.kind==='reference'&&c.right.equality==='identity'&&a.type==='text'?d.value.id:identities(d,c.right),eq=contentHash(left)===contentHash(right);
  if(c.op==='eq')return eq;if(c.op==='ne')return !eq;
  if(c.op==='contains')return typeof left==='string'&&typeof right==='string'&&left.includes(right);
  const scalar=(v:BindingCell):string|number|boolean|null=>v.type==='datetime'?Date.parse(v.value):v.type==='quantity'?v.value:v.type==='number'||v.type==='text'||v.type==='boolean'?v.value:null;
  const x=scalar(a),y=scalar(d);if(x===null||y===null)return null;
  return c.op==='gt'?x>y:c.op==='gte'?x>=y:c.op==='lt'?x<y:x<=y;
 }
 private ready(c:QueryCondition,b:Binding):boolean{
  if('match' in c)return false;if('args' in c)return c.args.every(a=>this.ready(a,b));if('arg' in c)return this.ready(c.arg,b);
  const ready=(v:QueryValue)=>!('node' in v)||b.nodes.has(v.node);
  return 'value' in c?ready(c.value):ready(c.left)&&ready(c.right);
 }
 private async early(c:QueryCondition|undefined,b:Binding):Promise<boolean>{
  if(!c)return true;if(c.op==='and'&&'args' in c){for(const a of c.args)if(!await this.early(a,b))return false;return true;}
  return !this.ready(c,b)||await this.test(c,b)===true;
 }
 private async *paths(start:BindingNode,edge:QueryPattern['edges'][number],direction:'out'|'in'):AsyncIterable<{node:BindingNode;edges:BindingEdge[]}>{
  const min=edge.length?.min??this.deps.catalog.defaults.pathMin,max=edge.length?.max??this.deps.catalog.defaults.pathMax;
  const walk=async function*(self:Execution,node:BindingNode,trail:BindingEdge[],seen:Set<string>):AsyncIterable<{node:BindingNode;edges:BindingEdge[]}>{
   await self.budget.yield();if(trail.length>=min)yield {node,edges:trail};if(trail.length===max)return;
   for await(const next of self.view.adjacent(node,edge.via,direction)){
    self.budget.charge('candidate');const target=direction==='out'?next.to:next.from,key=bindingKey(target);if(seen.has(key))continue;
    yield*walk(self,target,[...trail,next],new Set([...seen,key]));
   }
  };
  yield*walk(this,start,[],new Set([bindingKey(start)]));
 }
 private async pattern(p:QueryPattern,initial:Binding[],firstOnly=false):Promise<Binding[]>{
  const output:Binding[]=[];
  const all=new Set([...p.nodes.map(n=>n.as),...p.edges.flatMap(e=>[e.from,e.to])]);
  const visit=async(b:Binding,pending:QueryPattern['edges']):Promise<void>=>{
   await this.budget.yield();if(firstOnly&&output.length)return;
   if(!await this.early(p.where,b))return;
   // Edge expansion is an indexed join from an already-bound endpoint.
   const edge=pending.find(e=>(b.nodes.has(e.from)||b.nodes.has(e.to))&&Object.values(e.qualifiers??{}).every(v=>!('node' in v)||b.nodes.has(v.node)||v.node===e.from||v.node===e.to));
   if(edge){
    const outward=b.nodes.has(edge.from),start=b.nodes.get(outward?edge.from:edge.to);if(!start)return;
    const alias=outward?edge.to:edge.from,kind=p.nodes.find(n=>n.as===alias)?.kind??this.plan.variables.get(alias)?.kind;
    for await(const path of this.paths(start,edge,outward?'out':'in')){
     if(kind&&path.node.kind!==kind)continue;
     let next=this.attach(b,alias,path.node);if(!next)continue;
     let good=true;for(const step of path.edges){
      for(const [name,v] of Object.entries(edge.qualifiers??{})){
       const actual=step.qualifiers?.[name],expected=this.cell(v,next);if(!actual||expected.type==='null'||contentHash(identities(actual,v))!==contentHash(identities(expected,v)))good=false;
      }
     }
     if(!good)continue;
     next={...next,proofs:new Map([...next.proofs,...path.edges.flatMap(e=>e.proofs.map(p=>[p.id,p] as const))])};
     const declaration=p.nodes.find(n=>n.as===alias);
     if(declaration?.selector&&!await this.matchesSelector(path.node,declaration.selector,next))continue;
     await visit(next,pending.filter(e=>e!==edge));if(firstOnly&&output.length)return;
    }
    return;
   }
   const unbound=p.nodes.filter(n=>!b.nodes.has(n.as)).map(n=>({n,selector:n.selector?this.selector(n.selector,b):undefined}));
   unbound.sort((a,d)=>this.view.estimate(a.n.kind,a.selector)-this.view.estimate(d.n.kind,d.selector)||a.n.as.localeCompare(d.n.as));
   if(unbound.length){
    const {n,selector}=unbound[0]!;
    for await(const node of this.view.candidates(n.kind,selector)){
     this.budget.charge('candidate');const next=this.attach(b,n.as,node);if(next)await visit(next,pending);if(firstOnly&&output.length)return;
    }return;
   }
   if([...all].some(n=>!b.nodes.has(n)))return;
   if(p.where&&await this.test(p.where,b)!==true)return;
   output.push(b);this.budget.bindings(output.length);
  };
  for(const b of initial){
   let valid=true;for(const n of p.nodes)if(n.selector&&b.nodes.has(n.as)){
    const fact=b.nodes.get(n.as);if(!fact||!await this.matchesSelector(fact,n.selector,b))valid=false;
   }
   if(valid)await visit(b,p.edges);if(firstOnly&&output.length)break;
  }return output;
 }
 private aggregate(a:QueryAggregate,rows:Binding[]):BindingCell{
  if(!this.coverage().complete)return nil('unavailable');
  if(a.op==='countRows')return {type:'number',value:rows.length};
  const values=rows.map(b=>this.cell(a.value,b));
  if(!this.coverage().complete)return nil('unavailable');
  if(a.op==='countDistinct')return {type:'number',value:new Set(values.filter(c=>c.type!=='null').map(c=>contentHash(identities(c,a.value)))).size};
  if(!values.length||values.some(c=>c.type==='null'))return nil(values.length?'unavailable':'not-recorded');
  const numbers=values.map(c=>c.type==='number'||c.type==='quantity'?c.value:NaN);
  const n=numbers.length,mean=numbers.reduce((s,v)=>s+v,0)/n;
  if(a.op==='stddev'&&n<2)return nil('not-recorded');
  let value:number;
  switch(a.op){case 'sum':value=numbers.reduce((s,v)=>s+v,0);break;case 'mean':value=mean;break;case 'median':{const sorted=[...numbers].sort((a,b)=>a-b);value=n%2?sorted[(n-1)/2]!:(sorted[n/2-1]!+sorted[n/2]!)/2;break;}case 'min':value=Math.min(...numbers);break;case 'max':value=Math.max(...numbers);break;default:value=Math.sqrt(numbers.reduce((s,v)=>s+(v-mean)**2,0)/(n-1));}
  if(!Number.isFinite(value))throw new ComposableError('type-mismatch','The aggregate is outside the finite numeric range.');
  const first=values[0]!;return first.type==='quantity'?{type:'quantity',value,unit:first.unit}:{type:'number',value};
 }
 private cursor(payload:unknown){const data=Buffer.from(JSON.stringify(payload)).toString('base64url');return data+'.'+createHmac('sha256',this.secret).update(data).digest('base64url');}
 private position(token:string|undefined,binding:string):number{
  if(!token)return 0;
  try{const [data,signature]=token.split('.');if(!data||!signature)throw 0;const expected=createHmac('sha256',this.secret).update(data).digest(),actual=Buffer.from(signature,'base64url');if(expected.length!==actual.length||!timingSafeEqual(expected,actual))throw 0;const p=JSON.parse(Buffer.from(data,'base64url').toString());if(p.binding!==binding||!Number.isSafeInteger(p.offset)||p.offset<0)throw 0;return p.offset;}catch{throw new ComposableError('invalid-query','This continuation is unavailable for the current query, actor, permissions or source generation.','refresh');}
 }
 async run():Promise<ComposableGraphResult>{
  const q=this.plan.query;
  if(q.seeds?.length&&!this.view.seedMatches)throw new ComposableError('source-unavailable','Text-seed composition requires the qualified source adapter.','none');
  let rows=await this.pattern(q.match,[{nodes:new Map(),proofs:new Map()}]);
  for(const p of q.optional??[]){
   const next:Binding[]=[];
   for(const b of rows){
    const matches=await this.pattern(p,[b]);
    if(matches.length)next.push(...matches);else{
     const nodes=new Map(b.nodes);for(const n of p.nodes)if(!nodes.has(n.as))nodes.set(n.as,null);
     next.push({...b,nodes,...(!this.coverage().complete?{missing:'unavailable' as const}:{})});
    }
    this.budget.bindings(next.length);
   }rows=next;
  }
  if(q.where){const filtered=[];for(const row of rows)if(await this.test(q.where,row)===true)filtered.push(row);rows=filtered;}
  this.evaluated=rows.length;
  const groups=new Map<string,Binding[]>();
  if(this.plan.aggregate||q.groupBy){for(const row of rows){const key=contentHash((q.groupBy??[]).map(v=>identities(this.cell(v,row),v)));const group=groups.get(key)??[];group.push(row);groups.set(key,group);}if(this.plan.aggregate&&!q.groupBy&&!groups.size)groups.set('empty',[]);}
  else rows.forEach((r,i)=>groups.set(String(i),[r]));
  const projected:Array<{row:BindingRow;proofs:BindingProof[];distinctKey:string}>=[];
  for(const group of groups.values()){
   await this.budget.yield();const values:Record<string,BindingCell>={},keys:unknown[]=[];
   for(const col of q.return){const v=col.expression.kind==='aggregate'?this.aggregate(col.expression,group):group[0]?this.cell(col.expression,group[0]):nil('unbound');values[col.as]=v;keys.push(identities(v,col.expression.kind==='aggregate'?undefined:col.expression));}
   if(Buffer.byteLength(JSON.stringify(values))>this.deps.catalog.limits.maxResultBytes)throw new ComposableError('budget-exceeded','A returned row exceeds the configured byte budget.','narrow-scope');
   const proofs=[...new Map(group.flatMap(r=>[...r.proofs])).values()].sort((a,b)=>a.id.localeCompare(b.id));
   const distinctKey=contentHash(keys),key=contentHash({distinctKey,bindings:group.map(b=>[...b.nodes].map(([alias,n])=>[alias,n?bindingKey(n):null])).sort(),proofs:proofs.map(p=>p.id)});
   projected.push({row:{key,values,proofIds:proofs.map(p=>p.id)},proofs,distinctKey});
  }
  const distinct=new Map<string,typeof projected[number]>();
  if(q.distinct)for(const p of [...projected].sort((a,b)=>a.row.key.localeCompare(b.row.key))){p.row.key=p.distinctKey;const prior=distinct.get(p.distinctKey);if(!prior)distinct.set(p.distinctKey,p);else{prior.proofs=[...new Map([...prior.proofs,...p.proofs].map(p=>[p.id,p])).values()].sort((a,b)=>a.id.localeCompare(b.id));prior.row.proofIds=prior.proofs.map(p=>p.id);prior.row.key=prior.distinctKey;}}
  const output=q.distinct?[...distinct.values()]:projected;
  output.sort((a,b)=>{
   this.budget.charge();for(const order of q.orderBy??[]){const x=a.row.values[order.column]!,y=b.row.values[order.column]!;if(x.type==='null'||y.type==='null'){if(x.type===y.type)continue;return (x.type==='null'?-1:1)*(order.nulls==='first'?1:-1);}
    const scalar=(v:BindingCell)=>v.type==='reference'?v.value.id:v.type==='datetime'?Date.parse(v.value):v.type==='quantity'?v.value:v.type==='null'?'':v.type==='citations'?contentHash(v.value):v.value;
    const xv=scalar(x),yv=scalar(y);if(xv<yv)return order.direction==='asc'?-1:1;if(xv>yv)return order.direction==='asc'?1:-1;
   }return a.row.key.localeCompare(b.row.key);
  });
  const snapshot={...this.view.snapshot,queryHash:this.plan.hash},binding=contentHash({snapshot,actor:this.view.actorId});
  const start=this.position(q.page?.cursor,binding),size=Math.min(q.page?.size??this.deps.catalog.defaults.pageSize,this.deps.catalog.limits.maxRows),selected=output.slice(start,start+size);
  const coverage=this.coverage(),base={queryVersion:2 as const,resultType:'bindings' as const,queryId:this.plan.hash,columns:this.plan.columns,rows:selected.map(r=>r.row),proofs:[...new Map(selected.flatMap(r=>r.proofs.map(p=>[p.id,p] as const))).values()],snapshot,...(start+size<output.length?{nextCursor:this.cursor({binding,offset:start+size})}:{})};
  if(base.proofs.length>this.deps.catalog.limits.maxProofs||base.rows.some(r=>r.proofIds.length>this.deps.catalog.limits.maxProofsPerRow))throw new ComposableError('budget-exceeded','The complete evidence exceeds the configured result budget; narrow the scope.','narrow-scope');
  const uncertainCount=this.plan.aggregate||Boolean(q.groupBy)||Boolean(q.distinct&&output.some(r=>Object.values(r.row.values).some(v=>v.type==='null'&&v.reason==='unavailable')));
  const result:ComposableGraphResult=coverage.complete?{...base,coverage:{state:'complete',scope:'authorized-only',evaluatedBindings:this.evaluated,count:{kind:'exact',value:output.length},gaps:[]}}:{...base,coverage:{state:'partial',scope:'authorized-only',evaluatedBindings:this.evaluated,count:uncertainCount?{kind:'unknown'}:{kind:'lower-bound',value:output.length},gaps:coverage.gaps.length?coverage.gaps:[{code:'incomplete-coverage',message:'The authorized source view is incomplete.'}]}};
  if(q.explain)result.interpretation=explainQuery(q);
  if(Buffer.byteLength(JSON.stringify(result))>this.deps.catalog.limits.maxResultBytes)throw new ComposableError('budget-exceeded','The result exceeds the configured byte budget; select fewer columns or rows.','narrow-scope');
  return result;
 }
}
