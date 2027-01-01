import {expect,it} from 'vitest';
import {bindShorthandEventsToDeck} from './shorthandChat.js';
const deck=[{labwareId:'source-id',name:'source'},{labwareId:'plate-id',name:'plate'}];
const transfer={eventId:'transfer',event_type:'transfer',labwareId:'plate',details:{source_labware:'source',destination_labware:'plate',source_wells:['1'],wells:['A2:H5'],volume:{value:100,unit:'uL'},channels:8}};
it('binds both transfer endpoints and expands the destination range before native preview',()=>{
 const bound=bindShorthandEventsToDeck([transfer],deck);
 expect(bound.unboundRefs).toEqual([]);
 const details=bound.events[0]!.details as Record<string,unknown>;
 expect(details).toMatchObject({source_labwareId:'source-id',dest_labwareId:'plate-id',source_labware:'source-id',destination_labware:'plate-id',source_wells:['1'],channels:8});
 expect(details.dest_wells).toHaveLength(32);expect(details.wells).toHaveLength(32);
 expect(details.dest_wells).toContain('H5');
 expect(transfer.details.source_labware).toBe('source');
});
it('refuses an unresolved or ambiguous transfer source instead of projecting an empty source',()=>{
 expect(bindShorthandEventsToDeck([transfer],[deck[1]!]).events).toEqual([]);
 const result=bindShorthandEventsToDeck([transfer],[...deck,{labwareId:'other-source',name:'source'}]);
 expect(result.events).toEqual([]);expect(result.unboundRefs).toMatchObject([{label:'source',reason:'ambiguous'}]);
});
it('refuses conflicting endpoint aliases even when both vessels exist',()=>{
 const event={...transfer,details:{...transfer.details,source_labwareId:'other-source'}};
 expect(bindShorthandEventsToDeck([event],[...deck,{labwareId:'other-source',name:'other'}]).events).toEqual([]);
});
