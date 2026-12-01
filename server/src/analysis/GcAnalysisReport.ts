import type {GcDecisionSnapshot} from './GcDecisionTypes.js';
import {readFrozenGcResult,frozenGcReportJson,asFrozenReport} from './GcFrozenReports.js';
import type {FastifyInstance} from 'fastify';
import type {AppContext} from '../server.js';
import type {AclSnapshot} from '../security/AuthorizationService.js';
import {contentHash,object,RecordRevisionService} from '../revisions/RecordRevisionService.js';
import {readGcRecord,writeGcRecord,gcPin} from './GcWorkflow.js';
import {readGcComparison,verifyGcComparisonSources} from './GcComparison.js';
import type {GcStandardPin} from './GcAnnotatedStandard.js';

export const GC_REPORT_SCHEMA='https://computable-lab.com/schema/computable-lab/gc-analysis-report.schema.yaml';
export const GC_REPORT_REQUEST='https://computable-lab.com/schema/computable-lab/workflow/gc-analysis-report.schema.yaml';
type Column={id:string;label:string;role:'sample'|'standard-reference';denominator:number|null;diagnostic:string};
type ReportCell={value:number|null;state:string;peak:number|null;diagnostic:string};
type ReportRow={standardPeak:number;label:string;compoundRef?:Record<string,unknown>;group?:Record<string,unknown>;cells:Record<string,ReportCell>};
export interface GcReport {
 kind:'gc-analysis-report';id:string;schemaVersion:1|2;title:string;notes:string;createdAt:string;createdBy:string;
 review:{draftId:string;revision:number};runRef:GcStandardPin;comparisonRef:GcStandardPin;collectionRef:GcStandardPin;annotatedStandardRef?:GcStandardPin;adoption?:Record<string,any>;scope?:ReturnType<typeof import('./GcFrozenReports.js').frozenReportScope>;standardSource?:GcDecisionSnapshot['standard'];evidenceHash:string;
 sampleSources?:Array<{sampleId:string;measurementRef:GcStandardPin;integrationRef?:GcStandardPin;peakArtifactRef?:GcStandardPin}>;
 metric:{id:string;label:string;unit:string;definition:string};includeStandard:boolean;completeness:'complete'|'partial';unresolvedCells:number;summary:string;interpretation:string;columns:Column[];rows:ReportRow[];
}

function reportValues(comparison:Record<string,any>,metricId:string,includeStandard:boolean){
 const metric=(comparison.metrics as GcReport['metric'][]).find(m=>m.id===metricId);if(!metric)throw new Error('Choose a metric declared by the saved comparison.');
 const matrix=object(comparison.matrix),columns=(matrix.columns as Column[]).filter(c=>includeStandard||c.role!=='standard-reference');
 if(!columns.some(c=>c.role==='sample'))throw new Error('A report requires at least one collection sample.');
 const rows=(matrix.rows as Array<Record<string,any>>).map(row=>({standardPeak:row.standardPeak as number,label:String(row.label),...(row.compoundRef?{compoundRef:row.compoundRef as Record<string,unknown>}:row.group?{group:structuredClone(row.group) as Record<string,unknown>}:{}),cells:Object.fromEntries(columns.map(column=>{
  const cell=object(object(row.cells)[column.id]),raw=cell[metricId],value=typeof raw==='number'&&Number.isFinite(raw)?raw:null;
  return [column.id,{value,state:String(cell.state),peak:typeof cell.peak==='number'?cell.peak:null,diagnostic:String(cell.diagnostic||(value===null?(metricId==='selected_area_percent'?column.diagnostic:metricId==='area_percent'?'All-accepted-area percentage unavailable: an accepted area is unusable or the total is not positive.':metricId==='height_pa'?'Measured peak height is missing or invalid.':'The selected metric is unavailable.') :''))}];
 }))}));
 const unresolvedCells=rows.reduce((sum,row)=>sum+Object.values(row.cells).filter(c=>c.value===null||c.state!=='matched').length,0),completeness=unresolvedCells?'partial' as const:'complete' as const;
 const summary=`${completeness==='partial'?'Partial':'Complete'} GC report: ${rows.length} selected compound / group row(s), ${columns.filter(c=>c.role==='sample').length} sample(s), ${metric.label} (${metric.unit}); ${unresolvedCells} unresolved or unusable cell(s).`;
 return {metric,includeStandard,columns,rows,unresolvedCells,completeness,summary,interpretation:String(comparison.interpretation)};
}

