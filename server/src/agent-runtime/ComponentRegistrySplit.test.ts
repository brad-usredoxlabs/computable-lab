import {execFileSync} from 'node:child_process';
import {nativeHandlerType} from './InteractionHandlers.js';
import {afterEach,describe,expect,it} from 'vitest';
import {mkdirSync,mkdtempSync,readFileSync,rmSync,writeFileSync} from 'node:fs';
import {nativeFiles,nativePath} from '../../component-files.mjs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {createRequire} from 'node:module';
import {parse} from 'yaml';
import {sharedEditorRoute,interactionInstallation,loadInteractionAdapters,readComponentDeclarationData,sharedPolicyFile} from './InteractionAdapters.js';
import {discoverComponents} from './ComponentCatalogue.js';
import {SurfacesRegistry,loadDefaultSurfacesRegistry} from '../surfaces/surfaces.js';
import {recordHarness,BASE} from '../contracts/recordHarness.js';

const require=createRequire(import.meta.url);
const SCHEMA=BASE+'workflow/agent-interaction-adapters.schema.yaml';
const DECLARED=['dna-alignment','formulation-preparation','gc-analysis','gc-review','genomics-design','image-analysis','labware-creation','local-equipment-creation','local-record-creation','material-acquisition','oligo-comparison','oligo-intake','paper-intake','primer-design','protocol-handoff','protocol-workbench','readout-controls','sequence-library','sequence-regions','sequence-specificity'];
const fixtures:Array<Awaited<ReturnType<typeof recordHarness>>>=[];
afterEach(async()=>{await Promise.all(fixtures.splice(0).map(f=>f.close()));});
async function setup(){const f=await recordHarness();fixtures.push(f);return f;}
function keysOf(value:unknown):string[]{return value&&typeof value==='object'?Object.keys(value as object).sort():[];}

/**
 * M3 — the registry is authored as one validated declaration per component under
 * components/<id>/native.yaml, plus one shared policy file. These tests pin that the
 * split preserves every reference, and that the two failure modes the split
 * introduces (a duplicate identity and a broken handoff) are refused.
 */
describe('component registry split',()=>{
 it('keeps generated factories current and preserves shared native services',()=>{
  execFileSync(process.execPath,['scripts/generate-component-handlers.mjs','--check']);
  expect(nativeHandlerType('oligo-intake')).toBe(nativeHandlerType('oligo-comparison'));
  expect(nativeHandlerType('gc-analysis')).not.toBe(nativeHandlerType('gc-review'));
  expect(nativeHandlerType('image-analysis')).toBeUndefined();
 });
 it('authors exactly one declaration per component and one shared policy file',()=>{
  const names=[...nativeFiles().keys()];
  expect(names.sort()).toEqual([...DECLARED].sort());
  expect(new Set(names).size).toBe(names.length);
  // The authored layout holds no second editable copy of a component contract.
  const policy=parse(readFileSync(sharedPolicyFile,'utf8')) as Record<string,unknown>;
  expect(Object.keys(policy).sort()).toEqual(['discovery','version']);
  expect(policy.adapters).toBeUndefined();
  for(const id of DECLARED) expect(readFileSync(sharedPolicyFile,'utf8')).not.toMatch(new RegExp(`^\\s*${id}:`,'m'));
 });

 it('loads every declaration sorted, with identity taken from the file and not the payload',async()=>{
  const {ctx}=await setup();
  const registry=await loadInteractionAdapters(ctx);
  expect(Object.keys(registry.adapters)).toEqual([...DECLARED].sort());
  for(const [id,spec] of Object.entries(registry.adapters) as [string,Record<string,unknown>][]){
   expect(spec.id,`component ${id}`).toBeUndefined();
   expect(spec.implemented,id).toBeTypeOf('boolean');
   expect(spec.owner,id).toBeTypeOf('string');
   expect(String(spec.owner).length,id).toBeGreaterThan(0);
  }
  // Deterministic: reading the data view twice yields the same order.
  const first=await readComponentDeclarationData(),second=await readComponentDeclarationData();
  expect(Object.keys(first)).toEqual(Object.keys(second));
 });

 it('preserves references to schemas, capabilities, native handlers and surfaces',async()=>{
  const {ctx}=await setup();
  const registry=await loadInteractionAdapters(ctx);
  const gc=registry.adapters['gc-review'] as Record<string,any>;
  expect(gc.discovery.conformanceProfile).toBeTruthy();
  expect(gc.resultType).toBeTruthy();
  expect((registry.adapters['sequence-library'] as Record<string,any>).discovery.continuation.destinations.map((d:any)=>d.component)).toContain('dna-alignment');
  const surfaces=new Set(loadDefaultSurfacesRegistry(ctx.schemaDir).list().map(surface=>surface.id));
  for(const [id,spec] of Object.entries(registry.adapters) as [string,Record<string,any>][]){
   // The declared surface still resolves, which is what admission checks.
   if(spec.surface) expect(surfaces.has(spec.surface),`surface ${spec.surface} for ${id}`).toBe(true);
   // Every implemented component still names its installed native review adapter.
   if(spec.implemented) expect(spec.nativeReviewAdapter,id).toBeTypeOf('string');
  }
 });

 it('refuses a duplicate component identity',async()=>{
  const {ctx}=await setup();
  const dir=mkdtempSync(join(tmpdir(),'component-test-'));
  try{
   const content=readFileSync(nativePath('gc-review')!);
   writeFileSync(join(dir,'probe.yaml'),content);
   await expect(loadInteractionAdapters(ctx,dir)).rejects.toThrow(/does not match its file name/);
   rmSync(join(dir,'probe.yaml'));
   writeFileSync(join(dir,'gc-review.yaml'),content);
   expect((await loadInteractionAdapters(ctx,dir)).adapters['gc-review']?.implemented).toBe(true);
   const packages=join(dir,'components');
   mkdirSync(join(packages,'gc-review'),{recursive:true});
   writeFileSync(join(packages,'gc-review','native.yaml'),content);
   expect(()=>nativeFiles(dir,packages)).toThrow(/Duplicate component identity/);
  }finally{rmSync(dir,{recursive:true});}
 });

 it('refuses a handoff to a component that is not declared',async()=>{
  const {ctx}=await setup();
  const registry=await loadInteractionAdapters(ctx);
  const broken=structuredClone(registry);
  (broken.adapters['gc-review'] as Record<string,any>).discovery.continuation.destinations=[{id:'broken',component:'no-such-component',title:'Broken handoff',bindings:{}}];
  const installation=await interactionInstallation(ctx,broken);
  expect(installation.components.find(component=>component.id==='gc-review')!.reasons).toContain('Continuation destination is not declared: no-such-component');
 });

 it('still validates every declaration against the declaration schema',async()=>{
  const {ctx}=await setup();
  const data=await readComponentDeclarationData();
  for(const [id,spec] of Object.entries(data) as [string,Record<string,unknown>][]){
   const result=ctx.validator.validate({id,...spec},BASE+'workflow/component-declaration.schema.yaml');
   expect(result.valid,id).toBe(true);
  }
  // A declaration missing its owner or implementation state is refused.
  expect(ctx.validator.validate({id:'x'},BASE+'workflow/component-declaration.schema.yaml').valid).toBe(false);
 });
});

