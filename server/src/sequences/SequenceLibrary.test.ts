import {afterEach,expect,it} from 'vitest';
import {recordHarness,create} from '../contracts/recordHarness.js';
import {SequenceService} from './SequenceService.js';
import {FormDraftService} from '../drafts/FormDraftService.js';
import {libraryCatalog,inspectLibraryRecord,libraryReuseCandidates} from './SequenceLibrary.js';
import {object} from '../revisions/RecordRevisionService.js';
const fixtures:Awaited<ReturnType<typeof recordHarness>>[]=[];
afterEach(async()=>{await Promise.all(fixtures.splice(0).map(f=>f.close()))});
async function setup(){const f=await recordHarness();fixtures.push(f);return {...f,native:new SequenceService(f.ctx,'USR-CONTRACT')};}
const sequence=(label:string,residues='ACGTACGT',source?:Record<string,unknown>)=>({label,residues,alphabet:'iupac_dna',topology:'linear',...(source?{source}:{})});
it('curates one protein without alignment constraints and versions collections without changing historical members',async()=>{
 const f=await setup(),drafts=new FormDraftService(f.ctx,'USR-CONTRACT');
 const draft=await drafts.compile({adapter:'sequence-library',intent:{operation:'import_sequences',projectIds:[],sequences:[{...sequence('Protein','MKLAV'),alphabet:'protein'}]}});
 expect(draft.canAccept,JSON.stringify(draft.diagnostics)).toBe(true);expect(await f.ctx.store.list({kind:'sequence'})).toHaveLength(0);
 const imported=await drafts.accept({draftId:draft.draftId,revision:draft.revision,reviewHash:draft.reviewHash}) as {sequences:Array<{recordId:string;revisionRef:{id:string}}>};
 const first=await f.native.apply({operation:'save_collection',requestId:'library-first',label:'One protein',projectIds:[],members:[{kind:'record',type:'sequence',id:imported.sequences[0]!.recordId}]});
 const revision=object(first.revisionRef).id as string,old=(await inspectLibraryRecord(f.ctx,'USR-CONTRACT',revision));
 expect(old.canAlign).toBe(false);expect(old.members).toHaveLength(1);
 const next=await f.native.apply({operation:'save_collection',requestId:'library-next',label:'Revised protein collection',projectIds:[],members:[{kind:'record',type:'sequence',id:imported.sequences[0]!.recordId}],supersedes:first.revisionRef});
 expect(object((await inspectLibraryRecord(f.ctx,'USR-CONTRACT',String(object(next.revisionRef).id))).payload.supersedes).id).toBe(revision);
 expect((await inspectLibraryRecord(f.ctx,'USR-CONTRACT',revision)).payload).toEqual(old.payload);
 expect(await f.ctx.store.list({kind:'analysis-run'})).toHaveLength(0);
});
it('matches complete identity for reuse and keeps matching bases with different provenance distinct',async()=>{
 const f=await setup(),a=sequence('Reference','ACGTACGT',{accession:'AB123456.1',text:'source A'}),b=sequence('Reference','ACGTACGT',{accession:'AB123456.2',text:'source B'});
 const saved=await f.native.apply({operation:'import_sequences',requestId:'sources',projectIds:[],sequences:[a,b]});
 const matches=await libraryReuseCandidates(f.ctx,'USR-CONTRACT',[a]);
 expect(matches[0]!.exact.map(r=>r.recordId)).toEqual([object((saved.sequences as unknown[])[0]).recordId]);
 expect(matches[0]!.differentSource).toHaveLength(1);
 expect(await f.ctx.store.list({kind:'sequence'})).toHaveLength(2);
 const before=await f.ctx.store.list();
 await libraryCatalog(f.ctx,'USR-CONTRACT',[]);await inspectLibraryRecord(f.ctx,'USR-CONTRACT',String(matches[0]!.exact[0]!.recordId));await libraryReuseCandidates(f.ctx,'USR-CONTRACT',[b]);
 expect(await f.ctx.store.list()).toEqual(before);
 expect((await libraryCatalog(f.ctx,'USR-OUTSIDER')).sequences).toEqual([]);
 await expect(inspectLibraryRecord(f.ctx,'USR-OUTSIDER',String(matches[0]!.exact[0]!.recordId))).rejects.toThrow(/denied/i);
});
it('offers authorized cross-project sources independently of the collection destination and can open exact DNA revisions in MSA',async()=>{
 const f=await setup();
 await create(f.ctx,'study',{kind:'study',recordId:'STU-LIBRARY',title:'Library',shortSlug:'library',createdBy:'USR-CONTRACT'});
 const result=await f.native.apply({operation:'import_sequences',requestId:'filing',projectIds:['STU-LIBRARY'],sequences:[sequence('A'),sequence('B','ACGTTCGT')]});
 expect((await libraryCatalog(f.ctx,'USR-CONTRACT',[])).sequences).toHaveLength(0);
 expect((await libraryCatalog(f.ctx,'USR-CONTRACT')).sequences).toHaveLength(2);
 const saved=await f.native.apply({operation:'save_collection',requestId:'unfiled',projectIds:[],label:'Shared references',members:(result.sequences as Array<{revisionRef:{id:string}}>).map(s=>s.revisionRef)});
 const exact=await inspectLibraryRecord(f.ctx,'USR-CONTRACT',String(object(saved.revisionRef).id));
 expect(exact.canAlign).toBe(true);expect(exact.payload.projectIds).toEqual([]);
 const {reopenAlignment}=await import('./AlignmentWorkspace.js');const reopened=await reopenAlignment(f.ctx,'USR-CONTRACT',String(object(saved.revisionRef).id));
 expect(reopened.members.map(m=>m.revisionId)).toEqual(exact.members.map(m=>m.ref.id));
 expect((await libraryCatalog(f.ctx,'USR-CONTRACT',['STU-LIBRARY'])).sequences).toHaveLength(2);
});
