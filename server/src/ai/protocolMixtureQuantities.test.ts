import {expect,it} from 'vitest';
import {parseScientistIntent} from '../compiler/scientistIntent/parseScientistIntent.js';
import {demoteUnstatedQuantities} from './demoteUnstatedQuantities.js';
it('grounds a converted final batch, a per-well volume and an explicit channel count in the same request',()=>{
 const doc=parseScientistIntent(JSON.stringify({intentId:'mixture',actions:[{action:'add_material',labware:'reservoir',volumeUl:10000,targetWells:['A1']},{action:'transfer',source:'reservoir',target:'plate',volumeUl:100,channels:8,targetWells:['A2:H5']}]}));
 const grounded=demoteUnstatedQuantities(doc,'Add the 10mls of solution to a reservoir. Use the 8-channel pipette to transfer 100ul to each well.');
 expect(grounded.doc.actions[0]).toMatchObject({volumeUl:10000});
 expect(grounded.doc.actions[1]).toMatchObject({volumeUl:100,channels:8});
 expect(grounded.demoted).toEqual([]);
});
it('does not ground a different volume or an unstated channel count',()=>{
 const doc=parseScientistIntent(JSON.stringify({intentId:'mixture',actions:[{action:'add_material',volumeUl:1000,targetWells:['A1']},{action:'transfer',volumeUl:100,channels:8}]}));
 const grounded=demoteUnstatedQuantities(doc,'Add 10 mL to a reservoir and transfer 100 uL to each well.');
 expect(grounded.doc.actions[0]).not.toHaveProperty('volumeUl');
 expect(grounded.doc.actions[1]).not.toHaveProperty('channels');
});
