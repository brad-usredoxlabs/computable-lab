import {afterEach,expect,it,vi} from 'vitest';
import {readFile,cp} from 'node:fs/promises';
import {join} from 'node:path';
import {parse} from 'yaml';
import {gcVisualHarness} from '../contracts/gcVisualHarness.js';
import {AgentTaskRuntime} from '../agent-runtime/AgentTaskRuntime.js';
import {AiThreadStore} from '../ai-threads/AiThreadStore.js';
import {AnalysisRunner} from '../analysis/analysisRunner.js';
import {RecordRevisionService,contentHash,object} from '../revisions/RecordRevisionService.js';
import {ActionProvenanceService} from './ActionProvenanceService.js';
import {retrievalFixture} from '../test-support/retrievalFixture.js';
import {withReadActor} from '../security/SourceReadService.js';
import {gcReviewPolicy} from '../analysis/GcReview.js';
import {queryTransportParity} from '../test-support/queryTransportParity.js';
import type {ComposableGraphQuery} from '../graph-query/composableTypes.js';
import {SourceVersions} from '../retrieval/SourceVersions.js';
import {loadPassagePolicy} from '../retrieval/policy.js';

let f:Awaited<ReturnType<typeof gcVisualHarness>>;
afterEach(async()=>{vi.restoreAllMocks();vi.unstubAllEnvs();await f?.close();});
function body(view:any,intent:Record<string,unknown>,requestId=crypto.randomUUID()) {const task=view.state.tasks.find((task:any)=>task.taskId===view.state.activeTaskId);return {taskId:task.taskId,actionId:task.currentActionId,expectedRevision:view.state.revision,requestId,intent};}

