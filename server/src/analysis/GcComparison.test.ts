import {afterEach,expect,it,vi} from 'vitest';
import {writeFile} from 'node:fs/promises';
import {join} from 'node:path';
import Fastify from 'fastify';
import {gcAnalysisHarness,gcTestActor,gcTuple} from '../contracts/gcAnalysisHarness.js';
import {contentHash,object} from '../revisions/RecordRevisionService.js';
import {AnalysisRunner} from './analysisRunner.js';
import {buildGcComparisonMatrix,suggestGcMatrixMatches,inspectGcComparison,readGcComparison,registerGcComparisonRoutes} from './GcComparison.js';
const fixtures:Array<Awaited<ReturnType<typeof gcAnalysisHarness>>>=[];
afterEach(async()=>{vi.restoreAllMocks();for(const f of fixtures.splice(0))await f.close()});
const target=(n:number,rt=n)=>({standardPeak:n,label:'C'+n,compoundRef:{kind:'ontology',namespace:'TEST',id:'TEST:'+n,label:'C'+n},rtMin:rt,rtWindowMin:.05,supported:true,diagnostic:''});
const peak=(n:number,area:number|null,rt=n,saturated=false)=>({peak:n,area_pa_min:area,rt_min:rt,height_pa:10,saturated});
const context=()=>({targets:[target(1),target(2)],standardRows:[peak(1,10),peak(2,20)],samples:[{id:'a',label:'First',state:'ready',diagnostic:'',rows:[peak(1,20),peak(2,10),peak(3,70)]},{id:'b',label:'Second',state:'ready',diagnostic:'',rows:[peak(1,5),peak(2,5),peak(3,90)]}]});

it('uses each sample’s selected areas, independently of the standard and all-accepted-area denominator',()=>{
 const c=context(),matrix=buildGcComparisonMatrix(c,[1,2],suggestGcMatrixMatches(c,[1,2]));
 expect(matrix.rows[0]!.cells.a!.selected_area_percent).toBeCloseTo(200/3);expect(matrix.rows[0]!.cells.b!.selected_area_percent).toBe(50);
 expect(matrix.rows[0]!.cells['standard-reference']!.selected_area_percent).toBeCloseTo(100/3);expect(matrix.rows[0]!.cells.b!.area_percent).toBe(5);
 for(const col of matrix.columns)expect(matrix.rows.reduce((sum,r)=>sum+r.cells[col.id]!.selected_area_percent!,0)).toBeCloseTo(100);
 const subset=buildGcComparisonMatrix(c,[1],suggestGcMatrixMatches(c,[1]));expect(subset.rows[0]!.cells.b!.selected_area_percent).toBe(100);expect(subset.rows[0]!.cells.b!.area_percent).toBe(5);
});

it('keeps missing, ambiguous, saturated and zero denominators unknown instead of manufacturing zeros',()=>{
 const c=context();c.samples[0]!.rows=[peak(1,20),peak(7,4,1.01)];c.samples[1]!.rows=[peak(1,0),peak(2,0)];
 const suggestions=suggestGcMatrixMatches(c,[1,2]);expect(suggestions.find(m=>m.sampleId==='a'&&m.standardPeak===1)!.samplePeak).toBeNull();
 const matrix=buildGcComparisonMatrix(c,[1,2],suggestions);expect(matrix.rows[0]!.cells.a!.state).toBe('unresolved');expect(matrix.rows[0]!.cells.a!.area_pa_min).toBeNull();expect(matrix.rows[0]!.cells.b!.area_pa_min).toBe(0);
 expect(matrix.columns.every(col=>col.id==='standard-reference'||col.denominator===null)).toBe(true);
 c.samples[0]!.rows=[peak(1,20),peak(2,10,2,true)];const saturated=buildGcComparisonMatrix(c,[1,2],suggestGcMatrixMatches(c,[1,2]));expect(saturated.rows[0]!.cells.a!.selected_area_percent).toBeNull();expect(saturated.rows[1]!.cells.a!.state).toBe('unusable');
});

it('never resolves overlapping windows by order and requires reasons for manual RT overrides',()=>{
 const c=context();c.targets[1]=target(2,1.02);const suggestions=suggestGcMatrixMatches(c,[1,2]);expect(suggestions.every(m=>m.samplePeak===null)).toBe(true);
 expect(()=>buildGcComparisonMatrix(c,[1,2],suggestions.map(m=>({...m,samplePeak:1})))).toThrow(/distinct/);
 const corrected=suggestions.map(m=>({...m,samplePeak:m.standardPeak}));expect(()=>buildGcComparisonMatrix(c,[1,2],corrected)).toThrow(/override reason/);
 expect(buildGcComparisonMatrix(c,[1,2],corrected.map(m=>({...m,reason:'Scientist-reviewed retention shift.'}))).rows).toHaveLength(2);
 expect(()=>buildGcComparisonMatrix(c,[1,2],corrected.slice(1))).toThrow(/every sample/);
});

