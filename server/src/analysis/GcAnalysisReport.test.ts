import type {RecordEnvelope} from "../store/types.js";
import {afterEach,expect,it,vi} from 'vitest';
import {writeFile} from 'node:fs/promises';
import {join} from 'node:path';
import Fastify from 'fastify';
import {gcAnalysisHarness,gcTestActor,gcTuple} from '../contracts/gcAnalysisHarness.js';
import {inspectGcComparison} from './GcComparison.js';
import {inspectGcReport,readGcReport,exportGcReport,gcCsvCell,gcReportHtml,gcReportCsv,gcReportMarkdown,gcSampleSummary,registerGcReportRoutes} from './GcAnalysisReport.js';
import {contentHash,object} from '../revisions/RecordRevisionService.js';
import {readGcAnalysisResults} from './GcAnalysis.js';
import {AnalysisRunner} from './analysisRunner.js';
const fixtures:Array<Awaited<ReturnType<typeof gcAnalysisHarness>>>=[];
afterEach(async()=>{vi.restoreAllMocks();for(const f of fixtures.splice(0))await f.close()});
async function setup(partial=false){
 const f=await gcAnalysisHarness();fixtures.push(f);
 const collection=await f.review({operation:'save-gc-sample-collection',runId:'RUN-GCA-TEST',annotatedStandardRef:f.standard.annotatedStandardRef,title:'Synthetic report inputs',samples:[{measurementId:f.sample.measurementId,analysisRunId:f.sample.analysisRunId}]});
 const inspected=await inspectGcComparison(f.ctx,gcTestActor,'RUN-GCA-TEST',{collectionRef:collection.result.collectionRef});
 const comparison=await f.review({operation:'save-gc-comparison',runId:'RUN-GCA-TEST',collectionRef:collection.result.collectionRef,evidenceHash:inspected.evidenceHash,selectedPeaks:inspected.selectedPeaks,matches:partial?inspected.matches.map(m=>({...m,samplePeak:null})):inspected.matches,title:'Reviewed synthetic comparison',notes:'Only the selected compound areas are represented.'});
 const intent={operation:'finish-gc-comparison',runId:'RUN-GCA-TEST',comparisonRef:comparison.result.comparisonRef,title:'My GC report',notes:'Provisional measured identities; selected subset only.',metricId:'selected_area_percent',includeStandard:false,completeness:partial?'partial':'complete'};
 return {f,collection,comparison,intent};
}

it('neutralizes spreadsheet text formulas and escapes every user-authored HTML field without changing numeric negatives or zero',()=>{
 expect(gcCsvCell('  =SUM(A1:A2)')).toBe('"\'  =SUM(A1:A2)"');expect(gcCsvCell('@IMPORT')).toBe('"\'@IMPORT"');expect(gcCsvCell('\tbad')).toBe('"\'\tbad"');expect(gcCsvCell('a,"b"')).toBe('"a,""b"""');expect(gcCsvCell(-2)).toBe('-2');expect(gcCsvCell(0)).toBe('0');expect(gcCsvCell(null)).toBe('');
 const pin={id:'SAFE',revisionRef:{id:'REV'}},report={title:'<script>alert(1)</script>',summary:'<img onerror=bad>',createdBy:'<user>',createdAt:'now',metric:{label:'Area',unit:'%',definition:'a < b'},columns:[{id:'a',label:'<sample>',role:'sample',denominator:1}],rows:[{label:'<compound>',compoundRef:{id:'<id>'},cells:{a:{value:0,diagnostic:'<unsafe>'}}}],interpretation:'A & B',notes:'<script>bad</script>',comparisonRef:pin,collectionRef:pin,annotatedStandardRef:pin,evidenceHash:'hash'};
 const legacy=gcReportCsv({...report,rows:[{...report.rows[0],compoundRef:undefined}]} as any,pin as any);expect(legacy.trim().split('\r\n')[1]).toMatch(/,"","",0,1,,$/);
 const text=gcReportHtml(report as any,pin as any);expect(text).not.toContain('<script>');expect(text).toContain('&lt;compound&gt;');expect(text).toContain('&lt;sample&gt;');expect(text).toContain('<td>0');expect(text).toContain('A &amp; B');
});

