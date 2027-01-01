import {initializeProjectionAcks,advanceProjectionWatermark,type ProjectionAck} from './ProjectionWatermark.js';
import Database from 'better-sqlite3';
import {mkdirSync} from 'node:fs';
import {dirname} from 'node:path';
import type {IndexEntry} from './types.js';
/** Rebuildable local metadata. Never a canonical record or a Git write. */
export const metadataCacheVersion = '3';
export class MetadataCache {
 private readonly db:Database.Database;
 constructor(path:string){mkdirSync(dirname(path),{recursive:true});this.db=new Database(path);this.db.pragma('journal_mode=WAL');this.db.exec('CREATE TABLE IF NOT EXISTS entries(id TEXT PRIMARY KEY,value TEXT NOT NULL);CREATE TABLE IF NOT EXISTS state(key TEXT PRIMARY KEY,value TEXT NOT NULL)');initializeProjectionAcks(this.db);}
 get(key:string):string|undefined{return (this.db.prepare('SELECT value FROM state WHERE key=?').get(key) as {value:string}|undefined)?.value;}
 entries():IndexEntry[]{return (this.db.prepare('SELECT value FROM entries ORDER BY id').all() as {value:string}[]).map(row=>JSON.parse(row.value));}
 snapshot():{entries:IndexEntry[];commit?:string;version?:string}{return this.db.transaction(()=>{const commit=this.get('commit'),version=this.get('version');return {entries:this.entries(),...(commit?{commit}:{}),...(version?{version}:{})};})();}
 apply(entries:IndexEntry[],deletes:string[],ack?:ProjectionAck):void{
  this.db.transaction(()=>{const put=this.db.prepare('INSERT OR REPLACE INTO entries VALUES (?,?)');for(const entry of entries)put.run(entry.recordId,JSON.stringify(entry));for(const id of deletes)this.db.prepare('DELETE FROM entries WHERE id=?').run(id);if(ack){const commit=advanceProjectionWatermark(this.db,this.get('commit'),ack);if(commit)this.db.prepare('INSERT OR REPLACE INTO state VALUES (?,?)').run('commit',commit);}})();
 }
 replace(entries:IndexEntry[],commit?:string,seedHash = ''):void{this.db.transaction(()=>{this.db.exec('DELETE FROM entries');this.apply(entries,[]);if(commit)this.db.prepare('INSERT OR REPLACE INTO state VALUES (?,?)').run('commit',commit);this.db.prepare('INSERT OR REPLACE INTO state VALUES (?,?)').run('version',metadataCacheVersion);this.db.prepare('INSERT OR REPLACE INTO state VALUES (?,?)').run('seedHash',seedHash);})();}
 close():void{this.db.close();}
}
