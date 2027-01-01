import {afterEach,expect,it,vi} from 'vitest';
import {readFile,writeFile} from 'node:fs/promises';
import {join} from 'node:path';
import {parse,stringify} from 'yaml';
import Fastify from 'fastify';
import {McpServer} from '@modelcontextprotocol/sdk/server/mcp.js';
import {recordHarness,BASE} from '../contracts/recordHarness.js';
import {discoverComponents} from './ComponentCatalogue.js';
import {bindInteractionResult,loadInteractionAdapters} from './InteractionAdapters.js';
import {interactionHandlers} from './InteractionHandlers.js';
import {registerComponentDiscoveryRoutes} from '../api/routes/component-discovery.js';
import {registerComponentCatalogueTool} from '../mcp/tools/componentCatalogueTool.js';
import {ToolRegistry} from '../ai/ToolRegistry.js';
import {componentContractHash} from './CompositionCompiler.js';
import {contentHash} from '../revisions/RecordRevisionService.js';
import {createToolBridge} from '../ai/ToolBridge.js';

const fixtures:Array<Awaited<ReturnType<typeof recordHarness>>>=[];
afterEach(async()=>{vi.restoreAllMocks();await Promise.all(fixtures.splice(0).map(f=>f.close()));});
async function setup(){const f=await recordHarness();fixtures.push(f);return f;}
async function declaration(ctx){return loadInteractionAdapters(ctx);}

