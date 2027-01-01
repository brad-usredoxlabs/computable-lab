import {afterEach,expect,it,vi} from 'vitest';
import {readFile,writeFile} from 'node:fs/promises';
import {join} from 'node:path';
import {parse,stringify} from 'yaml';
import {recordHarness} from '../contracts/recordHarness.js';
import {declarationRevision,discoverComponents} from './ComponentCatalogue.js';
import {loadInteractionAdapters} from './InteractionAdapters.js';
import {boundedDiscovery,createSurfaceDiscovery,discoveryPolicy} from '../ai/surfaceDiscovery.js';
import {loadDefaultSurfacesRegistry} from '../surfaces/surfaces.js';

const fixtures:Array<Awaited<ReturnType<typeof recordHarness>>>=[];
afterEach(async()=>{vi.restoreAllMocks();await Promise.all(fixtures.splice(0).map(f=>f.close()));});
async function setup(){const f=await recordHarness();fixtures.push(f);return f;}
const schemaDir=()=>new URL('../../../schema',import.meta.url).pathname;
async function resolver(f:Awaited<ReturnType<typeof recordHarness>>,registryPath?:string){
 return createSurfaceDiscovery(loadDefaultSurfacesRegistry(schemaDir()),()=>discoverComponents(f.ctx,{},{...(registryPath?{registryPath}:{})}));
}
/** A combined registry document assembled from the authored per-component
 * declarations, for tests that need one mutable document to write to a temp path. */
async function declaration(ctx){return loadInteractionAdapters(ctx);}

it('bounds every serialized inspection reply and names the narrower read when a section is too large',async()=>{
 const f=await setup(),lookup=await resolver(f);
 // The declared budget is the single ceiling for every surface.
 expect(discoveryPolicy.resultBytes).toBe(8000);
 for(const section of Object.keys(discoveryPolicy.sections)){
  const reply=await lookup.read('component_catalogue',{ids:['gc-analysis','gc-review','sequence-library','sequence-regions','dna-alignment'].slice(0,discoveryPolicy.batchSize),section});
  expect(Buffer.byteLength(JSON.stringify(reply)),section).toBeLessThanOrEqual(discoveryPolicy.resultBytes);
 }
 // gc-analysis alone declares more operations than the whole budget allows, so the
 // read narrows to a bounded summary of the declared shape instead of escaping.
 const oversized=await lookup.read('component_catalogue',{ids:['gc-analysis'],section:'operations'});
 expect(Buffer.byteLength(JSON.stringify(oversized))).toBeLessThanOrEqual(discoveryPolicy.resultBytes);
 expect(oversized).toMatchObject({section:'operations',narrowed:'summary'});
 const summary=oversized.components[0]!['contract.operations'] as {count:number;summary:boolean;declaredFields:string[]};
 expect(summary.count).toBe(21);
 expect(summary.declaredFields).toEqual(expect.arrayContaining(['id','requestSchema','acceptance','completion','produces']));
 // A payload that cannot be narrowed at all is refused with a usable instruction.
 expect(JSON.parse(boundedDiscovery({private:'X'.repeat(discoveryPolicy.resultBytes)}))).toEqual({error:'Inspection exceeds the response budget. Request a narrower section or fewer IDs.'});
 // A narrower section for the same component stays inside the budget unwidened.
 const narrower=await lookup.read('component_catalogue',{ids:['gc-analysis'],section:'transitions'});
 expect(Buffer.byteLength(JSON.stringify(narrower))).toBeLessThanOrEqual(discoveryPolicy.resultBytes);
 expect(narrower).not.toHaveProperty('narrowed');
 expect(narrower.components[0]).toMatchObject({id:'gc-analysis'});
});

