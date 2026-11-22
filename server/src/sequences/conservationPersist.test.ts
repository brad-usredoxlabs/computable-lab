import {expect,it} from 'vitest';
import {alignmentRowsFromSnapshot,planConservationIntervals} from './conservationPersist.js';
import {declaration,alignmentRows} from './conservationTestFixtures.js';
const identity={artifactRevisionId:'REV-A',artifactContentHash:'a'.repeat(64),declarationHash:'b'.repeat(64)};
it('reads only shaped artifact rows, with integer positions and complete gap maps',()=>{
 expect(alignmentRowsFromSnapshot({dataKind:'alignment',inlineValue:alignmentRows(['-AC','-AT'])}).ok).toBe(true);
 for(const value of [{dataKind:'table',inlineValue:[]},{dataKind:'alignment'},{dataKind:'alignment',inlineValue:[{sequenceId:'s',aligned:'AA',coordinateMap:[1.5]}]},{dataKind:'alignment',inlineValue:[null]}])expect(alignmentRowsFromSnapshot(value).ok).toBe(false);
});
it('pins artifact revision, content, declaration and full maps in deterministic interval identity',()=>{
 const rows=alignmentRows(['-AC','-AT']),regions=[{start:1,end:3}],a=planConservationIntervals(declaration(),rows,regions,identity);
 expect(a.ok).toBe(true);if(!a.ok)return;
 expect(planConservationIntervals(declaration(),rows,regions,identity)).toEqual(a);
 const b=planConservationIntervals(declaration(),rows,regions,{...identity,artifactRevisionId:'REV-B'});expect(b.ok&&b.records[0]!.id).not.toBe(a.records[0]!.id);
 const mapped=rows.map(r=>({...r,coordinateMap:r.coordinateMap.map(p=>p===null?null:p+1)}));const c=planConservationIntervals(declaration(),mapped,regions,identity);expect(c.ok&&c.records[0]!.id).not.toBe(a.records[0]!.id);
 expect(planConservationIntervals(declaration(),rows,[{start:1,end:3},{start:1,end:3}],identity).ok).toBe(false);
 expect(planConservationIntervals(declaration(),rows,regions,undefined as any).ok).toBe(false);
});
