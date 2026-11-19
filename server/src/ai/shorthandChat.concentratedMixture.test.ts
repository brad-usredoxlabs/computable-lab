import {describe,it,expect} from 'vitest';
import {MemoryRecordStore} from '../test-support/MemoryRecordStore.js';
import {compileShorthandDeterministically,parseShorthandForChat,clarificationsFromUnresolvedFacts,foldAnswersIntoShorthand,factRequestId} from './shorthandChat.js';
import {stringify} from 'yaml';
import {createLabwareLookup} from './compiler/labwareLookup.js';
const schema=(kind:string)=>`https://computable-lab.com/schema/computable-lab/${kind}.schema.yaml`;
const plate={recordId:'LAB-concentrated-plate',schemaId:schema('labware'),payload:{kind:'labware',name:'Plate'}};
const component=(id:string,name:string,synonyms:string[]=[])=>({recordId:id,schemaId:schema('material'),payload:{kind:'material',name,synonyms}});
function shorthand(label:string='1 mM clofibrate in DMSO',concentration={value:1,unit:'mM'}) {
 return parseShorthandForChat(`intentId: add-clofibrate-dmso\nactions:\n  - action: add_material\n    labware: Plate\n    targetWells: [B2, C2]\n    material: ${JSON.stringify(label)}\n    volumeUl: 1\n    composition:\n      - material: clofibrate\n        role: solute\n        concentration: ${JSON.stringify(concentration)}\n      - material: DMSO\n        role: solvent\n`);
}
async function compile(doc:ReturnType<typeof shorthand>,records:any[]=[]){const store=new MemoryRecordStore([plate,...records]);const compiled=await compileShorthandDeterministically(doc,{store,searchLabwareByHint:createLabwareLookup(store)});return{compiled:compiled!,store};}
describe('concentrated mixture component acquisition',()=>{
 for(const [label,concentration] of [['1 mM clofibrate in DMSO',{value:1,unit:'mM'}],['1mM clofibrate in DMSO',{value:1,unit:'mM'}],['0.5 mM clofibrate in DMSO',{value:0.5,unit:'mM'}],['250 µM clofibrate in DMSO',{value:250,unit:'µM'}]] as const) {
  it(`clarifies individual components for ${label}`,async()=>{
   const doc=shorthand(label,concentration);const before=structuredClone(doc);const {compiled}=await compile(doc);
   expect(compiled.clarifications.map(fact=>fact.label)).not.toContain(label);
   expect(compiled.clarifications.filter(fact=>fact.reason==='unknown-noun').map(fact=>fact.label).sort()).toEqual(['DMSO','clofibrate'].sort());
   const requests=clarificationsFromUnresolvedFacts(compiled.clarifications);
   expect(requests.filter(request=>request.journey).map(request=>request.journey?.candidateLabel).sort()).toEqual(['DMSO','clofibrate'].sort());
   expect(doc).toEqual(before);expect(compiled.terminalArtifacts.events).toEqual([]);
  });
 }
 it('resolves saved lab spellings and preserves addition volume, concentration and roles',async()=>{
  const {compiled,store}=await compile(shorthand(),[component('MAT-clofibrate','Clofibrate'),component('MAT-dmso','Dimethyl sulfoxide',['DMSO'])]);
  expect(compiled.outcome,JSON.stringify(compiled.clarifications)).toBe('complete');expect(compiled.clarifications).toEqual([]);
  expect(compiled.terminalArtifacts.events).toHaveLength(2);
  for(const event of compiled.terminalArtifacts.events as any[]){
   expect(event.details.volume).toEqual({value:1,unit:'uL'});
   const entries=event.details.composition_snapshot;
   expect(entries).toHaveLength(2);
   expect(entries.find((row:any)=>row.role==='solute')).toMatchObject({concentration:{value:1,unit:'mM'}});
   expect(entries.find((row:any)=>row.role==='solvent').concentration).toBeUndefined();
  }
  expect(await store.list({kind:'material'})).toHaveLength(2);
 });
 it('keeps a nonredundant formulation name instead of erasing a meaningful qualifier',async()=>{
  const label='validated preparation 1 mM clofibrate in DMSO';const {compiled}=await compile(shorthand(label));
  expect(compiled.clarifications.some(fact=>fact.label===label)).toBe(true);
 });
 it('keeps conflicting concentration evidence instead of erasing a different dose',async()=>{
  const label='10 mM clofibrate in DMSO';const {compiled}=await compile(shorthand(label));
  expect(compiled.clarifications.some(fact=>fact.label===label)).toBe(true);
  expect(compiled.terminalArtifacts.events).toEqual([]);
 });
 it('does not equate unit prefixes with different case', async()=>{
  const label='1 MM clofibrate in DMSO'; const {compiled}=await compile(shorthand(label));
  expect(compiled.clarifications.some(fact=>fact.label===label)).toBe(true);
 });
 it('accepts equivalent micro symbols and the params composition carrier', async()=>{
  const doc=shorthand('250 μM clofibrate in DMSO',{value:250,unit:'uM'});
  const action=doc.actions[0]!;
  action.params={composition:action.composition};delete action.composition;
  const {compiled}=await compile(doc);
  expect(compiled.clarifications.filter(fact=>fact.reason==='unknown-noun').map(fact=>fact.label).sort()).toEqual(['DMSO','clofibrate'].sort());
 });
 it('does not resurrect the mixture question after a component is chosen under its canonical name',async()=>{
  const doc=shorthand();const first=await compile(doc);const fact=first.compiled.clarifications.find(fact=>fact.label==='DMSO')!;
  const folded=foldAnswersIntoShorthand({yaml:stringify(doc),doc,clarifications:first.compiled.clarifications},[{requestId:factRequestId(fact),optionId:'MAT-dmso',label:'Dimethyl sulfoxide',ref:{kind:'record',id:'MAT-dmso',type:'material',label:'Dimethyl sulfoxide'}}]);
  expect(folded).not.toBeNull();
  const store=new MemoryRecordStore([plate,component('MAT-dmso','Dimethyl sulfoxide',['DMSO'])]);
  const result=await compileShorthandDeterministically(folded!.doc,{store,searchLabwareByHint:createLabwareLookup(store),reuseBindings:folded!.bindings});
  expect(result!.clarifications.filter(fact=>fact.reason==='unknown-noun').map(fact=>fact.label)).toEqual(['clofibrate']);
  const next = result!.clarifications.find(fact=>fact.label==='clofibrate')!;
  const final = foldAnswersIntoShorthand({yaml:folded!.yaml,doc:folded!.doc,clarifications:result!.clarifications},[
    {requestId:factRequestId(next),optionId:'MAT-clofibrate',label:'Clofibrate',ref:{kind:'record',id:'MAT-clofibrate',type:'material',label:'Clofibrate'}},
  ])!;
  const finalStore=new MemoryRecordStore([plate,component('MAT-dmso','Dimethyl sulfoxide',['DMSO']),component('MAT-clofibrate','Clofibrate')]);
  const complete=await compileShorthandDeterministically(final.doc,{store:finalStore,searchLabwareByHint:createLabwareLookup(finalStore),reuseBindings:[...folded!.bindings,...final.bindings]});
  expect(complete!.outcome,JSON.stringify(complete!.clarifications)).toBe('complete');
  expect(complete!.terminalArtifacts.events).toHaveLength(2);
  expect((complete!.terminalArtifacts.events[0] as any).details.composition_snapshot.find((row:any)=>row.role==='solute').concentration).toEqual({value:1,unit:'mM'});
  expect(doc).toEqual(shorthand());
 });
 it('keeps the mixture question when a former component spelling has conflicting accepted identities', async()=>{
  const doc=shorthand();doc.actions[0]!.composition![1]!.material='Dimethyl sulfoxide';
  const store=new MemoryRecordStore([plate,component('MAT-dmso','Dimethyl sulfoxide')]);
  const result=await compileShorthandDeterministically(doc,{store,searchLabwareByHint:createLabwareLookup(store),reuseBindings:[
   {label:'Dimethyl sulfoxide',ref:'local:MAT-dmso'},{label:'DMSO',ref:'local:MAT-dmso'},{label:'DMSO',ref:'local:MAT-other'},
  ]});
  expect(result!.clarifications.some(fact=>fact.label==='1 mM clofibrate in DMSO')).toBe(true);
  expect(result!.terminalArtifacts.events).toEqual([]);
 });
});
