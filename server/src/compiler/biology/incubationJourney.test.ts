import {expect,it} from 'vitest';
import {parseShorthandForChat,compileShorthandDeterministically,composeLabwareHintLookupWithDeck,bindShorthandEventsToDeck} from '../../ai/shorthandChat.js';
import {demoteUnstatedQuantities} from '../../ai/demoteUnstatedQuantities.js';
import type {RecordStore} from '../../store/types.js';
import {getExpander} from './BiologyVerbExpander.js';
import './verbs/simpleVerbs.js';

const prompt='Incubate the cells for 24 hours in the 37 degree, 5% CO2 incubator.';
it('keeps the stated incubation conditions through normalization, grounding and real compilation as one plate event',async()=>{
 const doc=parseShorthandForChat('intentId: incubation\nactions:\n  - action: incubate\n    labware: plate1\n    duration: 24 h\n    temperatureC: 37\n    co2Percent: 5\n');
 const grounded=demoteUnstatedQuantities(doc,prompt);
 expect(grounded.demoted).toEqual([]);
 expect(grounded.doc.actions[0]).toMatchObject({temperatureC:37,co2Percent:5});
 const result=await compileShorthandDeterministically(grounded.doc,{store:{get:async()=>null,list:async()=>[]} as unknown as RecordStore,searchLabwareByHint:composeLabwareHintLookupWithDeck([{labwareId:'plate-actual',name:'plate1',labwareType:'plate_96'}],undefined)});
 expect(result?.outcome,JSON.stringify(result)).toBe('complete');
 const bound=bindShorthandEventsToDeck(result!.terminalArtifacts.events,[{labwareId:'plate-actual',name:'plate1',labwareType:'plate_96'}],result!.terminalArtifacts.resolvedLabwares);
 expect(bound.unboundRefs).toEqual([]);
 const events=bound.events;
 expect(events).toHaveLength(1);
 expect(events[0]).toMatchObject({event_type:'incubate',details:{labwareId:'plate-actual',duration:'24 h',temperature:{value:37,unit:'C'},co2Percent:5}});
 expect(events[0]).not.toHaveProperty('t_offset');
 expect(events[0]!.details).not.toHaveProperty('wells');
});
it('never supplies an unstated temperature, duration, atmosphere or schedule offset',()=>{
 const event=getExpander('incubate')!.expand({verb:'incubate',params:{labware_id:'plate'}})[0]!;
 expect(event.details).not.toHaveProperty('temperature');
 expect(event.details).not.toHaveProperty('duration');
 expect(event.details).not.toHaveProperty('co2Percent');
 expect(event).not.toHaveProperty('t_offset');
});
it('preserves an explicit well subset and rejects CO2 outside its percentage range',()=>{
 const event=getExpander('incubate')!.expand({verb:'incubate',params:{labware_id:'plate',wells:['A2','H5'],duration:'24 h',temperature:37,co2Percent:5}})[0]!;
 expect(event.details).toMatchObject({wells:['A2','H5'],co2Percent:5});
 expect(()=>parseShorthandForChat('intentId: invalid-co2\nactions: [{action: incubate, co2Percent: 101}]')).toThrow();
});
it('does not keep an invented environmental value merely because the prompt has a matching cell count or unrelated percentage',()=>{
 const doc=parseShorthandForChat('intentId: invented-conditions\nactions: [{action: incubate, temperatureC: 37, co2Percent: 5}]');
 const result=demoteUnstatedQuantities(doc,'Incubate 37 cells in 5% serum.');
 expect(result.doc.actions[0]).not.toHaveProperty('temperatureC');
 expect(result.doc.actions[0]).not.toHaveProperty('co2Percent');
});

it.each(['Incubate at 37 °C in 5% CO₂.','Incubate at 37 Celsius in 5% carbon dioxide.'])('recognizes stated environmental spellings: %s',words=>{
 const doc=parseShorthandForChat('intentId: stated-spellings\nactions: [{action: incubate, temperatureC: 37, co2Percent: 5}]');
 expect(demoteUnstatedQuantities(doc,words).demoted).toEqual([]);
});
it('does not mistake explicit Fahrenheit for a Celsius setting',()=>{
 const doc=parseShorthandForChat('intentId: fahrenheit\nactions: [{action: incubate, temperatureC: 37}]');
 expect(demoteUnstatedQuantities(doc,'Incubate at 37 degrees Fahrenheit.').doc.actions[0]).not.toHaveProperty('temperatureC');
});

it.each(['Chosen incubator','EQP-CHOSEN'])('resolves chosen incubation equipment by %s and preserves its identity',async label=>{
 const equipment={recordId:'EQP-CHOSEN',schemaId:'https://computable-lab.com/schema/computable-lab/equipment.schema.yaml',payload:{kind:'equipment',id:'EQP-CHOSEN',name:'Chosen incubator'}};
 const doc=parseShorthandForChat(`intentId: equipment-incubation\nactions: [{action: incubate, labware: plate1, instrument: "${label}", duration: "24 h", temperatureC: 37, co2Percent: 5}]`);
 const store={get:async(id:string)=>id===equipment.recordId?equipment:null,list:async(q:{kind?:string})=>q?.kind==='equipment'?[equipment]:[]} as unknown as RecordStore;
 const result=await compileShorthandDeterministically(doc,{store,searchLabwareByHint:composeLabwareHintLookupWithDeck([{labwareId:'plate-actual',name:'plate1',labwareType:'plate_96'}],undefined)});
 expect(result?.outcome,JSON.stringify(result)).toBe('complete');
 expect(result!.terminalArtifacts.events[0]!.details.instrument).toBe('EQP-CHOSEN');
});

it('keeps an unavailable named incubator unresolved instead of emitting a physical identity',async()=>{
 const doc=parseShorthandForChat('intentId: missing-equipment\nactions: [{action: incubate, labware: plate1, instrument: "Unavailable incubator", duration: "24 h"}]');
 const result=await compileShorthandDeterministically(doc,{store:{get:async()=>null,list:async()=>[]} as unknown as RecordStore,searchLabwareByHint:composeLabwareHintLookupWithDeck([{labwareId:'plate-actual',name:'plate1',labwareType:'plate_96'}],undefined)});
 expect(result?.outcome).toBe('needs-clarification');
 expect(result!.terminalArtifacts.events??[]).toEqual([]);
});