it('derives the sample summary from report cells and escapes scientist-entered Markdown safely',()=>{
 const pin={id:'SAFE',revisionRef:{id:'REV'}},metric={id:'area_pa_min',label:'Integrated area',unit:'pA·min',definition:'a | b `c`'};
 const report={kind:'gc-analysis-report',id:'GCRPT-TEST',schemaVersion:1,title:'My|Report',notes:'line\nbreak',createdAt:'now',createdBy:'sci',runRef:{id:'RUN-X',revisionRef:{id:'R'}},review:{draftId:'D',revision:1},comparisonRef:pin,collectionRef:pin,evidenceHash:'h',metric,includeStandard:false,completeness:'partial',unresolvedCells:0,summary:'s',interpretation:'i',columns:[{id:'standard-reference',label:'Std',role:'standard-reference',denominator:null,diagnostic:''},{id:'EGG1',label:'E|GG',role:'sample',denominator:100,diagnostic:''},{id:'EGG2',label:'EGG2',role:'sample',denominator:400,diagnostic:''},{id:'EGG3',label:'EGG3',role:'sample',denominator:400,diagnostic:''}],rows:[{standardPeak:1,label:'Peak|1',compoundRef:{id:'CMP|1'},cells:{'standard-reference':{value:999,state:'matched',peak:1,diagnostic:''},EGG1:{value:20,state:'matched',peak:1,diagnostic:''},EGG2:{value:10,state:'matched',peak:1,diagnostic:''},EGG3:{value:15,state:'matched',peak:1,diagnostic:''}}},{standardPeak:2,label:'Missing',cells:{'standard-reference':{value:null,state:'unresolved',peak:null,diagnostic:''},EGG1:{value:null,state:'unresolved',peak:null,diagnostic:''},EGG2:{value:5,state:'excluded',peak:2,diagnostic:'Excluded'},EGG3:{value:null,state:'matched',peak:null,diagnostic:'denominator'}}}]} as any;
 const summary=gcSampleSummary(report);expect(summary.rows[0]).toMatchObject({contributing:3,total:3,mean:15});expect(summary.rows[0]!.cvPercent).toBeCloseTo(33.33333333333333,8);expect(summary.rows[1]).toMatchObject({contributing:0,total:3,mean:null});
 const md=gcReportMarkdown(report,pin as any);
 expect(md).toContain('# My\\|Report');expect(md).toContain('E\\|GG');expect(md).toContain('Peak\\|1');expect(md).not.toContain('\nbreak');expect(md).toContain('a \\| b \\`c\\`');
 expect(md).toContain('Contributing | Total samples');expect(md).toContain('| 3 | 3 | 15 | 33.33 |');expect(md).toContain('unavailable');expect(md).toContain('never zero');expect(md).toContain('Sample acquisitions');expect(md).toContain('RUN-X');expect(md).toContain('REV');
 const csv=gcReportCsv(report,pin as any);const [header,...rows]=csv.trim().split('\r\n');expect(header.endsWith('"sample_summary_contributing","sample_summary_total","sample_summary_mean","sample_summary_cv_percent"')).toBe(true);expect(rows[0]!.endsWith(',3,3,15,'+String(summary.rows[0]!.cvPercent))).toBe(true);expect(rows[1]!.endsWith(',0,3,,')).toBe(true);
 const html=gcReportHtml(report,pin as any);expect(html).toContain('CV (%)');expect(html).toContain('33.33');expect(html).toContain('Unavailable');expect(html).toContain('999');
});