export async function inspectGcReport(ctx:AppContext,actor:string,runId:string,input:Record<string,any>){
 const valid=ctx.validator.validate(input,GC_REPORT_REQUEST+'#/$defs/inspection');if(!valid.valid)throw new Error('Choose a saved comparison, metric and reference-column setting.');
 const comparison=await readGcComparison(ctx,actor,input.comparisonRef);
 if(object(comparison.payload.runRef).id!==runId)throw new Error('The comparison belongs to another analysis run.');
 return {...reportValues(comparison.payload,input.metricId,input.includeStandard),comparisonRef:comparison.ref,comparisonTitle:comparison.payload.title};
}

export async function stageGcReport(ctx:AppContext,actor:string,intent:Record<string,any>,now:()=>string){
 if(!String(intent.title??'').trim()||!String(intent.notes??'').trim())throw new Error('Name the report and retain its review notes.');
 const sources=await verifyGcComparisonSources(ctx,actor,intent.comparisonRef,true),comparison=sources.comparison,run=await readGcRecord(ctx,actor,intent.runId,'run');
 if(object(comparison.payload.runRef).id!==run.recordId||!await ctx.authorizationService.canAccess(actor,'write',run))throw new Error('Write access to the comparison’s analysis run is required.');
 const values=reportValues(comparison.payload,intent.metricId,intent.includeStandard);
 if(values.completeness!==intent.completeness)throw new Error('The report completeness differs from the saved comparison. Inspect the report before finishing.');
 const request=String(intent.requestId??''),split=request.lastIndexOf('-');if(split<=0||!/^\d+$/.test(request.slice(split+1)))throw new Error('The report has no native draft identity.');
 const id='GCRPT-'+contentHash([actor,request]).slice(0,24).toUpperCase();
 const payload:GcReport={kind:'gc-analysis-report',id,schemaVersion:1,title:intent.title,notes:intent.notes,createdAt:now(),createdBy:actor,review:{draftId:request.slice(0,split),revision:Number(request.slice(split+1))},runRef:await gcPin(ctx,actor,run,now),comparisonRef:comparison.ref,collectionRef:comparison.payload.collectionRef as GcStandardPin,annotatedStandardRef:comparison.payload.annotatedStandardRef as GcStandardPin,evidenceHash:String(comparison.payload.evidenceHash),sampleSources:sources.collection.payload.samples.map(m=>({sampleId:m.id,measurementRef:m.measurementRef,...(m.integrationRef?{integrationRef:m.integrationRef}:{}),...(m.peakArtifactRef?{peakArtifactRef:m.peakArtifactRef}:{})})),...values};
 const record=await writeGcRecord(ctx,actor,{recordId:id,schemaId:GC_REPORT_SCHEMA,payload}),ref=await gcPin(ctx,actor,record,now);
 return {reportId:id,reportRef:ref,reportRevisionId:ref.revisionRef.id,comparisonId:comparison.record.recordId,summary:values.summary+' The reviewed comparison is retained; source integrations are unchanged.',recordFields:[{label:'Report',value:payload.title},{label:'Completion',value:values.summary},{label:'Metric definition',value:values.metric.definition},{label:'Reference column',value:intent.includeStandard?'Included, clearly marked as reference':'Omitted'},{label:'Source comparison',value:comparison.record.recordId+' @ '+comparison.ref.revisionRef.id},{label:'Review notes',value:payload.notes}]};
}

