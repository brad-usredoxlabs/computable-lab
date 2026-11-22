import {recordHarness,create} from '../contracts/recordHarness.js';
import {SequenceService} from './SequenceService.js';
import {FormDraftService} from '../drafts/FormDraftService.js';
import {object} from '../revisions/RecordRevisionService.js';
import {declaration} from './conservationTestFixtures.js';
import {createRecordStore} from '../store/RecordStoreImpl.js';
import {AuthorizationService} from '../security/AuthorizationService.js';
import {DEFAULT_CONFIG} from '../config/types.js';
const fixtures:Array<Awaited<ReturnType<typeof recordHarness>>>=[],actor='USR-CONTRACT',base='https://computable-lab.com/schema/computable-lab/';
export async function closeRegionFixtures(){await Promise.all(fixtures.splice(0).map(f=>f.close()))}
export async function regionFixture(){
 const h=await recordHarness();fixtures.push(h);
 h.ctx.store=createRecordStore(h.ctx.repoAdapter,h.ctx.validator,h.ctx.lintEngine,{appendOnlyKinds:DEFAULT_CONFIG.server.appendOnlyKinds??[]});
 h.ctx.authorizationService=new AuthorizationService(h.ctx.store);
 const service=new SequenceService(h.ctx,actor);
 const project=await create(h.ctx,'study',{kind:'study',recordId:'STU-REGIONS',title:'Region contract',shortSlug:'region-contract'});await h.ctx.authorizationService.ensureOwnerPolicy(project,actor);
 const refs:Record<string,unknown>[]=[];
 for(const [i,residues] of ['AACGT','AATGT','CCCAA'].entries())refs.push(await service.apply({operation:'save_sequence',requestId:'source-'+i,sequence:{label:'Source '+i,alphabet:'iupac_dna',topology:'linear',residues,links:{studyId:project.recordId},source:{accession:'TEST'+i+'.1',url:'https://example.test/source/'+i,retrievedAt:'2026-11-22T12:00:00Z'}}}));
 const rows=['-AACG-T','-AATG-T','-CCC-AA'].map((aligned,i)=>{let position=0;return {sequenceId:String(refs[i]!.recordId),revisionId:object(refs[i]!.revisionRef).id as string,aligned,coordinateMap:[...aligned].map(c=>c==='-'?null:++position)}});
 const method=await service.save({kind:'analysis-revision',id:'ANREV-REGION-FIXTURE',title:'Synthetic alignment fixture (not a real-engine proof)',entryScript:'# fixture',sdkVersion:'0.1.0'},base+'analysis-revision.schema.yaml');
 const run=await service.save({kind:'analysis-run',id:'ANR-REGION-FIXTURE',title:'Explicit synthetic alignment',status:'succeeded',revisionRef:{kind:'record',id:method.recordId,type:'analysis-revision'},outputManifest:{artifacts:[{name:'alignment',dataKind:'alignment',value:rows}],artifactRefs:{alignment:{artifactRecordId:'AOUT-REGION-FIXTURE'}}}},base+'analysis-run.schema.yaml');
 const artifact=await service.save({kind:'analysis-output-artifact',id:'AOUT-REGION-FIXTURE',title:'Pinned alignment fixture',name:'alignment',runRef:{kind:'record',type:'analysis-run',id:run.recordId},dataKind:'alignment',inlineValue:rows},base+'analysis-output-artifact.schema.yaml');
 const groups={target:rows.slice(0,2).map(r=>r.sequenceId),outgroup:[rows[2]!.sequenceId],excluded:[]};
 const intent={operation:'save_conservation_intervals',requestId:'regions-original',label:'Discriminatory regions',alignmentRef:{kind:'record',type:'analysis-output-artifact',id:artifact.recordId},declaration:declaration('target_outgroup_separation_v1',{groups}),regions:[{start:2,end:3},{start:4,end:5},{start:1,end:1}]};
 return {...h,service,project,refs,rows,run,artifact,intent,native:new FormDraftService(h.ctx,actor)};
}