it('discovers native components without reading or writing scientific records; generic write availability stays distinct',async()=>{
 const {ctx}=await setup();const effects=[...(['list','get','create','update','delete'] as const).map(method=>vi.spyOn(ctx.store,method)),...Object.keys(interactionHandlers).map(id=>vi.spyOn(interactionHandlers,id))];
 const result=await discoverComponents(ctx,{});
 expect(ctx.validator.validate(result,BASE+'workflow/component-discovery.schema.yaml#/$defs/response').valid).toBe(true);
 expect(result.components.filter(c=>c.availability.installed).map(c=>c.id)).toEqual(['dna-alignment','formulation-preparation','gc-analysis','gc-review','labware-creation','local-equipment-creation','local-record-creation','material-acquisition','oligo-comparison','oligo-intake','paper-intake','primer-design','protocol-handoff','protocol-workbench','sequence-library','sequence-regions','sequence-specificity']);
 const material=result.components.find(c=>c.id==='material-acquisition')!;
 expect(material.capability).toMatchObject({id:'journey.material-create',status:{implemented:false,available_now:false}});
 expect(material.contract).toMatchObject({inputs:{origin:{required:true}},recovery:{completionEvidence:'saved-records-at-observed-revisions'}});
 expect(material.outputs?.material).toMatchObject({recordKind:'material',schema:BASE+'material.schema.yaml'});
 expect(material.availability).toMatchObject({scope:'installation',context:'not-evaluated',executionAuthorized:false});
 expect(result.components.find(c=>c.id==='dna-alignment')?.availability.installed).toBe(true);
 expect(result.components.find(c=>c.id==='oligo-comparison')?.availability.installed).toBe(true);
 expect(result.composition).toMatchObject({implemented:true,owner:'CC-05b',maxSteps:8});
 for(const effect of effects)expect(effect).not.toHaveBeenCalled();
 expect(JSON.stringify(result)).not.toMatch(/DRAFT-1|REC-1|SS-1/);
 expect(await discoverComponents(ctx,{})).toEqual(result);
});
it('filters declarations, rejects execution/identity arguments, and does not invent an unregistered qPCR component',async()=>{
 const {ctx}=await setup();
 expect((await discoverComponents(ctx,{availability:'installed'})).components).toHaveLength(17);
 expect((await discoverComponents(ctx,{componentId:'material-acquisition'})).components).toHaveLength(1);
 expect((await discoverComponents(ctx,{query:'qPCR'})).components).toEqual([]);
 for(const query of [{execute:true},{actor:'USR-SPOOF'},{availability:'ready'},{query:'x'.repeat(201)}])await expect(discoverComponents(ctx,query)).rejects.toThrow(/invalid.*discovery/i);
});
it('keeps existing composition contract hashes stable when admission metadata is added',async()=>{
 const {ctx}=await setup(),catalogue=await discoverComponents(ctx);
 for(const component of catalogue.components.filter(c=>c.availability.installed)){
  const {conformance:_new,...legacy}=component,{aiContext:_inspection,conformanceProfile:_profile,nativeProposal:_proposal,qualification:_qualification,continuation:_continuation,...writeContract}=component.contract!;
  const refs=[component.startInputSchema,component.nativeInputSchema,...Object.values(component.contract?.inputs??{}).map(p=>p.schema),...Object.values(component.outputs??{}).map(p=>p.schema),...(component.contract?.operations??[]).flatMap(p=>[p.requestSchema,p.payloadSchema])].filter((id):id is string=>typeof id==='string');
  const before=contentHash({component:{...legacy,contract:writeContract},composition:{...catalogue.composition,minAutoPlanRequests:2},schemas:Object.fromEntries([...new Set(refs)].sort().map(id=>[id,ctx.validator.getSchema(id)?.schema]))});
  expect(componentContractHash(ctx,catalogue,component)).toBe(before);
 }
 expect(catalogue.components.find(c=>c.id==='gc-analysis')!.conformance).toEqual({profile:'native-ai-v1',qualification:'not-evaluated'});
 expect(catalogue.components.find(c=>c.id==='image-analysis')!.conformance).toEqual({profile:'unenrolled',qualification:'not-evaluated'});
});
it('publishes and checks the universal native evidence and read-only inspection contract without reading scientific records',async()=>{
 const {ctx,root}=await setup(),path=join(root,'adapters.yaml'),doc=await declaration(ctx),reads=vi.spyOn(ctx.store,'get');
 const component=(await discoverComponents(ctx,{componentId:'gc-review'})).components[0]!;
 expect(component.contract?.aiContext).toMatchObject({schema:BASE+'workflow/native-ai-context.schema.yaml',selection:'displayed-sources-at-observed-revisions',readTools:['inspect_working_gc','inspect_gc_graph','explain_gc_peaks','inspect_gc_trace','inspect_gc_context'].map(name=>({name,effect:'read-only',scope:'displayed-sources'}))});expect(reads).not.toHaveBeenCalled();
 const catalogue=await discoverComponents(ctx,{}),withoutInspection=structuredClone(component);delete withoutInspection.contract!.aiContext;expect(componentContractHash(ctx,catalogue,component)).toBe(componentContractHash(ctx,catalogue,withoutInspection));
 doc.adapters['gc-review'].discovery.aiContext.schema='https://computable-lab.com/schema/not-installed.yaml';await writeFile(path,stringify(doc));expect((await discoverComponents(ctx,{componentId:'gc-review'},{registryPath:path})).components[0]!.availability).toMatchObject({installed:false,reasons:expect.arrayContaining(['Native AI context schema is not registered.'])});
});
it.each(['output','schema','binding','destination','entry','duplicate','owner'] as const)('rejects a broken continuation %s declaration at installation',async field=>{
 const {ctx,root}=await setup(),path=join(root,'adapters.yaml'),doc=await declaration(ctx),producer=doc.adapters['gc-review'],consumer=doc.adapters['gc-analysis'];
 if(field==='output')producer.discovery.continuation.outputs.invented=producer.discovery.continuation.outputs.annotatedStandard;
 if(field==='schema')producer.discovery.continuation.outputs.annotatedStandard.schema=BASE+'not-installed.schema.yaml';
 if(field==='binding')producer.discovery.continuation.destinations[0].bindings.annotatedStandard='invented';
 if(field==='destination')producer.discovery.continuation.destinations[0].component='invented';
 if(field==='entry')producer.discovery.continuation.entry.requiredInputs=['invented'];
 if(field==='duplicate')producer.discovery.continuation.destinations.push(producer.discovery.continuation.destinations[0]);
 if(field==='owner')consumer.restoration='material-acquisition';
 await writeFile(path,stringify(doc));const catalogue=await discoverComponents(ctx,{}, {registryPath:path});
 expect(catalogue.components.find(c=>c.id===(field==='owner'?'gc-analysis':'gc-review'))?.availability.installed).toBe(false);
 expect(catalogue.components.find(c=>c.id==='labware-creation')?.availability.installed).toBe(true);
});
it('re-reads declarations; a future component needs its own handler, and removing implementation immediately removes availability',async()=>{
 const {ctx,root}=await setup(),path=join(root,'adapters.yaml'),doc=await declaration(ctx);
 doc.adapters['qpcr-analysis']={implemented:false,owner:'future',discovery:{version:'0.1',title:'qPCR analysis',purpose:'Analyze reviewed qPCR inputs.',useWhen:['qPCR requested'],limitations:['No native engine installed.']}};
 await writeFile(path,stringify(doc));
 expect((await discoverComponents(ctx,{query:'qPCR'},{registryPath:path})).components[0]?.availability.installed).toBe(false);
 doc.adapters['material-acquisition'].implemented=false;await writeFile(path,stringify(doc));
 expect((await discoverComponents(ctx,{availability:'installed'},{registryPath:path})).components.map(c=>c.id)).toEqual(['dna-alignment','formulation-preparation','gc-analysis','gc-review','labware-creation','local-equipment-creation','local-record-creation','oligo-comparison','oligo-intake','paper-intake','primer-design','protocol-handoff','protocol-workbench','sequence-library','sequence-regions','sequence-specificity']);
 doc.adapters['qpcr-analysis']={...doc.adapters['labware-creation'],restoration:'qpcr-engine',surface:'labware-creation'};await writeFile(path,stringify(doc));
 expect((await discoverComponents(ctx,{componentId:'qpcr-analysis'},{registryPath:path})).components[0]?.availability).toMatchObject({installed:false});
});
it.each(['capability','surface','nativeReviewAdapter','restoration','inheritedHandler','startInputSchema','output','outputKind','operation','operationOutput','completionSurface','inheritedOutput'] as const)('refuses a broken %s registration while retaining healthy components',async field=>{
 const {ctx,root}=await setup(),path=join(root,'adapters.yaml'),doc=await declaration(ctx),spec=doc.adapters['material-acquisition'];
 if(field==='completionSurface')spec.discovery.recovery.completedSurfaceFor='invented-output';
 else if(field==='operationOutput')spec.outputs.material.requiredFor=['invented-operation'];
 else if(field==='output')spec.outputs.material.schema=BASE+'unregistered.schema.yaml';
 else if(field==='outputKind')spec.outputs.material.schema=BASE+'vendor-product.schema.yaml';
 else if(field==='inheritedHandler')spec.restoration='constructor';
 else if(field==='inheritedOutput')spec.discovery.operations[0].produces=['constructor'];
 else if(field==='operation')spec.discovery.operations[0].produces=['invented-output'];
 else spec[field]=field==='startInputSchema'?BASE+'unregistered.schema.yaml':'invented';
 await writeFile(path,stringify(doc));
 const result=await discoverComponents(ctx,{}, {registryPath:path});
 expect(result.components.find(c=>c.id==='material-acquisition')?.availability.installed).toBe(false);
 if(field==='surface'){
  const contracts=await discoverComponents(ctx,{view:'contracts',componentId:'material-acquisition'},{registryPath:path});
  expect(contracts.components[0]?.availability).toMatchObject({contractInstalled:true,surfaceInstalled:false,installed:false,executionAuthorized:false});
  expect(contracts.components[0]?.journeys).toEqual([]);
  expect(contracts.components[0]?.contract).toEqual(result.components.find(c=>c.id==='material-acquisition')?.contract);
 }
 expect(result.components.find(c=>c.id==='labware-creation')?.availability.installed).toBe(true);
 expect(result.diagnostics.length).toBeGreaterThan(0);
});
it('validates a purported saved output against its declared schema rather than trusting kind and revision alone',async()=>{
 const {ctx}=await setup();
 vi.spyOn(ctx.store,'get').mockResolvedValue({recordId:'MAT-BROKEN',schemaId:BASE+'material.schema.yaml',payload:{kind:'material',id:'MAT-BROKEN'},meta:{contentSha:'observed-revision'}});
 vi.spyOn(ctx.authorizationService,'canAccess').mockResolvedValue(true);
 await expect(bindInteractionResult(ctx,'USR-CONTRACT','material-acquisition',{kind:'selection',records:[{recordId:'MAT-BROKEN',revision:'observed-revision'}]})).rejects.toThrow(/schema/i);
});
it('reports an invalid registry as unavailable instead of silently reporting no components',async()=>{
 const {ctx,root}=await setup(),path=join(root,'adapters.yaml'),doc=await declaration(ctx);delete doc.adapters['material-acquisition'].discovery;
 await writeFile(path,stringify(doc));await expect(discoverComponents(ctx,{}, {registryPath:path})).rejects.toThrow(/declaration.*invalid/i);
});
it('serves the same read-only catalogue over HTTP and the AI/MCP tool; unknown detail is 404',async()=>{
 const {ctx}=await setup(),app=Fastify(),registry=new ToolRegistry(),mcp=new McpServer({name:'test',version:'1'});
 registerComponentDiscoveryRoutes(app,ctx);registerComponentCatalogueTool(mcp,ctx,registry);
 try{
  const response=await app.inject('/agent/components?availability=installed');expect(response.statusCode,response.body).toBe(200);
  const bridge=createToolBridge(registry);expect(bridge.getToolDefinitions().some(t=>t.function.name==='component_catalogue')).toBe(true);
  const tool=await bridge.executeTool('component_catalogue',{availability:'installed'});expect(tool.success).toBe(true);expect(JSON.parse(tool.content)).toEqual(response.json());
  const contracts=await app.inject('/agent/components?view=contracts&componentId=material-acquisition');
  expect(contracts.statusCode).toBe(200);
  const viaTool=await bridge.executeTool('component_catalogue',{view:'contracts',componentId:'material-acquisition'});
  expect(JSON.parse(viaTool.content)).toEqual(contracts.json());
  expect(contracts.json().components[0].availability).toMatchObject({contractInstalled:true,surfaceInstalled:true,executionAuthorized:false});
  expect((await app.inject('/agent/components/qpcr-analysis')).statusCode).toBe(404);
  expect((await app.inject('/agent/components?execute=true')).statusCode).toBe(400);
  expect((await bridge.executeTool('component_catalogue',{execute:true})).success).toBe(false);
 }finally{await app.close();await mcp.close();}
});

it('admits the equipment contract independently and requires its shared review editor for writes', async () => {
 const {ctx,root}=await setup()
 const componentId='local-equipment-creation'
 const query={view:'contracts',componentId}
 const installed=await discoverComponents(ctx,query)
 expect(installed.components[0]?.availability).toMatchObject({
   reviewSurface:'record-create',contractInstalled:true,surfaceInstalled:true,installed:true,executionAuthorized:false,
 })
 const doc=await declaration(ctx),path=join(root,'no-editor.yaml')
 doc.adapters[componentId]!.sharedEditor={surface:'missing-editor',nodeType:'equipment'}
 await writeFile(path,stringify(doc))
 const missing=await discoverComponents(ctx,query,{registryPath:path})
 expect(missing.components[0]?.availability).toMatchObject({
   contractInstalled:true,surfaceInstalled:false,installed:false,executionAuthorized:false,
 })
})
