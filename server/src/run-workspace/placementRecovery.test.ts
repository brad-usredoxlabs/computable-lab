import {expect,it} from 'vitest';
import {samePlacementOrigin} from './placementRecovery.js';
const policy={receiptPath:'methodDeckLock.placementRequestId',managedFields:['methodDeckLock','methodPlatform','updatedAt']};
it('recognizes only this Apply receipt and unchanged underlying run content',()=>{
 const baseline={kind:'run',recordId:'RUN-one',title:'Original run',methodEventGraphId:'EVG-one'};
 const current={...baseline,methodPlatform:'manual',methodDeckLock:{placementRequestId:'attempt-one'},updatedAt:'later'};
 expect(samePlacementOrigin(current,baseline,'attempt-one',policy)).toBe(true);
 expect(samePlacementOrigin(current,baseline,'attempt-two',policy)).toBe(false);
 expect(samePlacementOrigin({...current,title:'Concurrent edit'},baseline,'attempt-one',policy)).toBe(false);
 expect(samePlacementOrigin({...current,methodEventGraphId:'EVG-elsewhere'},baseline,'attempt-one',policy)).toBe(false);
 expect(samePlacementOrigin(current,undefined,'attempt-one',policy)).toBe(false);
});
