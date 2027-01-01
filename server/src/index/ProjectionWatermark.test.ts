import {it,expect} from 'vitest';
import Database from 'better-sqlite3';
import {initializeProjectionAcks,advanceProjectionWatermark} from './ProjectionWatermark.js';
it('does not call an old partial manifest current merely because it was read at the latest head',()=>{
 const db=new Database(':memory:');initializeProjectionAcks(db);
 let watermark=advanceProjectionWatermark(db,'base',{commit:'second',baseCommit:'first'});expect(watermark).toBe('base');
 watermark=advanceProjectionWatermark(db,watermark,{commit:'first',baseCommit:'base'});expect(watermark).toBe('second');db.close();
});