it('retains unsupported duplicate identities and pending integrations as unresolved',()=>{
 const c=context();c.targets[0]!.supported=false;c.targets[0]!.diagnostic='Duplicate identity';c.samples[0]!.state='awaiting-integration';c.samples[0]!.rows=[];
 const matrix=buildGcComparisonMatrix(c,[1,2],suggestGcMatrixMatches(c,[1,2]));expect(matrix.rows[0]!.cells.a!.state).toBe('unusable');expect(matrix.rows[1]!.cells.a!.state).toBe('awaiting-integration');expect(matrix.rows[0]!.cells.b!.area_pa_min).toBeNull();
});

it('keeps invalid unselected areas out of the all-accepted denominator without changing the selected-area denominator, and leaves invalid heights unknown',()=>{
 const c=context();c.samples[0]!.rows=[{...peak(1,20),height_pa:-1},peak(2,10),peak(3,null)];
 const matrix=buildGcComparisonMatrix(c,[1,2],suggestGcMatrixMatches(c,[1,2]));
 expect(matrix.rows[0]!.cells.a!.selected_area_percent).toBeCloseTo(200/3);expect(matrix.rows[0]!.cells.a!.area_percent).toBeNull();expect(matrix.rows[0]!.cells.a!.height_pa).toBeNull();expect(matrix.rows[1]!.cells.a!.area_pa_min).toBe(10);
});

async function setup(){
 const f=await gcAnalysisHarness();fixtures.push(f);const other=await f.integration('SECOND',[5,5,90]);
 const collection=await f.review({operation:'save-gc-sample-collection',runId:'RUN-GCA-TEST',annotatedStandardRef:f.standard.annotatedStandardRef,title:'Two synthetic samples',samples:[{measurementId:f.sample.measurementId,analysisRunId:f.sample.analysisRunId,label:'First'},{measurementId:other.measurementId,analysisRunId:other.analysisRunId,label:'Second'}]});
 const inspection=await inspectGcComparison(f.ctx,gcTestActor,'RUN-GCA-TEST',{collectionRef:collection.result.collectionRef});
 const intent={operation:'save-gc-comparison',runId:'RUN-GCA-TEST',collectionRef:collection.result.collectionRef,title:'Synthetic comparison',notes:'Selected areas only; provisional identities.',evidenceHash:inspection.evidenceHash,selectedPeaks:inspection.selectedPeaks,matches:inspection.matches};
 return {f,collection,inspection,intent};
}

// Repository provenance advances when drafts/comparisons save. Compare the
// scientific run identities and payloads, rather than their repository-head meta.
it('inspects, previews and rejects without scientific writes; accepts a versioned matrix once and never reintegrates',async()=>{
 const {f,inspection,intent}=await setup(),run=vi.spyOn(AnalysisRunner.prototype,'executeRun'),before=contentHash((await f.ctx.store.list({kind:'analysis-run'})).map(({recordId,schemaId,payload})=>({recordId,schemaId,payload}))),records=contentHash(await f.ctx.store.list());
 const again=await inspectGcComparison(f.ctx,gcTestActor,'RUN-GCA-TEST',{collectionRef:intent.collectionRef});expect(again.evidenceHash).toBe(inspection.evidenceHash);expect(contentHash(await f.ctx.store.list())).toBe(records);
 const app=Fastify();f.ctx.localIdentityService={resolveRequestUser:async()=>({userId:gcTestActor})} as any;registerGcComparisonRoutes(app,f.ctx);
 try{const response=await app.inject({method:'POST',url:'/runs/RUN-GCA-TEST/gc-comparison/inspect',payload:{collectionRef:intent.collectionRef}});expect(response.statusCode,response.body).toBe(200);expect(response.headers['cache-control']).toBe('no-store');expect(response.json().sources.annotatedStandardRef).toEqual(f.standard.annotatedStandardRef);expect(contentHash(await f.ctx.store.list())).toBe(records);const invalid=await app.inject({method:'POST',url:'/runs/RUN-GCA-TEST/gc-comparison/inspect',payload:{collectionRef:intent.collectionRef,unknown:true}});expect(invalid.statusCode).toBe(422)}finally{await app.close()}
 const draft=await f.native.compile({adapter:'gc-review',intent});expect(draft.canAccept,JSON.stringify(draft.diagnostics)).toBe(true);expect(await f.ctx.store.list({kind:'gc-comparison'})).toHaveLength(0);await f.native.reject(gcTuple(draft));
 const saved=await f.review(intent);expect(await f.native.accept(gcTuple(saved.draft))).toEqual(saved.result);
 const comparison=await readGcComparison(f.ctx,gcTestActor,saved.result.comparisonRef),matrix=object(comparison.payload.matrix);expect((matrix.rows as any[])[0].cells[inspection.samples[1]!.id].selected_area_percent).toBe(50);
 const reopened=await inspectGcComparison(f.ctx,gcTestActor,'RUN-GCA-TEST',{collectionRef:intent.collectionRef,comparisonRef:saved.result.comparisonRef});expect(reopened.matrix).toEqual(comparison.payload.matrix);
 expect(await f.ctx.store.list({kind:'gc-comparison'})).toHaveLength(1);expect(contentHash((await f.ctx.store.list({kind:'analysis-run'})).map(({recordId,schemaId,payload})=>({recordId,schemaId,payload})))).toBe(before);expect(run).not.toHaveBeenCalled();
 const frozen=contentHash(comparison.payload);const revised=await f.review({...intent,previousRef:saved.result.comparisonRef,title:'Explicit subset revision',selectedPeaks:[1],matches:inspection.matches.filter(m=>m.standardPeak===1)});expect(revised.result.comparisonId).not.toBe(saved.result.comparisonId);expect(contentHash((await readGcComparison(f.ctx,gcTestActor,saved.result.comparisonRef)).payload)).toBe(frozen);
 await expect(inspectGcComparison(f.ctx,'USR-OTHER','RUN-GCA-TEST',{collectionRef:intent.collectionRef})).rejects.toThrow(/unavailable/);
 const access=f.ctx.authorizationService.canAccess.bind(f.ctx.authorizationService);
 vi.spyOn(f.ctx.authorizationService,'canAccess').mockImplementation((actor,action,record,snapshot)=>record.recordId===f.sample.peakId?Promise.resolve(false):access(actor,action,record,snapshot));
 await expect(readGcComparison(f.ctx,gcTestActor,saved.result.comparisonRef)).rejects.toThrow(/unavailable/);
 const inaccessible=await inspectGcComparison(f.ctx,gcTestActor,'RUN-GCA-TEST',{collectionRef:intent.collectionRef});expect(inaccessible.samples[0]!.rows).toEqual([]);expect(inaccessible.matrix!.rows[0]!.cells[inspection.samples[0]!.id]!.area_pa_min).toBeNull();
},120000);

