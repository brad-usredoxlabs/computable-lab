/** Disposable QMS browser fixture. Run with tsx; stop and --resume <root>
 * to verify policy persistence after restarting the backend. No lane ports,
 * live data, external AI, or instrument operations are used. */
import { mkdir, mkdtemp, readFile, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join, resolve, relative } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { createRequire } from 'node:module';
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { initializeApp, createServer } from '../../server/src/server.js';
import { loadConfig } from '../../server/src/config/loader.js';
import { hashPassword } from '../../server/src/security/CredentialStore.js';
import { materializeRunDirs, pickFreePorts } from '../trunk-journeys/lib/stack.js';
const worktree = fileURLToPath(new URL('../../', import.meta.url));
const resume = process.argv[2] === '--resume';
const root = resume ? resolve(process.argv[3] ?? '') : await mkdtemp(join(tmpdir(), 'cl-qms-browser-'));
if (relative(tmpdir(), root).startsWith('..') || !root.split('/').pop()?.startsWith('cl-qms-browser-')) throw new Error('Only harness-owned temporary fixtures may be resumed.');
if (resume && JSON.parse(await readFile(root + '/fixture.json', 'utf8')).type !== 'qms-policy-browser') throw new Error('Not a QMS fixture.');
const ports = await pickFreePorts([3397,3398,3399], [5397,5398,5399]);
const dirs = { runRoot: root, dataDir: root+'/data', workspacesDir: root+'/workspaces', mountDir: root+'/storage', configPath: root+'/config.yaml' };
if (!resume) await materializeRunDirs(dirs, ports);
const loaded = await loadConfig({configPath:dirs.configPath});
if (loaded.server.dataDir !== dirs.dataDir) throw new Error('Fixture storage must resolve inside the temporary root.');
process.env.CONFIG_PATH = dirs.configPath;
process.env.VITE_API_PROXY = `http://127.0.0.1:${ports.backend}`;
process.env.VITE_API_BASE_URL = '/api';
const ctx = await initializeApp(worktree, {port:ports.backend,host:'127.0.0.1'});
if (ctx.appConfig?.server.dataDir !== dirs.dataDir) throw new Error('App did not load the fixture config.');
const BASE='https://computable-lab.com/schema/computable-lab/';
const password='Disposable-QMS-browser-2026!';
if (!resume) {
 const seed=await ctx.store.create({envelope:{recordId:'USR-LOCAL-ADMIN',schemaId:BASE+'user.schema.yaml',payload:{kind:'user',recordId:'USR-LOCAL-ADMIN',username:'local-admin',displayName:'QMS fixture admin',email:'qms-admin@example.invalid',status:'active'}}});
 if (!seed.success) throw new Error('Admin fixture failed validation.');
 await ctx.credentialStore.setVerifier('USR-LOCAL-ADMIN',hashPassword(password));
}
const backend=await createServer(ctx,{port:ports.backend,host:'127.0.0.1'});
await backend.listen({port:ports.backend,host:'127.0.0.1'});
const api=`http://127.0.0.1:${ports.backend}/api`;
async function request(path:string, body?:unknown, token?:string, method=body?'POST':'GET') {
 const response=await fetch(api+path,{method,headers:{'content-type':'application/json',...(token?{'x-cl-session':token}:{})},...(body?{body:JSON.stringify(body)}:{})});
 const json=await response.json(); if(!response.ok) throw new Error(`${path}: ${response.status} ${JSON.stringify(json)}`); return json as any;
}
const admin=await request('/auth/login',{username:'local-admin',password});
if (!resume) for(const username of ['qms-operator','qms-reviewer']) await request('/users',{username,displayName:username,email:username+'@example.invalid',password},admin.token);
const operator=await request('/auth/login',{username:'qms-operator',password});
const reviewer=await request('/auth/login',{username:'qms-reviewer',password});
const ref=(id:string,type:string)=>({kind:'record',id,type});
async function record(kind:string,payload:Record<string,unknown>,token=operator.token){return request('/records',{schemaId:BASE+kind+'.schema.yaml',payload},token);}
if (!resume) {
 await record('role-grant',{kind:'role-grant',recordId:'GRANT-QMS-REVIEWER',userId:reviewer.userId,lifecycleId:'document-controlled-signing',roles:['reviewer','approver'],grantedBy:admin.userId},admin.token);
 await record('event-graph',{kind:'event-graph',id:'EVG-QMS',name:'QMS fixture source',events:[],labwares:[]});
 for(const bundle of ['SANDBOX','NOTEBOOK','TRACKED','REGULATED']) {
  await record('equipment',{kind:'equipment',id:'EQP-QMS-'+bundle,name:'QMS '+bundle+' equipment',readiness:{calibrationRequired:true}},admin.token);
  await request('/records/EQP-QMS-'+bundle+'/access-policy',{visibility:'private',grants:[{principalType:'user',principalId:operator.userId,role:'editor'}]},admin.token,'PUT');
  await record('planned-run',{kind:'planned-run',recordId:'PLR-QMS-'+bundle,title:'QMS '+bundle+' readiness',sourceType:'event-graph',sourceRef:ref('EVG-QMS','event-graph'),state:'ready',bindings:{instruments:[{roleId:'reader',instrumentRef:ref('EQP-QMS-'+bundle,'equipment')}]}});
  await record('run',{kind:'run',recordId:'RUN-QMS-'+bundle,title:'QMS '+bundle+' readiness',status:'planned',plannedRunRef:ref('PLR-QMS-'+bundle,'planned-run'),methodPlatform:'manual',methodVariantId:'manual_freeform',methodVocabId:'liquid-handling/v1'});
 }
 for (const suffix of ['SIGN','AUTHOR']) {
  await record('controlled-document',{kind:'controlled-document',id:'DOC-QMS-'+suffix,title:'QMS '+suffix+' fixture',state:'draft',lifecycleId:'document-controlled-signing',docType:'sop',body:'<p>Disposable browser verification document.</p>',authorRef:ref(operator.userId,'user'),reviewerRef:ref(reviewer.userId,'user'),approverRef:ref(reviewer.userId,'user')});
 }
 const document=(await request('/records/DOC-QMS-SIGN',undefined,operator.token)).record.payload;
 await request('/records/DOC-QMS-SIGN',{payload:{...document,state:'in_review'}},operator.token,'PUT');
 await request('/records/DOC-QMS-SIGN/access-policy',{visibility:'private',grants:[{principalType:'user',principalId:reviewer.userId,role:'editor'}]},operator.token,'PUT');
}
const appRequire=createRequire(new URL('../../app/package.json',import.meta.url));
const {createServer:createViteServer}=await import(pathToFileURL(join(dirname(appRequire.resolve('vite/package.json')),'dist/node/index.js')).href);
const vite=await createViteServer({root:worktree+'/app',cacheDir:root+'/vite-cache',server:{host:'127.0.0.1',port:ports.frontend,strictPort:true}});
await vite.listen();
await mkdir(root+'/evidence',{recursive:true});
const changed=execFileSync('git',['ls-files','--modified','--others','--exclude-standard'],{cwd:worktree,encoding:'utf8'}).trim().split('\n').filter(Boolean);
const files=Object.fromEntries(await Promise.all(changed.map(async path=>[path,createHash('sha256').update(await readFile(join(worktree,path))).digest('hex')])));
await writeFile(root+'/fixture.json',JSON.stringify({type:'qms-policy-browser',worktree,head:execFileSync('git',['rev-parse','HEAD'],{cwd:worktree,encoding:'utf8'}).trim(),files},null,2));
await writeFile(root+'/sessions.json',JSON.stringify({ports,admin,operator,reviewer,password}),{mode:0o600});
console.log('QMS_PREVIEW_READY '+JSON.stringify({root,ports,url:`http://127.0.0.1:${ports.frontend}/settings`}));
for(const signal of ['SIGTERM','SIGINT']) process.on(signal,async()=>{await vite.close();await backend.close();process.exit(0);});
