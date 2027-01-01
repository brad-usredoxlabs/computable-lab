import {expect,it} from 'vitest';
import {gcIntegrationChatEvidence} from './GcChatEvidence.js';
it('keeps scientific settings, metrics, source revisions and artifact identities without repeating engine logs or inline signals',()=>{
 const evidence=gcIntegrationChatEvidence({recordId:'ANR-1',schemaId:'analysis-run',meta:{contentSha:'revision'},payload:{status:'succeeded',parameters:{peak_width_s:12},revisionRef:{id:'REV-1'},outputManifest:{artifactRefs:{peak_table:{artifactRecordId:'PEAKS-1'}},metrics:{n_peaks:501},logs:['ENGINE LOG BODY'],artifacts:[{inlineValue:{axis:Array.from({length:10000},(_,i)=>i)}}]}}} as any);
 expect(evidence).toMatchObject({id:'ANR-1',revision:'revision',parameters:{peak_width_s:12},artifacts:{peak_table:{artifactRecordId:'PEAKS-1'}},metrics:{n_peaks:501}});expect(JSON.stringify(evidence)).not.toContain('ENGINE LOG BODY');expect(evidence).not.toHaveProperty('outputManifest');
});