/** A report is admitted by its exact native receipt and source comparison, never by a browser flag. */
export async function readGcReport(ctx:AppContext,actor:string,raw:unknown,full=false,snapshot?:AclSnapshot){
 const acl=snapshot??await ctx.authorizationService.buildAclSnapshot();
 if(!ctx.validator.validate(raw,GC_REPORT_SCHEMA+'#/$defs/reference').valid)throw new Error('Choose an accepted, revision-pinned GC report.');
 const ref=raw as GcStandardPin,record=await readGcRecord(ctx,actor,ref.id,'gc-analysis-report',acl);
 await readGcRecord(ctx,actor,ref.revisionRef.id,'record-revision',acl);const frozen=await new RecordRevisionService(ctx.store).read(ref.revisionRef,ref.id),payload=frozen.payload.snapshot as unknown as GcReport;
 if(!ctx.validator.validate(payload,GC_REPORT_SCHEMA).valid||contentHash(record.payload)!==frozen.payload.contentHash)throw new Error('The accepted GC report changed.');
 if(payload.schemaVersion===2){const saved=await readFrozenGcResult(ctx,actor,raw,'report');return {...saved,payload:asFrozenReport(saved.payload),sources:null};}
 const receipt=object((await readGcRecord(ctx,actor,payload.review.draftId,'form-draft',acl)).payload),compiled=object(receipt.compiled),writes=compiled.writes;
 if(receipt.status!=='accepted'||receipt.revision!==payload.review.revision||object(receipt.input).adapter!=='gc-review'||object(object(receipt.input).intent).operation!=='finish-gc-comparison'||!Array.isArray(writes)||!writes.some(w=>object(w).recordId===ref.id&&contentHash(object(w).payload)===contentHash(payload))||contentHash(object(compiled.result).reportRef)!==contentHash(ref))throw new Error('The GC report has no matching accepted completion receipt.');
 const comparison=await readGcComparison(ctx,actor,payload.comparisonRef,acl),sources=full?await verifyGcComparisonSources(ctx,actor,payload.comparisonRef,true,acl):null,p=comparison.payload;
 if(object(p.runRef).id!==payload.runRef.id||contentHash(p.collectionRef)!==contentHash(payload.collectionRef)||contentHash(p.annotatedStandardRef)!==contentHash(payload.annotatedStandardRef)||p.evidenceHash!==payload.evidenceHash)throw new Error('The GC report source lineage changed.');
 return {record,ref,payload,sources};
}

export async function listGcReports(ctx:AppContext,actor:string,runId:string,snapshot?:AclSnapshot){
 const acl=snapshot??await ctx.authorizationService.buildAclSnapshot(),reports=[];
 for(const record of await ctx.store.list({kind:'gc-analysis-report'})){
  const p=object(record.payload);if(object(p.runRef).id!==runId||!await ctx.authorizationService.canAccess(actor,'read',record,acl))continue;
  const receipt=await ctx.store.get(String(object(p.review).draftId));if(!receipt||!await ctx.authorizationService.canAccess(actor,'read',receipt,acl)||object(receipt.payload).status!=='accepted')continue;
  const ref=object(object(object(receipt.payload).compiled).result).reportRef;
  try{const saved=await readGcReport(ctx,actor,ref,false,acl);reports.push({ref:saved.ref,title:saved.payload.title,createdAt:saved.payload.createdAt,completeness:saved.payload.completeness,metric:saved.payload.metric,summary:saved.payload.summary,available:true})}
  catch(error){reports.push({ref,title:String(p.title),available:false,diagnostic:(error as Error).message})}
 }
 return reports;
}

const html=(value:unknown)=>String(value??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]!));
/** Quote text and neutralize spreadsheet formulas; real numeric negatives remain numbers. */
export function gcCsvCell(value:unknown){
 if(value===null||value===undefined)return '';
 if(typeof value==='number')return Number.isFinite(value)?String(value):'';
 let text=String(value);if(/^\s*[=+\-@]/.test(text)||/^[\t\r\n]/.test(text))text="'"+text;
 return '"'+text.replaceAll('"','""')+'"';
}
export function gcReportCsv(report:GcReport,ref:GcStandardPin){
 const headers=['compound','compound_id','standard_peak','metric','unit',...report.columns.flatMap(c=>[c.label+' ['+c.id+']',c.label+' state',c.label+' diagnostic',c.label+' selected_area_denominator_pa_min']),'report_id','report_revision','comparison_id','comparison_revision','report_completeness','metric_definition','review_notes','collection_id','collection_revision','annotated_standard_id','annotated_standard_revision','sample_source_versions','identity_kind','group_id','group_basis','group_members','group_quantity_scope'];
 if(report.schemaVersion===2)headers.push('scientific_decision_hash','scientific_save_evidence','scientific_scope');
 const rows=report.rows.map(row=>[row.label,object(row.compoundRef).id??'',row.standardPeak,report.metric.id,report.metric.unit,...report.columns.flatMap(c=>{const cell=row.cells[c.id]!;return [cell.value,cell.state,cell.diagnostic,c.denominator]}),report.id,ref.revisionRef.id,report.comparisonRef.id,report.comparisonRef.revisionRef.id,report.completeness,report.metric.definition,report.notes,report.collectionRef.id,report.collectionRef.revisionRef.id,report.annotatedStandardRef?.id??'',report.annotatedStandardRef?.revisionRef.id??'',JSON.stringify(report.sampleSources??[]),row.group?'co-eluting-group':row.compoundRef?'compound':'',object(row.group).id??'',object(row.group).basis??'',row.group?JSON.stringify(row.group.members):'',row.group?'Combined measured peak only; member amounts are not determined.':'',...(report.schemaVersion===2?[report.adoption?.decisionHash??'',report.adoption?JSON.stringify(report.adoption):'',report.scope?JSON.stringify(report.scope):'']:[])]);
 return [headers,...rows].map(row=>row.map(gcCsvCell).join(',')).join('\r\n')+'\r\n';
}
/** Standard declarations are retained as provenance, never applied as sample allocations. */
export function gcGroupDescription(group:Record<string,unknown>){
 const members=(Array.isArray(group.members)?group.members:[]).map(raw=>{const m=object(raw),ref=object(m.compound_ref);return String(ref.label??ref.id)+(m.declared_fraction!==undefined?' (standard declared fraction '+m.declared_fraction+')':'')}).join('; ');
 return 'Co-eluting group: combined measured peak only; member amounts are not determined. Standard basis: '+String(group.basis)+'. Members: '+members;
}

