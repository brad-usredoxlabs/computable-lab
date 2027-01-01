import {mkdir, open, readFile, rename, rm, opendir} from 'node:fs/promises';
import {dirname, join} from 'node:path';
import {randomUUID} from 'node:crypto';
import type {AjvValidator} from '../validation/AjvValidator.js';
import {contentHash} from '../revisions/RecordRevisionService.js';
import {withFileLock} from '../repo/withFileLock.js';

const SCHEMA='https://computable-lab.com/schema/computable-lab/workflow/action-journal.schema.yaml#/$defs/';
async function syncDirectory(path:string) {const handle=await open(path,'r');try {await handle.sync();} finally {await handle.close();}}
async function ensureDirectory(path:string) {
  const first=await mkdir(path,{recursive:true,mode:0o700});
  if (!first) return;
  let current=path;
  for (;;) {await syncDirectory(current);if(current===dirname(first))break;current=dirname(current);}
}
/** The existing actor/task journal root; no generic file/read transport is added. */
export class DurableActionJournal {
  constructor(readonly root:string,readonly validator:AjvValidator) {}
  directory(actor:string,group:string) {
    if (!/^[A-Za-z0-9_-]+$/.test(actor)) throw new Error('A resolved provenance actor is required.');
    if (!['requests','actions','bindings','pending','sources','history-projections','history-bindings','history-checkpoints','journey-plans'].includes(group)) throw new Error('Invalid journal group.');
    return join(this.root,'_tasks',actor,'provenance',group);
  }
  path(actor:string,group:string,id:string) {
    if (!/^[A-Za-z0-9_-]+$/.test(id)) throw new Error('Invalid journal identity.');
    return join(this.directory(actor,group),id+'.json');
  }
  validate(value:unknown,definition:string) {
    const checked=this.validator.validate(value,SCHEMA+definition);
    if (!checked.valid) throw new Error('The action journal failed structural validation: '+definition+'.');
  }
  async read<T>(actor:string,group:string,id:string,definition:string):Promise<T|null> {
    let raw:string;try {raw=await readFile(this.path(actor,group,id),'utf8');} catch(error) {if((error as NodeJS.ErrnoException).code==='ENOENT')return null;throw error;}
    let envelope:{integrityHash:string;value:T};
    try {envelope=JSON.parse(raw);this.validate(envelope,'envelope');this.validate(envelope.value,definition);}
    catch {throw new Error('The action journal integrity check failed.');}
    if(contentHash(envelope.value)!==envelope.integrityHash)throw new Error('The action journal integrity check failed.');
    return envelope.value;
  }
  async write(actor:string,group:string,id:string,value:unknown,definition:string) {
    this.validate(value,definition);
    const path=this.path(actor,group,id),temporary=path+'.'+randomUUID()+'.tmp';
    await ensureDirectory(dirname(path));
    try {
      const handle=await open(temporary,'wx',0o600);
      try {await handle.writeFile(JSON.stringify({version:1,integrityHash:contentHash(value),value})+'\n','utf8');await handle.sync();} finally {await handle.close();}
      await rename(temporary,path);await syncDirectory(dirname(path));
    } finally {await rm(temporary,{force:true});}
  }
  async change<T,R>(actor:string,group:string,id:string,definition:string,work:(current:T|null)=>Promise<{value:T;result:R}>) {
    const path=this.path(actor,group,id);await ensureDirectory(dirname(path));
    return withFileLock(path+'.lock',async()=>{
      const current=await this.read<T>(actor,group,id,definition),previousHash=contentHash(current),next=await work(current);
      if(!current||previousHash!==contentHash(next.value))await this.write(actor,group,id,next.value,definition);
      return next.result;
    });
  }
  async markPending(actor:string,id:string) {await this.write(actor,'pending',id,{actor,requestIds:[]},'binding');}
  async clearPending(actor:string,id:string) {const path=this.path(actor,'pending',id);await rm(path,{force:true});await syncDirectory(dirname(path));}
  async pending(actor:string,limit:number) {
    const ids:string[]=[];let directory;try {directory=await opendir(this.directory(actor,'pending'));}catch(error){if((error as NodeJS.ErrnoException).code==='ENOENT')return ids;throw error;}
    for await(const entry of directory) {if(entry.isFile()&&/^ACT-[A-F0-9]{32}\.json$/.test(entry.name))ids.push(entry.name.slice(0,-5));if(ids.length>=limit)break;}
    return ids;
  }
  async *actors() {
    let directory;try {directory=await opendir(join(this.root,'_tasks'));}catch(error){if((error as NodeJS.ErrnoException).code==='ENOENT')return;throw error;}
    for await(const entry of directory)if(entry.isDirectory()&&/^[A-Za-z0-9_-]+$/.test(entry.name))yield entry.name;
  }
}
