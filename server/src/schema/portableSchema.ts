import type {AppContext} from '../server.js';

/** Package an installed schema for a model tool without fetching external
 * documents. References keep their semantics, including recursion and siblings.
 * The returned $defs belong at the tool parameter root, not inside a property. */
export function portableSchema(ctx:Pick<AppContext,'validator'>,refs:string[]):Record<string,any> {
 const definitions:Record<string,unknown>={},names=new Map<string,string>();
 const lookup=(ref:string):string=>{
  if(ref.endsWith('#'))ref=ref.slice(0,-1);
  const previous=names.get(ref);if(previous)return '#/$defs/'+previous;
  let schema=ctx.validator.getSchema(ref)?.schema;
  const [documentId,fragment]=ref.split('#');let base=documentId!;
  // A pointer can enter a subschema beneath a nested $id. Recover its ancestor
  // resource scope before rewriting refs in that target subschema.
  if(fragment?.startsWith('/')){
   let parent:unknown=ctx.validator.getSchema(documentId!)?.schema;
   for(const part of decodeURIComponent(fragment).slice(1).split('/')){
    if(!parent||typeof parent!=='object'||Array.isArray(parent)){parent=undefined;break;}
    const node=parent as Record<string,unknown>;
    if(typeof node.$id==='string')base=new URL(node.$id,base).href;
    parent=node[part.replace(/~1/g,'/').replace(/~0/g,'~')];
   }
   // Ajv may return a dereferenced compiled function for a pure $ref alias.
   // Its .schema then belongs to the destination document, so rewriting it
   // under the alias document would change the meaning of relative refs.
   // Read the original pointer node instead, preserving each reference hop.
   schema=parent as typeof schema;
  }
  if(schema===undefined)throw new Error('Proposal schema is not registered: '+ref);
  const name='native'+names.size;names.set(ref,name);
  definitions[name]=walk(schema,base);
  return '#/$defs/'+name;
 };
 const maps=new Set(['properties','patternProperties','$defs','definitions','dependentSchemas']);
 const arrays=new Set(['allOf','anyOf','oneOf','prefixItems']);
 const children=new Set(['items','additionalItems','contains','additionalProperties','unevaluatedProperties','unevaluatedItems','propertyNames','not','if','then','else','contentSchema']);
 function walk(value:any,base:string):any {
  if(typeof value==='boolean')return value;
  if(!value||typeof value!=='object'||Array.isArray(value))throw new Error('Invalid installed proposal schema.');
  if(value.$dynamicRef||value.$recursiveRef)throw new Error('Dynamic schema references are not supported by native proposal tools.');
  const scope=typeof value.$id==='string'?new URL(value.$id,base).href:base,result:Record<string,unknown>={};
  for(const [key,item]of Object.entries(value)){
   if(['$id','$schema','$anchor','$dynamicAnchor'].includes(key))continue;
   if(key==='$ref'){result[key]=lookup(new URL(String(item),scope).href);continue;}
   if(maps.has(key)){result[key]=Object.fromEntries(Object.entries(item as object).map(([name,schema])=>[name,walk(schema,scope)]));continue;}
   if(arrays.has(key)){result[key]=(item as unknown[]).map(schema=>walk(schema,scope));continue;}
   if(children.has(key)){result[key]=Array.isArray(item)?item.map(schema=>walk(schema,scope)):walk(item,scope);continue;}
   if(key==='dependencies'){result[key]=Object.fromEntries(Object.entries(item as object).map(([name,schema])=>[name,Array.isArray(schema)?schema:walk(schema,scope)]));continue;}
   // const, enum, defaults and annotations are data, even when they contain $ref.
   result[key]=structuredClone(item);
  }
  return result;
 }
 const variants=refs.map(ref=>({$ref:lookup(ref)}));
 return {$defs:definitions,anyOf:variants};
}
