/** Real browser, shared HTTP reader, actual dialog, disposable canonical/private sources. */
import {chromium} from 'playwright';
import {mkdir,writeFile,realpath} from 'node:fs/promises';
import {createRequire} from 'node:module';
import {join,dirname,resolve} from 'node:path';
import {fileURLToPath} from 'node:url';
import {recordHarness,create} from '../../server/src/contracts/recordHarness.js';
import {retrievalFixture} from '../../server/src/test-support/retrievalFixture.js';
import {LocalIdentityService} from '../../server/src/security/LocalIdentityService.js';
import {withReadActor} from '../../server/src/security/SourceReadService.js';
import {registerSourceRetrievalRoutes} from '../../server/src/api/routes/source-retrieval.js';
import {HistoricalRecovery} from '../../server/src/provenance/HistoricalRecovery.js';
import {ChatTaskService} from '../../server/src/agent-runtime/ChatTaskService.js';
import {textHash} from '../../server/src/retrieval/PassageAdapters.js';
const args=process.argv.slice(2);if(args.length!==2||args[0]!=='--output')throw new Error('Usage: qualify-browser.ts --output NEW_DIRECTORY');
const output=resolve(args[1]!),root=fileURLToPath(new URL('../../',import.meta.url));await mkdir(output,{mode:0o700});
const Fastify=createRequire(join(root,'server/package.json'))('fastify');
const f=await recordHarness(),r=await retrievalFixture(f.ctx,f.root),app=Fastify(),fromApp=createRequire(join(root,'app/package.json'));
let vite:any,browser:Awaited<ReturnType<typeof chromium.launch>>|undefined;
const report:any={version:1,status:'failed',scope:'Real source dialog and HTTP routes over synthetic disposable data',startedAt:new Date().toISOString(),widths:[],errors:[]};
try{
 f.ctx.localIdentityService=new LocalIdentityService(f.ctx.store);
 const run=await create(f.ctx,'run',{kind:'run',recordId:'RUN-BROWSER-RELEASE',title:'Source browser fixture',status:'planned'});await f.ctx.authorizationService.ensureOwnerPolicy(run,'USR-CONTRACT');
 const doc=await create(f.ctx,'controlled-document',{kind:'controlled-document',id:'DOC-BROWSER-RELEASE',title:'Synthetic solvent procedure',state:'draft',lifecycleId:'document-controlled-signing',body:Array.from({length:80},(_,i)=>'<p>Observed solvent exclusion 4.22 through 6.85 minutes. Synthetic paragraph '+i+'.</p>').join('')});await f.ctx.authorizationService.ensureOwnerPolicy(doc,'USR-CONTRACT');
 const threads=join(f.root,'threads');
 await new ChatTaskService(f.ctx,threads).run('USR-CONTRACT','Retain this original solvent exclusion request.','run-workspace',{runId:run.recordId,journeyThread:{endpoint:'event-editor',scope:run.recordId,threadId:'browser-release',messageId:'original-browser-message',originRoute:'/runs/'+run.recordId}},async()=>({success:true,notes:['Synthetic task result']}),()=>{});
 const historical=new HistoricalRecovery(f.ctx,threads);await r.refresh();
 const citations=await withReadActor({userId:'USR-CONTRACT'},async()=>{
  const page=await historical.inventory({limit:1});await historical.migrate({limit:1});
  const history=await historical.history({kind:'task',conversationId:page.items[0]!.identity,taskId:page.items[0]!.requests[0]!.taskId!});
  return [...(await r.service.search({query:'6.85',scope:{recordIds:[doc.recordId]},limit:1})).hits.map(hit=>hit.citation),...history.citations!].map(c=>({citationId:c.id,locator:c.locator,excerptHash:textHash(c.excerpt),meaning:c.meaning,sourceState:c.sourceState,usage:'retrieved-context'}));
 });
 await app.register(async routes=>registerSourceRetrievalRoutes(routes,f.ctx),{prefix:'/api'});await app.listen({port:0,host:'127.0.0.1'});
 const frontend=join(f.root,'browser');await mkdir(frontend);
 await writeFile(join(frontend,'index.html'),'<html><head><title>Source qualification</title></head><body style="margin:0"><div id="root"></div><script type="module" src="/main.tsx"></script></body></html>');
 await writeFile(join(frontend,'main.tsx'),`import React,{useState}from'react';import{createRoot}from'react-dom/client';import{HistoryAndSources}from'@app/shared/provenance/HistoryAndSources';function App(){const[value,setValue]=useState('unsaved');return <main style={{padding:16,minHeight:'180vh'}}><h1>Analysis working values</h1><input aria-label="Unsaved working title" value={value} onChange={e=>setValue(e.target.value)}/><HistoryAndSources target={{kind:'record',id:${JSON.stringify(run.recordId)}}} citations={${JSON.stringify(citations)}}/><div style={{height:900}}>Mounted workspace</div><p>Page bottom</p></main>}createRoot(document.getElementById('root')).render(<App/>);`);
 const {createServer}=await import(join(dirname(fromApp.resolve('vite/package.json')),'dist/node/index.js')),react=(await import(fromApp.resolve('@vitejs/plugin-react'))).default;
 vite=await createServer({root:frontend,configFile:false,cacheDir:join(f.root,'vite-cache'),plugins:[react()],resolve:{alias:{'@app':join(root,'app/src'),'react/jsx-runtime':fromApp.resolve('react/jsx-runtime'),'react/jsx-dev-runtime':fromApp.resolve('react/jsx-dev-runtime'),react:fromApp.resolve('react'),'react-dom/client':fromApp.resolve('react-dom/client'),'react-dom':fromApp.resolve('react-dom')},dedupe:['react','react-dom']},server:{host:'127.0.0.1',port:0,fs:{allow:[root,f.root,await realpath(join(root,'node_modules')),await realpath(join(root,'app/node_modules'))]},proxy:{'/api':'http://127.0.0.1:'+(app.server.address() as {port:number}).port}}});await vite.listen();
 browser=await chromium.launch({headless:true});const page=await browser.newPage();await page.addInitScript(()=>localStorage.setItem('cl.currentUserId','USR-CONTRACT'));
 const calls:Array<{method:string;path:string}>=[];page.on('request',request=>{const path=new URL(request.url()).pathname;if(path.startsWith('/api/'))calls.push({method:request.method(),path});});page.on('pageerror',error=>report.errors.push(error.message));
 const before=await f.ctx.repoAdapter.captureSnapshot!();await page.goto('http://127.0.0.1:'+(vite.httpServer.address() as {port:number}).port);
 await page.getByLabel('Unsaved working title').fill('Retain my unsaved working title');
 for(const width of [1440,390,320]){
  await page.setViewportSize({width,height:900});await page.getByRole('button',{name:'History and sources',exact:true}).focus();await page.keyboard.press('Enter');
  const dialog=page.getByRole('dialog',{name:'History and sources'});await dialog.waitFor();
  await dialog.getByRole('button',{name:'Open source · Message original-browser-message',exact:true}).click();await dialog.getByRole('region',{name:'Cited passage'}).getByText('Retain this original solvent exclusion request.',{exact:true}).waitFor();
  await dialog.getByRole('button',{name:'Open source · Section',exact:false}).count().then(async count=>{if(count)await dialog.getByRole('button',{name:'Open source · Section',exact:false}).first().click();else await dialog.getByRole('button',{name:'Open source · Passage',exact:true}).click();});
  await dialog.getByRole('region',{name:'Cited passage'}).getByText(/Observed solvent exclusion/).last().waitFor();
  const scroll=await dialog.locator('.source-history__body').evaluate(el=>{el.scrollTop=el.scrollHeight;return {scrollable:el.scrollHeight>el.clientHeight,moved:el.scrollTop>0,withinViewport:el.getBoundingClientRect().right<=innerWidth};});if(!scroll.scrollable||!scroll.moved||!scroll.withinViewport)throw new Error('Source view is not usable at '+width+'px.');
  await page.screenshot({path:join(output,'sources-'+width+'.png')});await page.keyboard.press('Escape');await dialog.waitFor({state:'hidden'});
  if(await page.getByLabel('Unsaved working title').inputValue()!=='Retain my unsaved working title')throw new Error('Source inspection changed working state.');
  if(await page.evaluate(()=>document.activeElement?.textContent)!=='History and sources')throw new Error('Closing history lost keyboard focus.');
  report.widths.push({width,keyboard:true,focusRestored:true,unsavedPreserved:true,...scroll});
 }
 if(calls.some(call=>!['/api/sources/history','/api/sources/working-history','/api/sources/presentation','/api/sources/read'].includes(call.path)))throw new Error('Source inspection dispatched an unexpected operation.');
 if(await page.getByRole('button',{name:/^(accept|approve|confirm|save)$/i}).count())throw new Error('Source inspection introduced a confirmation.');
 if((await f.ctx.repoAdapter.captureSnapshot!()).commit!==before.commit)throw new Error('Read-only inspection published a Git write.');
 if(report.errors.length)throw new Error('Source browser emitted errors.');report.status='passed';report.requests=calls;report.gitCommitsChanged=false;report.additionalConfirmations=0;report.browserVersion=browser.version();
}catch(error){report.error=error instanceof Error?error.stack:String(error);process.exitCode=1;}
finally{report.finishedAt=new Date().toISOString();await writeFile(join(output,'report.json'),JSON.stringify(report,null,2)+'\n',{mode:0o600});await browser?.close();await vite?.close();await app.close();await r.close();await f.close();}
console.log(JSON.stringify(report,null,2));
