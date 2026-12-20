import {createHash} from 'node:crypto';

/** The single read-only field projection shared by every discovery surface: the
 * chat/planner section read, the MCP catalogue tool and the composition planner
 * all ask for declared sections and receive only those fields. Nothing here
 * reads records, resolves an actor or authorizes an action. */
export function projectFields(component: unknown, path: string): unknown {
 return path
  .split('.')
  .reduce<unknown>((value, key) => (value && typeof value === 'object' ? (value as Record<string, unknown>)[key] : undefined), component);
}

/** Project selected components to declared dotted field paths. Each entry keeps
 * its canonical ID and a revision of exactly the fields it was given, so a
 * caller can prove which sections it read without receiving a full contract. */
export function projectComponents(
 components: readonly {id:string}[],
 ids: readonly string[],
 paths: readonly string[],
): Array<Record<string, unknown>> {
 return ids.map(id=>{
  const component=components.find(c=>c.id===id);
  if(!component)return {id,error:'No registered component.'};
  const fields=Object.fromEntries(paths.map(path=>[path,projectFields(component,path)]));
  return {...fields,id:component.id,revision:hash(fields)};
 });
}

export function hash(value: unknown): string {
 return createHash('sha256').update(JSON.stringify(value)).digest('hex').slice(0,16);
}

/** Reduce the authoritative catalogue to what a planner model request may carry:
 * one entry per registered component, the declared planning sections for the
 * server-selected candidates, and only the compact index fields for everything
 * else. Compiler validation keeps using the full catalogue. */
export function projectForPlanning(
 catalogue: {components: ReadonlyArray<{id:string}>; composition: unknown},
 candidateIds: readonly string[],
 policy: {indexFields: readonly string[]; sections: Readonly<Record<string, readonly string[]>>; planning: readonly string[]},
): {version:1; composition:unknown; components:Array<Record<string,unknown>>} {
 const selected=new Set(candidateIds), fields=policy.planning.flatMap(section=>policy.sections[section]??[]);
 return {
  version:1,
  composition:catalogue.composition,
  components:catalogue.components.map(component=>selected.has(component.id)
   ?{...Object.fromEntries([...new Set(fields)].map(path=>[path,projectFields(component,path)])),id:component.id,revision:hash(Object.fromEntries([...new Set(fields)].map(path=>[path,projectFields(component,path)])))}
   :Object.fromEntries(policy.indexFields.map(path=>[path,projectFields(component,path)]))),
 };
}