it('rejects stale table evidence and changed original bytes before acceptance',async()=>{
 const {f,intent}=await setup();
 const stale=await f.native.compile({adapter:'gc-review',intent:{...intent,evidenceHash:'0'.repeat(64)}});expect(stale.canAccept).toBe(false);
 const draft=await f.native.compile({adapter:'gc-review',intent});expect(draft.canAccept).toBe(true);
 await writeFile(join(f.source,'SAMPLE.D/FID1A.CH'),'Changed original sample after matrix review.');await expect(f.native.accept(gcTuple(draft))).rejects.toThrow(/changed|review|hash|blocked/i);expect(await f.ctx.store.list({kind:'gc-comparison'})).toHaveLength(0);
},120000);

it('counts a group’s combined peak once and keeps ambiguous or saturated group matches unresolved',()=>{
 const c=context(),group={id:'GRP-A',basis:'unresolved',members:[{compound_ref:{id:'TEST:A'}},{compound_ref:{id:'TEST:B'}}]};
 const grouped={...c,targets:[{...target(1),compoundRef:undefined,group},target(2)]};
 const matrix=buildGcComparisonMatrix(grouped,[1,2],suggestGcMatrixMatches(grouped,[1,2]));
 expect(matrix.rows).toHaveLength(2);expect(matrix.rows[0]!.group).toEqual(group);expect(matrix.rows[0]).not.toHaveProperty('compoundRef');
 expect(matrix.columns.find(c=>c.id==='a')!.denominator).toBe(30);expect(matrix.rows[0]!.cells.a!.selected_area_percent).toBeCloseTo(200/3);
 expect(matrix.rows[0]!.cells.a!.diagnostic).toMatch(/combined measured peak/);
 grouped.samples[0]!.rows.push(peak(4,7,1.01));const ambiguous=suggestGcMatrixMatches(grouped,[1,2]);expect(ambiguous[0]!.samplePeak).toBeNull();
 const unresolved=buildGcComparisonMatrix(grouped,[1,2],ambiguous);expect(unresolved.columns.find(c=>c.id==='a')!.denominator).toBeNull();
 grouped.samples[0]!.rows=[peak(1,20,1,true),peak(2,10)];const saturated=buildGcComparisonMatrix(grouped,[1,2],suggestGcMatrixMatches(grouped,[1,2]));expect(saturated.rows[0]!.cells.a!.area_pa_min).toBeNull();
 expect(()=>buildGcComparisonMatrix(grouped,[1,2],suggestGcMatrixMatches(grouped,[1,2]).map(m=>({...m,samplePeak:1,reason:'Duplicate attempt'})))).toThrow(/distinct/);
});