it('carries original standard/sample requests through actual GC integration, frozen review and one native Save; retry never reruns',async()=>{
  f=await gcVisualHarness();vi.stubEnv('AI_THREADS_ROOT',f.taskRoot);
  const policy=parse(await readFile(new URL('../../../config/agent/provenance-retrieval.yaml',import.meta.url),'utf8'));
  policy.admission.captureEnabled=true;policy.admission.mode='qualified';
  for(const gate of Object.keys(policy.admission.gates))policy.admission.gates[gate]='verified';
  policy.admission.evidenceRefs=[{kind:'record',type:'qualification',id:'QUAL-isolated',revisionRef:{kind:'record',type:'record-revision',id:'REV-TEST'},contentHash:'a'.repeat(64)}];
  const provenance=new ActionProvenanceService(f.ctx,f.taskRoot,policy);f.ctx.actionProvenance=provenance;
  const exclusion='Exclude 0.05 through 0.50 minutes from integration and retain those settings in the reviewed standard.';
  const standard=await provenance.withRequest(f.actor,{key:'standard-message',origin:{kind:'chat',endpoint:'event-editor',threadId:'provenance-gc',messageId:'standard-message'},text:exclusion},async()=>{
    await cp(join(f.source,'SAMPLE-01.D'),join(f.source,'QUALIFIED-STANDARD.D'),{recursive:true});
    const attached=(await f.review({operation:'attach-gc-package',runId:'RUN-GCA-TEST',methodId:'GCM-GCA-TEST',deviceId:'source',directoryKey:'QUALIFIED-STANDARD.D'})).result;
    const parameters={...Object.fromEntries(Object.entries(gcReviewPolicy().schema.$defs.parameters.properties).filter(([,v])=>(v as any).default!==undefined).map(([k,v])=>[k,(v as any).default])),timed_events:[{at_min:0.05,integration:'off'},{at_min:0.5,integration:'on'}]};
    const integrated=(await f.review({operation:'integrate-gc',measurementId:attached.measurementId,parameters})).result;
    const run=await new AnalysisRunner(f.ctx,undefined,undefined,f.actor).executeRun(String(integrated.analysisRunId));expect(run.status).toBe('succeeded');
    const peaks=object((await f.ctx.store.get(run.artifactRefs.peak_table!.artifactRecordId))!.payload).inlineValue as {rows:Array<{peak:number}>};expect(peaks.rows).toHaveLength(2);
    for(const peak of peaks.rows)await f.review({operation:'assign-gc-peak',measurementId:attached.measurementId,analysisRunId:integrated.analysisRunId,peak:peak.peak,compoundRef:{kind:'ontology',id:'FAME-LOCAL:synthetic-'+peak.peak,namespace:'FAME-LOCAL',label:'Synthetic fixture '+peak.peak},rtWindowMin:.05});
    return f.review({operation:'finish-gc-review',measurementId:attached.measurementId,analysisRunId:integrated.analysisRunId,unassignedReason:'Synthetic provenance fixture.'});
  });
  const annotated=(await f.ctx.store.get(String(standard.result.annotatedStandardId)))!;
  const standardLink=object(object(annotated.payload).actionProvenance);
  expect(standardLink.requestRefs).toBeDefined();
  expect((await provenance.readRequest(f.actor,(standardLink.requestRefs as any[])[0].id)).content?.value).toBe(exclusion);
  let view:any;
  const thread=new AiThreadStore({rootDir:f.taskRoot}),binding={endpoint:'event-editor' as const,scope:'RUN-GCA-TEST',threadId:'provenance-gc'};
  const original='Compare these samples to the saved standard; retain my exclusions.';
  await thread.append(f.actor,binding.endpoint,{idempotencyKey:'samples-message',message:{role:'user',content:original}},binding.scope,binding.threadId);
  await provenance.withRequest(f.actor,{key:'samples-message',origin:{kind:'chat',endpoint:binding.endpoint,threadId:binding.threadId,messageId:'samples-message'},text:original},async()=>{
    const runtime=new AgentTaskRuntime(f.ctx,f.taskRoot,f.actor),attached=await runtime.attach({binding});
    const started=(await runtime.command(attached.conversationId,{expectedRevision:attached.revision,commandId:'start',command:{type:'start-task',requestId:'samples',prompt:original,context:{originRoute:'/runs/RUN-GCA-TEST',editorContext:{runId:'RUN-GCA-TEST'}}}})).state;
    await provenance.bindCurrent('task/'+started.conversationId+'/'+started.activeTaskId);
    const response=await f.app.inject({method:'POST',url:'/api/runs/RUN-GCA-TEST/gc-analysis/open',payload:{conversationId:started.conversationId}});
    expect(response.statusCode,response.body).toBe(200);view=response.json();
  });
  await thread.clear(f.actor,binding.endpoint,binding.scope,binding.threadId);
  const post=async(intent:Record<string,unknown>,key:string)=>{const response=await f.app.inject({method:'POST',url:'/api/agent/interactions/'+view.state.conversationId+'/operations',payload:body(view,intent,key)});expect(response.statusCode,response.body).toBe(200);const value=response.json();view=value.view;return value;};
  const calls=vi.spyOn(AnalysisRunner.prototype,'executeRun');
  const selected=await post({operation:'update-working-analysis',expectedVersion:0,configuration:{title:'Original source retention',standardRef:standard.result.annotatedStandardRef,samples:[1,2,3].map(i=>({id:'sample-'+i,label:'Sample '+i,source:{folder:{deviceId:'source',directoryKey:'SAMPLE-0'+i+'.D'}}})),display:{metric:'area_pa_min'}}},'select');
  const analyzed=await post({operation:'analyze-working-samples',expectedVersion:selected.working.version},'analyze');
  expect(calls).toHaveBeenCalledTimes(3);
  for(const [id]of calls.mock.calls)expect(object((await f.ctx.store.get(id))!.payload).parameters).toMatchObject({timed_events:[{at_min:0.05,integration:'off'},{at_min:0.5,integration:'on'}]});
  const evidenceResponse=await f.app.inject('/api/agent/interactions/'+view.state.conversationId+'/working-analysis/evidence');
  expect(evidenceResponse.statusCode,evidenceResponse.body).toBe(200);const evidence=evidenceResponse.json();
  const frozen=await post({operation:'freeze-working-analysis',expectedVersion:analyzed.working.version,evidenceHash:evidence.evidenceHash},'freeze');
  const request=body(view,{operation:'save-working-analysis',decisionRef:frozen.decision.ref,acknowledgement:{decisionHash:frozen.decision.decisionHash}});delete (request as any).requestId;
  const compileResponse=await f.app.inject({method:'POST',url:'/api/agent/interactions/'+view.state.conversationId+'/compile',payload:request});
  expect(compileResponse.statusCode,compileResponse.body).toBe(200);const compiled=compileResponse.json();expect(compiled.compiled.canAccept,JSON.stringify(compiled.compiled.diagnostics)).toBe(true);
  const review={draftId:compiled.compiled.draftId,revision:compiled.compiled.revision,reviewHash:compiled.compiled.reviewHash},owner=body(compiled.view,{});delete (owner as any).intent;delete (owner as any).requestId;
  const saveRequest={method:'POST' as const,url:'/api/agent/interactions/'+view.state.conversationId+'/save',payload:{...owner,review}};
  const saved=await f.app.inject(saveRequest);expect(saved.statusCode,saved.body).toBe(200);
  const report=(await f.ctx.store.get(compiled.compiled.result.reportId))!,link=object(object(report.payload).actionProvenance);
  expect(link.requestRefs).toBeDefined();
  const captured=await Promise.all((link.requestRefs as any[]).map(ref=>provenance.readRequest(f.actor,ref.id)));
  expect(captured.some(request=>request.content?.value===original)).toBe(true);
  for(const ref of link.requestRefs as any[])expect((await new RecordRevisionService(f.ctx.store).read(ref.revisionRef,ref.id)).payload.contentHash).toBe(ref.contentHash);
  const before=contentHash(report.payload),events=await f.ctx.store.list({kind:'audit-event'}),phases=events.map(event=>object(event.payload).action);
  expect(phases).toContain('provenance_compiled');expect(phases).toContain('provenance_queued');expect(phases).toContain('provenance_started');expect(phases).toContain('provenance_scientific_saved');expect(phases).toContain('provenance_user_confirmed');
  expect(events.some(event=>object(event.payload).action==='provenance_compiled'&&(object(object(event.payload).data).inputs as any[]).some(pin=>pin.type==='analysis-decision'))).toBe(true);
  expect(events.some(event=>object(event.payload).action==='provenance_user_confirmed'&&object(object(event.payload).data).signature)).toBe(false);
  f.ctx.actionProvenance=new ActionProvenanceService(f.ctx,f.taskRoot,policy);
  const retry=await f.app.inject(saveRequest);expect(retry.statusCode,retry.body).toBe(200);
  expect(calls).toHaveBeenCalledTimes(3);expect(contentHash((await f.ctx.store.get(report.recordId))!.payload)).toBe(before);
  expect(await f.ctx.store.list({kind:'gc-analysis-report'})).toHaveLength(1);
  f.ctx.appConfig={...f.ctx.appConfig,graphQueries:{stage:'gc-read-only',featureVersion:'graph-queries-v2'}} as any;
  const retrieval=await retrievalFixture(f.ctx,f.root);
  try{
    await retrieval.refresh();const snapshot=await f.ctx.repoAdapter.captureSnapshot!();
    await withReadActor({userId:f.actor},async()=>{
      const answer=await retrieval.service.search({query:'"0.05 through 0.50"'});expect(answer.hits.some(hit=>hit.citation.meaning==='request')).toBe(true);
      const request=answer.hits.find(hit=>hit.citation.meaning==='request')!.citation;
      expect((await retrieval.service.readSource({locator:request.locator})).excerpt).toContain(exclusion);
      const history=await retrieval.service.actionHistory({target:{kind:'record',id:annotated.recordId}});
      expect(history.events.some(event=>event.requestRefs?.some(pin=>(standardLink.requestRefs as any[]).some(ref=>ref.id===pin.id)))).toBe(true);
    });
    const identity=(id:string)=>({mode:'identity' as const,id:{kind:'literal' as const,value:id}}),reference=(node:string)=>({kind:'reference' as const,node,equality:'version' as const});
    // Query this saved report version. Its earlier native snapshots remain real
    // history and must not be silently combined into the current result table.
    const readView=await withReadActor({userId:f.actor},()=>f.ctx.sourceReads!.view());
    const reportVersion=await new SourceVersions(f.ctx.repoAdapter,loadPassagePolicy(f.ctx.validator),f.ctx.validator).header(readView.entries.get(report.recordId)!,readView.commit!);
    const query:ComposableGraphQuery={queryVersion:2,op:'match',parameters:{reportVersion:{type:'source',value:reportVersion}},match:{nodes:[
      {as:'report',kind:'gc-analysis-report',selector:{mode:'exact',source:{kind:'param',name:'reportVersion'}}},
      {as:'collection',kind:'gc-sample-collection'},{as:'sample',kind:'gc-sample-entry'},
      {as:'integration',kind:'analysis-run'},{as:'standard',kind:'gc-annotated-standard'}
    ],edges:[{from:'report',via:'report_collection',to:'collection'},{from:'collection',via:'sample_entry',to:'sample'},
      {from:'sample',via:'selected_integration',to:'integration'},{from:'report',via:'compared_with',to:'standard'}]},
    optional:[{nodes:[{as:'action',kind:'action'},{as:'request',kind:'action-request'}],edges:[
      {from:'action',via:'produced',to:'standard'},{from:'action',via:'request_context',to:'request'}],where:{op:'eq',left:{kind:'field',node:'request',field:'text'},right:{kind:'literal',value:exclusion}}}],
    return:[{as:'sample',expression:reference('sample')},{as:'integration',expression:reference('integration')},
      {as:'width',expression:{kind:'field',node:'integration',field:'peakWidth'}},{as:'standard',expression:reference('standard')},
      {as:'report',expression:reference('report')},{as:'request',expression:{kind:'field',node:'request',field:'text'}}],distinct:true};
    const bindings=await queryTransportParity(f.ctx,query,f.actor,['gc-review','gc-analysis']);
    expect(bindings.rows).toHaveLength(3);expect(bindings.rows.every(row=>row.values.request?.type==='text'&&row.values.request.value===exclusion)).toBe(true);
    expect(new Set(bindings.rows.map(row=>row.values.integration.type==='reference'?row.values.integration.value.id:null)).size).toBe(3);
    expect(bindings.proofs.some(proof=>proof.meaning==='produced-output')).toBe(true);
    const missing=structuredClone(query);missing.optional=[{nodes:[{as:'request',kind:'action-request',selector:identity('REQ-NOT-RECORDED')}],edges:[{from:'report',via:'refers_to',to:'request'}]}];
    const gaps=await queryTransportParity(f.ctx,missing,f.actor,['gc-analysis']);expect(gaps.rows).toHaveLength(3);expect(gaps.rows.every(row=>row.values.request.type==='null')).toBe(true);
    expect(await f.ctx.repoAdapter.captureSnapshot!()).toEqual(snapshot);expect(calls).toHaveBeenCalledTimes(3);
  }finally{await retrieval.close();}
},300000);