export function gcReportHtml(report:GcReport,ref:GcStandardPin){
 const pin=(label:string,p:GcStandardPin)=>'<li>'+html(label)+': '+html(p.id)+' @ '+html(p.revisionRef.id)+'</li>';
 return '<!doctype html><html lang="en"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>'+html(report.title)+'</title><style>body{font:15px system-ui;margin:2rem;color:#171b22}table{border-collapse:collapse;width:100%;font-variant-numeric:tabular-nums}th,td{padding:.5rem;border:1px solid #aaa;text-align:right}th:first-child{text-align:left}small{display:block;font-size:.8rem;font-weight:normal}.scroll{overflow:auto}p,li{overflow-wrap:anywhere;white-space:pre-wrap}@media print{body{margin:0;font-size:10pt}.scroll{overflow:visible}thead{display:table-header-group}tr{break-inside:avoid}@page{size:landscape}}</style><h1>'+html(report.title)+'</h1><p>'+html(report.summary)+'</p><p>Saved by '+html(report.createdBy)+' · '+html(report.createdAt)+'</p><p>'+html(report.metric.definition)+'</p><div class="scroll"><table><caption>'+html(report.metric.label)+' ('+html(report.metric.unit)+')</caption><thead><tr><th scope="col">Compound</th>'+report.columns.map(c=>'<th scope="col">'+html(c.label)+'<small>'+html(c.role==='standard-reference'?'Reference only':'Sample')+'</small><small>Selected area: '+html(c.denominator??'unresolved')+' pA·min</small></th>').join('')+'</tr></thead><tbody>'+report.rows.map(row=>'<tr><th scope="row">'+html(row.label)+'<small>'+html(object(row.compoundRef).id??object(row.group).id)+'</small>'+(row.group?'<small>'+html(gcGroupDescription(row.group))+'</small>':'')+'</th>'+report.columns.map(c=>{const cell=row.cells[c.id]!;return '<td>'+html(cell.value??'Unresolved')+'<small>'+html(cell.state??'')+'</small>'+(cell.diagnostic?'<small>'+html(cell.diagnostic)+'</small>':'')+'</td>'}).join('')+'</tr>').join('')+'</tbody></table></div><h2>Interpretation and review</h2><p>'+html(report.interpretation)+'</p><p>'+html(report.notes)+'</p><h2>Pinned sources</h2><ul>'+pin('Report',ref)+pin('Comparison',report.comparisonRef)+pin('Sample collection',report.collectionRef)+(report.annotatedStandardRef?pin('Annotated standard',report.annotatedStandardRef):'<li>Provisional reference; no adopted compound identities asserted.</li>')+(report.sampleSources??[]).map(s=>pin(s.sampleId+' measurement',s.measurementRef)+(s.integrationRef?pin(s.sampleId+' integration',s.integrationRef):'')+(s.peakArtifactRef?pin(s.sampleId+' peak table',s.peakArtifactRef):'')).join('')+'</ul><p>Evidence hash: '+html(report.evidenceHash)+'</p>'+(report.adoption?'<h2>Scientific Save evidence</h2><pre>'+html(JSON.stringify(report.adoption,null,2))+'</pre><h2>Scope, exclusions, and parameters used</h2><pre>'+html(JSON.stringify(report.scope,null,2))+'</pre>':'')+'</html>';
}

