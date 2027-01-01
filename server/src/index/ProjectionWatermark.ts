import type {Database} from 'better-sqlite3';
/** A head watermark can advance only through an unbroken sequence of actual
 * committed receipts. Reading one old manifest at today's head is insufficient. */
export interface ProjectionAck {commit:string;baseCommit:string}
export function initializeProjectionAcks(db:Database):void{db.exec('CREATE TABLE IF NOT EXISTS projection_acks(commit_id TEXT PRIMARY KEY,base_commit TEXT NOT NULL)');}
export function advanceProjectionWatermark(db:Database,current:string|undefined,ack:ProjectionAck):string|undefined{
 db.prepare('INSERT OR REPLACE INTO projection_acks VALUES (?,?)').run(ack.commit,ack.baseCommit);
 let watermark=current;const seen=new Set<string>();
 while(watermark&&!seen.has(watermark)){
  seen.add(watermark);const next=db.prepare('SELECT commit_id FROM projection_acks WHERE base_commit=?').all(watermark) as Array<{commit_id:string}>;
  if(next.length!==1)break;watermark=next[0]!.commit_id;
 }return watermark;
}
