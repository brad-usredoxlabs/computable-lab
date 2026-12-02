import {it,expect,vi} from 'vitest';
import {mkdtemp,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {IndexManager} from './IndexManager.js';
it('reuses committed metadata on restart without rereading an unchanged large artifact',async()=>{
 const dir=await mkdtemp(join(tmpdir(),'metadata-restart-'));
 const repo:any={captureSnapshot:async()=>({commit:'abc',repositoryId:'repo'}),transactionCapabilities:()=>({atomicPublication:true}),listFiles:async()=>['records/BIG.yaml'],getFile:vi.fn(async()=>({content:'kind: analysis-output-artifact\nrecordId: BIG\n$schema: x\nname: Big signal\n',sha:'blob'}))};
 try{
 const first=new IndexManager(repo,{cachePath:join(dir,'metadata.sqlite')} as any);
 await first.rebuild(dir);
 repo.getFile.mockClear();repo.getFile.mockImplementation(async()=>{throw new Error('Signal body was reread');});
 first.close();
 const second=new IndexManager(repo,{cachePath:join(dir,'metadata.sqlite')} as any);
 expect((await second.load())?.entries.map(e=>e.recordId)).toEqual(['BIG']);expect(repo.getFile).not.toHaveBeenCalled();second.close();
 }finally{await rm(dir,{recursive:true,force:true});}
});
