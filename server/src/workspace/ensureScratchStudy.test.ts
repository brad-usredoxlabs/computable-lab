import {afterEach,expect,it} from 'vitest';
import {fileURLToPath} from 'node:url';
import {recordHarness} from '../contracts/recordHarness.js';
import {RecordStoreImpl} from '../store/RecordStoreImpl.js';
import {AuthorizationService} from '../security/AuthorizationService.js';
import {token} from '../revisions/RecordRevisionService.js';
import {ensureScratchStudy} from './ensureScratchStudy.js';

const seedDir=fileURLToPath(new URL('../../../records/seed',import.meta.url));
const fixtures:Array<Awaited<ReturnType<typeof recordHarness>>>=[];
afterEach(async()=>{await Promise.all(fixtures.splice(0).map(f=>f.close()));});

it.each([false,true])('initializes a durable, readable scratch study and preserves edits across restart (seed fallback: %s)',async fallback=>{
 const f=await recordHarness();fixtures.push(f);
 const make=()=>new RecordStoreImpl(f.ctx.repoAdapter,f.ctx.validator,f.ctx.lintEngine,fallback?{seedDir}:{});
 const store=make();
 expect((await store.get('STU-scratch'))?.meta?.commitSha).toBe(fallback?'seed':undefined);
 expect(await ensureScratchStudy(store,seedDir)).toBe('created');
 const study=(await store.get('STU-scratch'))!;
 expect(study.payload).toMatchObject({kind:'study',recordId:'STU-scratch',title:'Scratch'});
 expect(token(study)).toBeTruthy();expect(token(study)).not.toBe('seed');
 expect((await store.validate(study)).valid).toBe(true);
 expect(await new AuthorizationService(store).canAccess('USR-CONTRACT','read',study)).toBe(true);
 expect(await store.update({envelope:{...study,payload:{...study.payload,title:'My scratch workspace'}}})).toMatchObject({success:true});
 const edited=await store.get('STU-scratch'),restarted=make();
 expect(await ensureScratchStudy(restarted,seedDir)).toBe('reused');
 expect(await restarted.get('STU-scratch')).toEqual(edited);
 expect(await restarted.list({kind:'study'})).toHaveLength(1);
});
