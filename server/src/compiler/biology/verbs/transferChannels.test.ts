import {expect,it} from 'vitest';
import {getExpander} from '../BiologyVerbExpander.js';
import './simpleVerbs.js';
import {liftScientistIntent} from '../../scientistIntent/liftScientistIntent.js';
import {parseScientistIntent} from '../../scientistIntent/parseScientistIntent.js';
import {normalizeScientistIntent} from '../../scientistIntent/normalizeScientistIntent.js';

it('preserves the declared channel count and per-well volume through the typed transfer path',()=>{
  const doc=parseScientistIntent(JSON.stringify(liftScientistIntent({intentId:'transfer-shared-trough',actions:[{action:'transfer',source:'reservoir',target:'plate',sourceWells:['A1'],targetWells:['A2:H5'],volumeUl:100,channels:8}]})));
  const normalized=normalizeScientistIntent(doc);
  const candidate=normalized.candidateEvents[0]!;
  const events=getExpander('transfer')!.expand({verb:'transfer',params:candidate});
  expect(events[0]!.details).toMatchObject({channels:8,volume:{value:100,unit:'uL'},source_wells:['A1']});
});
it.each([0,-1,1.5])('refuses invalid channel count %s at the wire schema',channels=>{
  expect(()=>parseScientistIntent(JSON.stringify({intentId:'invalid',actions:[{action:'transfer',channels}]}))).toThrow();
});