it('previews and rejects without publishing; accepts once and exports the exact saved values and pinned evidence without integration',async()=>{
 const {f,comparison,intent}=await setup(),execute=vi.spyOn(AnalysisRunner.prototype,'executeRun'),before=contentHash(await f.ctx.store.list()),preview=await inspectGcReport(f.ctx,gcTestActor,'RUN-GCA-TEST',{comparisonRef:intent.comparisonRef,metricId:intent.metricId,includeStandard:false});
 expect(preview.completeness).toBe('complete');expect(preview.columns).toHaveLength(1);expect(contentHash(await f.ctx.store.list())).toBe(before);
 const draft=await f.native.compile({adapter:'gc-review',intent});expect(draft.canAccept,JSON.stringify(draft.diagnostics)).toBe(true);expect(await f.ctx.store.list({kind:'gc-analysis-report'})).toHaveLength(0);await f.native.reject(gcTuple(draft));
 const saved=await f.review(intent);expect(await f.native.accept(gcTuple(saved.draft))).toEqual(saved.result);expect(await f.ctx.store.list({kind:'gc-analysis-report'})).toHaveLength(1);
 const report=await readGcReport(f.ctx,gcTestActor,saved.result.reportRef),recordHash=contentHash(report.payload),json=JSON.parse((await exportGcReport(f.ctx,gcTestActor,'RUN-GCA-TEST',String(saved.result.reportId),'json')).content);
 const sampleId=report.payload.columns[0]!.id,expected=json.comparison.matrix.rows[0].cells[sampleId].selected_area_percent;expect(expected).toBeCloseTo(200/3);expect(report.payload.rows[0]!.cells[sampleId]!.value).toBe(expected);expect(json.report.rows[0].cells[sampleId].value).toBe(expected);expect(json.comparison.id).toBe(comparison.result.comparisonId);expect(json.annotatedStandard.id).toBe(object(f.standard.annotatedStandardRef).id);expect(json.sampleIntegrations[0].integration.parameters).toBeDefined();expect(json.sampleIntegrations[0].integration.engineProvenance.engineRecordId).toBe('ENG-PEAKINTEG-2-1');
 const csv=await exportGcReport(f.ctx,gcTestActor,'RUN-GCA-TEST',report.record.recordId,'csv');expect(csv.content).toContain(String(expected));expect(csv.content).toContain(report.payload.id);expect(csv.content).not.toContain('Standard (reference)');
 const html=await exportGcReport(f.ctx,gcTestActor,'RUN-GCA-TEST',report.record.recordId,'html');expect(html.content).toContain('Pinned sources');expect(html.content).toContain(report.payload.comparisonRef.revisionRef.id);expect((await readGcAnalysisResults(f.ctx,gcTestActor,'RUN-GCA-TEST')).verified).toBe(true);
 const app=Fastify();f.ctx.localIdentityService={resolveRequestUser:async(request:any)=>({userId:request.headers['x-user-id']??gcTestActor})} as any;registerGcReportRoutes(app,f.ctx);
 try{
  const response=await app.inject({method:'GET',url:`/runs/RUN-GCA-TEST/gc-reports/${report.record.recordId}/download?format=csv`});expect(response.statusCode,response.body).toBe(200);expect(response.body).toBe(csv.content);expect(response.headers['content-disposition']).toContain('attachment;');expect(response.headers['cache-control']).toBe('no-store');
  const wrong=await app.inject({method:'GET',url:`/runs/RUN-OTHER/gc-reports/${report.record.recordId}/download?format=json`});expect(wrong.statusCode).toBe(422);
  const denied=await app.inject({method:'GET',url:`/runs/RUN-GCA-TEST/gc-reports/${report.record.recordId}/download?format=json`,headers:{'x-user-id':'USR-OTHER'}});expect(denied.statusCode).toBe(422);expect(denied.body).not.toContain('sampleIntegrations');
 }finally{await app.close()}
 const originalRun=(await f.ctx.store.get(f.sample.analysisRunId))!;
 const queued=await f.review({operation:'integrate-gc',measurementId:f.sample.measurementId,parameters:object(originalRun.payload).parameters});const run=(await f.ctx.store.get(String(queued.result.analysisRunId)))!;await f.ctx.store.update({envelope:{...run,payload:{...run.payload,status:'failed'}},actor:gcTestActor});
 expect(contentHash((await readGcReport(f.ctx,gcTestActor,saved.result.reportRef)).payload)).toBe(recordHash);expect((await exportGcReport(f.ctx,gcTestActor,'RUN-GCA-TEST',report.record.recordId,'csv')).content).toBe(csv.content);expect(execute).not.toHaveBeenCalled();
 const access=f.ctx.authorizationService.canAccess.bind(f.ctx.authorizationService);vi.spyOn(f.ctx.authorizationService,'canAccess').mockImplementation((actor,action,record,snapshot)=>record.recordId===f.sample.peakId?Promise.resolve(false):access(actor,action,record,snapshot));await expect(exportGcReport(f.ctx,gcTestActor,'RUN-GCA-TEST',report.record.recordId,'json')).rejects.toThrow(/unavailable/);
},120000);