export async function exportGcReport(ctx:AppContext,actor:string,runId:string,id:string,format:string){
 if(!['csv','json','html'].includes(format))throw new Error('Choose CSV, JSON or printable HTML.');
 const record=await readGcRecord(ctx,actor,id,'gc-analysis-report'),p=object(record.payload),receipt=await readGcRecord(ctx,actor,object(p.review).draftId,'form-draft');
 const ref=object(object(receipt.payload).compiled).result,saved=await readGcReport(ctx,actor,object(ref).reportRef,true);
 if(saved.payload.runRef.id!==runId)throw new Error('The report belongs to another analysis run.');
 if(saved.payload.schemaVersion===2){const content=format==='json'?JSON.stringify(await frozenGcReportJson(ctx,actor,saved.ref),null,2)+'\n':format==='csv'?gcReportCsv(saved.payload,saved.ref):gcReportHtml(saved.payload,saved.ref);return {content,contentType:format==='json'?'application/json; charset=utf-8':format==='csv'?'text/csv; charset=utf-8':'text/html; charset=utf-8',filename:saved.payload.id+'.'+format};}
 const sources=saved.sources;if(!sources)throw new Error('Verified report sources are unavailable.');
 let content:string;
 if(format==='csv')content=gcReportCsv(saved.payload,saved.ref);
 else if(format==='html')content=gcReportHtml(saved.payload,saved.ref);
 else{
  const revisions=new RecordRevisionService(ctx.store),integrations=[];
  for(const member of sources.collection.payload.samples){
   let integration=null;
   if(member.integrationRef){await readGcRecord(ctx,actor,member.integrationRef.revisionRef.id,'record-revision');const snapshot=await revisions.read(member.integrationRef.revisionRef,member.integrationRef.id),payload=object(snapshot.payload.snapshot);integration={ref:member.integrationRef,parameters:payload.parameters,engineProvenance:payload.engineProvenance}}
   integrations.push({sampleId:member.id,integration});
  }
  content=JSON.stringify({format:'computable-lab-gc-analysis-report',version:1,reportRef:saved.ref,report:saved.payload,comparison:sources.comparison.payload,collection:sources.collection.payload,annotatedStandard:sources.standard.payload,sampleIntegrations:integrations},null,2)+'\n';
 }
 return {content,contentType:format==='csv'?'text/csv; charset=utf-8':format==='html'?'text/html; charset=utf-8':'application/json; charset=utf-8',filename:saved.payload.id+'.'+format};
}

export function registerGcReportRoutes(app:FastifyInstance,ctx:AppContext){
 app.post<{Params:{runId:string};Body:Record<string,unknown>}>('/runs/:runId/gc-report/inspect',async(request,reply)=>{
  reply.header('Cache-Control','no-store');const actor=await ctx.localIdentityService.resolveRequestUser(request);if(!actor.userId)return reply.code(401).send({error:'UNAUTHENTICATED'});
  try{return await inspectGcReport(ctx,actor.userId,request.params.runId,request.body)}catch(error){return reply.code(422).send({error:'GC_REPORT_UNAVAILABLE',message:(error as Error).message})}
 });
 app.get<{Params:{runId:string;reportId:string};Querystring:{format?:string}}>('/runs/:runId/gc-reports/:reportId/download',async(request,reply)=>{
  reply.header('Cache-Control','no-store').header('X-Content-Type-Options','nosniff').header('Content-Security-Policy',"default-src 'none'; style-src 'unsafe-inline'; frame-ancestors 'none'; sandbox");
  const actor=await ctx.localIdentityService.resolveRequestUser(request);if(!actor.userId)return reply.code(401).send({error:'UNAUTHENTICATED'});
  try{if(Object.keys(request.query).some(key=>key!=='format'))throw new Error('Unsupported report download option.');const file=await exportGcReport(ctx,actor.userId,request.params.runId,request.params.reportId,request.query.format??'csv');return reply.type(file.contentType).header('Content-Disposition','attachment; filename="'+file.filename+'"').send(file.content)}catch(error){return reply.code(422).send({error:'GC_REPORT_UNAVAILABLE',message:(error as Error).message})}
 });
}
