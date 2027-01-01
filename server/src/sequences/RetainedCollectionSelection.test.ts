import {afterEach,expect,it} from 'vitest';
import {regionFixture,closeRegionFixtures} from './conservationNativeFixture.js';
import {contentHash,object} from '../revisions/RecordRevisionService.js';
afterEach(closeRegionFixtures);
it('pins search query, bounded provider coverage and explicit accession-version dispositions into the selected collection',async()=>{
 const f=await regionFixture(),raw={results:[{accessionVersion:'TEST0.1'},{accessionVersion:'EXCLUDED.2'}],total:50},snapshot={kind:'sequence-search-snapshot',id:'SSRC-COLLECTION',studyId:f.project.recordId,source:'ncbi_nucleotide',query:'target marker',filters:{},retrievedAt:'2026-11-22T12:00:00Z',requestedLimit:20,reportedTotal:50,returnedCount:2,truncated:true,raw,contentHash:contentHash(raw),queryTranslation:null,candidates:[{accession:'TEST0.1',label:'Source 0'},{accession:'EXCLUDED.2',label:'Rejected source'}]},search=await f.service.apply({operation:'retain_sequence_search',requestId:'retain',snapshot}),ref=object(search.revisionRef),choices={ [String(ref.id)]:{'TEST0.1':{status:'selected'},'EXCLUDED.2':{status:'rejected',reason:'Outside the target group'}}},request={operation:'save_collection',requestId:'selected',label:'Chosen source set',members:[f.refs[0]!.revisionRef],links:{studyId:f.project.recordId},searchRefs:[ref],searchDecisions:choices};
 const selected=await f.service.apply(request),saved=object((await f.service.read(String(selected.recordId))).payload);expect(saved.searchRefs).toEqual([ref]);expect(saved.searchDecisions).toEqual(choices);expect(saved.members).toEqual([f.refs[0]!.revisionRef]);
 await expect(f.service.apply({...request,requestId:'invented-accession',searchDecisions:{[String(ref.id)]:{'EXCLUDED.2':{status:'selected'}}}})).rejects.toThrow(/disposition|accession/);
 await expect(f.service.apply({...request,requestId:'no-reason',searchDecisions:{[String(ref.id)]:{'EXCLUDED.2':{status:'rejected'}}}})).rejects.toThrow(/reasons/);
 await expect(f.service.apply({...request,requestId:'unretained-search',searchDecisions:{unobserved:{'TEST0.1':{status:'selected'}}}})).rejects.toThrow(/unretained/);
},30000);