it('retains explicit partial reports with null cells and never certifies incomplete analysis',async()=>{
 const {f,intent}=await setup(true),incorrect=await f.native.compile({adapter:'gc-review',intent:{...intent,completeness:'complete'}});expect(incorrect.canAccept).toBe(false);
 const saved=await f.review(intent),report=await readGcReport(f.ctx,gcTestActor,saved.result.reportRef);expect(report.payload.completeness).toBe('partial');expect(report.payload.unresolvedCells).toBe(2);expect(Object.values(report.payload.rows[0]!.cells)[0]!.value).toBeNull();
 const csv=await exportGcReport(f.ctx,gcTestActor,'RUN-GCA-TEST',report.record.recordId,'csv');expect(csv.content).toContain('"%",,"unresolved"');expect(csv.content).toContain('unresolved');expect((await readGcAnalysisResults(f.ctx,gcTestActor,'RUN-GCA-TEST')).verified).toBe(false);
 const withReference=await inspectGcReport(f.ctx,gcTestActor,'RUN-GCA-TEST',{comparisonRef:intent.comparisonRef,metricId:'area_pa_min',includeStandard:true});expect(withReference.columns[0]!.role).toBe('standard-reference');expect(withReference.rows[0]!.cells['standard-reference']!.value).toBe(10);
},120000);

it('blocks changed original bytes before report acceptance and before later export while retaining the accepted record',async()=>{
 const {f,intent}=await setup(),saved=await f.review(intent),hash=contentHash((await f.ctx.store.get(String(saved.result.reportId)))!.payload),draft=await f.native.compile({adapter:'gc-review',intent:{...intent,title:'Second report review'}});expect(draft.canAccept).toBe(true);
 await writeFile(join(f.source,'SAMPLE.D/FID1A.CH'),'Changed after report review.');await expect(f.native.accept(gcTuple(draft))).rejects.toThrow(/changed|hash|review|blocked/i);await expect(exportGcReport(f.ctx,gcTestActor,'RUN-GCA-TEST',String(saved.result.reportId),'csv')).rejects.toThrow(/changed|hash|integrity/i);expect(contentHash((await f.ctx.store.get(String(saved.result.reportId)))!.payload)).toBe(hash);expect((await readGcAnalysisResults(f.ctx,gcTestActor,'RUN-GCA-TEST')).verified).toBe(false);
},120000);