describe('component discovery across the split',()=>{
 it('discovers the same installed set and the same two-step route',async()=>{
  const {ctx}=await setup();
  const result=await discoverComponents(ctx,{});
  expect(result.components.filter(component=>component.availability.installed).map(component=>component.id)).toEqual(['dna-alignment','formulation-preparation','gc-analysis','gc-review','labware-creation','local-equipment-creation','local-record-creation','material-acquisition','oligo-comparison','oligo-intake','paper-intake','primer-design','protocol-handoff','protocol-workbench','sequence-library','sequence-regions','sequence-specificity']);
  // Unimplemented declarations stay discoverable but are never offered as installed.
  expect(result.components.filter(component=>!component.availability.installed).map(component=>component.id)).toEqual(['genomics-design','image-analysis','readout-controls']);
  // The two-step handoff declared in sequence-library's own file survives the split.
  expect(JSON.stringify(result.components.find(component=>component.id==='sequence-library'))).toContain('dna-alignment');
 });

 it('keeps every declared public field of every component',async()=>{
  // Guards against a field being dropped while moving a declaration into its own
  // file. The expected field sets are the ones the split must preserve.
  const data=await readComponentDeclarationData();
  const expected:Record<string,string[]>={
   'gc-review':['capability','discovery','implemented','nativeReviewAdapter','outputs','owner','restoration','resultType','selectionKinds','startInputSchema','surface'],
   'sequence-library':['capability','discovery','implemented','nativeReviewAdapter','outputs','owner','restoration','resultType','selectionKinds','startInputSchema','surface'],
   'material-acquisition':['capability','dependencies','discovery','implemented','nativeReviewAdapter','outputs','owner','relations','restoration','resultType','selectionKinds','startInputSchema','surface'],
  };
  for(const [id,fields] of Object.entries(expected)) expect(keysOf(data[id]),`fields of ${id}`).toEqual(fields);
  // Every declaration carries the three fields the declaration schema requires.
  for(const id of DECLARED) expect(keysOf(data[id]),`required fields of ${id}`).toEqual(expect.arrayContaining(['implemented','owner']));
 });
});

it('uses the admitted shared editor without a standalone alias and fails closed without its reviewer', async () => {
  const {ctx} = await setup();
  const spec = (await loadInteractionAdapters(ctx)).adapters['local-equipment-creation']!;
  const editor = loadDefaultSurfacesRegistry(ctx.schemaDir).get('record-create')!;
  expect(sharedEditorRoute(spec, new SurfacesRegistry({version:1, surfaces:[editor]}))).toBe('/record/new/equipment');
  expect(sharedEditorRoute(spec, new SurfacesRegistry({version:1, surfaces:[]}))).toBeUndefined();
  expect(sharedEditorRoute(spec, new SurfacesRegistry({version:1, surfaces:[{...editor,taskAdapter:'other'}]}))).toBeUndefined();
});