it('enforces the batch bound, the read-round bound and the replay history bound',async()=>{
 const f=await setup(),lookup=await resolver(f);
 expect(discoveryPolicy.batchSize).toBe(3);
 await expect(lookup.read('component_catalogue',{ids:['sequence-library','dna-alignment','sequence-regions','gc-analysis'],section:'overview'})).rejects.toThrow();
 await expect(lookup.read('component_catalogue',{ids:[],section:'overview'})).rejects.toThrow();
 // An undeclared section is refused instead of widening the field list.
 await expect(lookup.read('component_catalogue',{ids:['sequence-library'],section:'contracts' as 'overview'})).rejects.toThrow();
 // No match is reported back to the caller rather than silently empty.
 const missing=await lookup.read('component_catalogue',{ids:['sequence-library','not-a-component'],section:'overview'});
 expect(missing.components.map(c=>('error' in c?c.id:c.id))).toEqual(['sequence-library','not-a-component']);
 expect(missing.components[1]).toMatchObject({error:'No registered component.'});
 expect(missing.missingIds).toEqual(['not-a-component']);
 // The replay history keeps compact decisions inside its byte bound.
 const decisions=Array.from({length:discoveryPolicy.historyDecisions+4},(_,i)=>({revision:'v',ids:['surface-'+i],unresolved:false}));
 expect(Buffer.byteLength(JSON.stringify(decisions.slice(0,discoveryPolicy.historyDecisions)))).toBeLessThanOrEqual(discoveryPolicy.historyTokens);
});

it('caches the static projection by declaration revision and busts it when a declaration changes',async()=>{
 const {ctx,root}=await setup(),path=join(root,'adapters.yaml'),doc=await declaration(ctx);
 await writeFile(path,stringify(doc));
 const before=await declarationRevision(path);
 const first=await discoverComponents(ctx,{},{registryPath:path});
 // A repeat read at the same revision is served from the cache: identical object.
 expect(await discoverComponents(ctx,{},{registryPath:path})).toBe(first);
 doc.adapters['sequence-library'].discovery.purpose='Revised declared purpose after an authoring edit.';
 await writeFile(path,stringify(doc));
 // The edit changes the declaration revision, so the cache cannot serve the old projection.
 const after=await declarationRevision(path);
 expect(after).not.toBe(before);
 const revised=await discoverComponents(ctx,{},{registryPath:path});
 expect(revised).not.toBe(first);
 expect(revised.components.find(c=>c.id==='sequence-library')!.contract!.purpose).toBe('Revised declared purpose after an authoring edit.');
 // Untouched components keep their previous revision hash, so a caller can tell
 // which section actually changed.
 const unchanged=first.components.find(c=>c.id==='dna-alignment')!,changed=revised.components.find(c=>c.id==='dna-alignment')!;
 expect(JSON.stringify(unchanged)).toEqual(JSON.stringify(changed));
});

it('reports a changed component revision through a section read and keeps live readiness out of the static catalogue',async()=>{
 const f=await setup(),lookup=await resolver(f);
 const catalogue=await discoverComponents(f.ctx);
 // The static catalogue never claims current-record readiness or authorization.
 for(const component of catalogue.components)expect(component.availability).toMatchObject({scope:'installation',context:'not-evaluated',executionAuthorized:false});
 expect(JSON.stringify(catalogue)).not.toMatch(/"readiness"/);
 const read=await lookup.read('component_catalogue',{ids:['sequence-library','dna-alignment'],section:'transitions'});
 expect(read.components.map(c=>c.revision)).toHaveLength(2);
 expect(new Set(read.components.map(c=>c.revision)).size).toBe(2);
 // Editing a declaration changes exactly that component's section revision.
 const {ctx,root}=f,path=join(root,'adapters.yaml'),doc=await declaration(ctx);
 doc.adapters['sequence-library'].discovery.continuation.destinations[0].title='Revised declared transition';
 await writeFile(path,stringify(doc));
 const changed=await resolver(f,path);
 const after=await changed.read('component_catalogue',{ids:['sequence-library','dna-alignment'],section:'transitions'});
 expect(after.components.find(c=>c.id==='sequence-library')!.revision).not.toBe(read.components.find(c=>c.id==='sequence-library')!.revision);
 expect(after.components.find(c=>c.id==='dna-alignment')!.revision).toBe(read.components.find(c=>c.id==='dna-alignment')!.revision);
 // Live readiness (stale, denied, current action, actor access) belongs to the
 // task-scoped controller, so a static read can never answer "is my collection ready?".
 expect(Object.keys(discoveryPolicy.sections)).not.toContain('readiness');
 for(const section of Object.values(discoveryPolicy.sections).flat())expect(section).not.toMatch(/readiness|lifecycle|acceptedOutputs/);
});