// Repository HEAD advances when a report is saved. Compare original record
// content and source tokens, without treating that transport location as a run edit.
function scientificRuns(rows:RecordEnvelope[]){return rows.map(raw=>{const record=structuredClone(raw);if(record.meta)delete record.meta.gitCommit;return record}).sort((a,b)=>a.recordId.localeCompare(b.recordId))}
it.each(['unresolved','declared-fraction'] as const)('retains %s groups as one measured row across matching, native saves, reports and all exports',async basis=>{
 const f=await gcAnalysisHarness(basis);fixtures.push(f);const second=await f.integration('GROUP-SECOND',[5,15]);
 const collection=await f.review({operation:'save-gc-sample-collection',runId:'RUN-GCA-TEST',annotatedStandardRef:f.standard.annotatedStandardRef,title:'Grouped measurements',samples:[{measurementId:f.sample.measurementId,analysisRunId:f.sample.analysisRunId},{measurementId:second.measurementId,analysisRunId:second.analysisRunId}]});
 const before=contentHash(scientificRuns(await f.ctx.store.list({kind:'analysis-run'}))),i=await inspectGcComparison(f.ctx,gcTestActor,'RUN-GCA-TEST',{collectionRef:collection.result.collectionRef});
 expect(i.compounds.find(c=>c.standardPeak===1)).toMatchObject({supported:true,group:{id:'GRP-SYNTHETIC',basis}});expect([...i.selectedPeaks].sort()).toEqual([1,2]);
 const group=i.compounds.find(c=>c.standardPeak===1)!.group!;expect(group.members).toHaveLength(2);expect(i.matrix!.rows).toHaveLength(2);
 const comparison=await f.review({operation:'save-gc-comparison',runId:'RUN-GCA-TEST',collectionRef:collection.result.collectionRef,evidenceHash:i.evidenceHash,selectedPeaks:i.selectedPeaks,matches:i.matches,title:'Combined group areas',notes:'Reviewed group-level matches; member quantities are unknown.'});
 const report=await f.review({operation:'finish-gc-comparison',runId:'RUN-GCA-TEST',comparisonRef:comparison.result.comparisonRef,title:'Combined group report',notes:'Standard fractions are not sample fractions.',metricId:'selected_area_percent',includeStandard:true,completeness:'complete'});
 const accepted=await readGcReport(f.ctx,gcTestActor,report.result.reportRef),row=accepted.payload.rows.find(r=>r.standardPeak===1)!,sampleId=i.samples[0]!.id,otherId=i.samples[1]!.id;
 expect(row.group).toEqual(group);expect(row).not.toHaveProperty('compoundRef');expect(row.cells[sampleId]!.value).toBeCloseTo(200/3);expect(row.cells[otherId]!.value).toBe(25);
 expect(accepted.payload.columns.find(c=>c.id===sampleId)!.denominator).toBe(30);expect(row.cells[sampleId]!.diagnostic).toMatch(/member amounts are not determined/);
 const json=JSON.parse((await exportGcReport(f.ctx,gcTestActor,'RUN-GCA-TEST',String(report.result.reportId),'json')).content);expect(json.report.rows).toHaveLength(2);expect(json.report.rows.find((r:any)=>r.group).group).toEqual(group);expect(json.comparison.matrix.rows.find((r:any)=>r.group).group).toEqual(group);expect(json.report.rows.find((r:any)=>r.group).cells[sampleId].value).toBe(row.cells[sampleId]!.value);
 const csv=(await exportGcReport(f.ctx,gcTestActor,'RUN-GCA-TEST',String(report.result.reportId),'csv')).content;expect(csv).toContain('group_members');expect(csv).toContain('GRP-SYNTHETIC');expect(csv).toContain('co-eluting-group');expect(csv).toContain(basis);
 const html=(await exportGcReport(f.ctx,gcTestActor,'RUN-GCA-TEST',String(report.result.reportId),'html')).content;expect(html).toContain('Co-eluting group: combined measured peak only');expect(html).toContain('Synthetic C');expect(html).toContain('Standard basis: '+basis);
 expect(contentHash(scientificRuns(await f.ctx.store.list({kind:'analysis-run'})))).toBe(before);
},120000);
