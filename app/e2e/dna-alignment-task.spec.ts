import {expect,test,type BrowserContext} from '@playwright/test'
import {readFileSync} from 'node:fs'
import {execFileSync} from 'node:child_process'

test('CC-10 owns native import, pinned collection and real MAFFT across devices and a lost acknowledgement',async({browser,request,baseURL})=>{
 test.skip(!process.env.CC10_FIXTURE,'Requires an explicitly seeded disposable project and real MAFFT endpoint.')
 test.setTimeout(600000)
 const fixture=JSON.parse(readFileSync(process.env.CC10_FIXTURE!,'utf8').trim().split('\n').at(-1)!),{actor,studyId,threadId,endpointId}=fixture,headers={'x-user-id':actor},contexts:BrowserContext[]=[]
 const get=async(path:string)=>{const r=await request.get('/api/'+path,{headers,timeout:90000});expect(r.ok(),await r.text()).toBe(true);return r.json()}
 const device=async(width:number)=>{
  const context=await browser.newContext({baseURL,viewport:{width,height:900},isMobile:width<500,hasTouch:width<500,extraHTTPHeaders:headers});contexts.push(context)
  await context.addInitScript(({actor,studyId,threadId})=>{localStorage.setItem('cl.currentUserId',actor);localStorage.setItem('ai-panel-open','true');sessionStorage.setItem('cl.ai-thread-tab-ids',JSON.stringify({[studyId]:threadId}));sessionStorage.setItem('cl.ai-active-conversation',JSON.stringify({endpoint:'sequences',scope:studyId}))},{actor,studyId,threadId})
  const page=await context.newPage();page.setDefaultTimeout(45000);return page
 }
 const closeChat=async(page:any)=>{await expect(page.getByRole('log',{name:'Conversation'})).toContainText('Import these actual DNA sequences',{timeout:45000});const button=page.getByRole('button',{name:'Hide panel',exact:true});if(await button.isVisible())await button.click()}
 let conversationId=''
 const view=()=>get('agent/chat-tasks/'+conversationId)
 const active=(v:any)=>v.state.tasks.find((t:any)=>t.taskId===v.state.activeTaskId)
 const action=(v:any)=>{const t=active(v);return t?.actions.find((a:any)=>a.actionId===t.currentActionId)}
 const fasta='>CC10 reference one\nAACGTTACGT\n>CC10 reference two\nAACGTACGT'
 try{
  await expect.poll(async()=>{try{await get('records/'+actor);return true}catch{return false}},{timeout:90000}).toBe(true)
  const desktop=await device(1440);await desktop.goto('/ingestion/dna/'+studyId)
  await expect(desktop.getByTestId('workstate-card-accept')).toBeEnabled({timeout:90000});await desktop.getByTestId('workstate-card-accept').click()
  await expect.poll(()=>new URL(desktop.url()).searchParams.get('agentAction'),{timeout:60000}).toBeTruthy()
  conversationId=new URL(desktop.url()).searchParams.get('agentConversation')!;console.info('CC10 workspace accepted',conversationId)
  await expect(desktop.getByLabel('DNA FASTA',{exact:true})).toBeEnabled()
  await desktop.getByLabel('DNA FASTA',{exact:true}).fill(fasta)
  await desktop.getByText('Fetch sequences by NCBI accession',{exact:true}).click()
  await desktop.getByLabel('NCBI accessions',{exact:true}).fill('Typed but not fetched')
  await expect.poll(async()=>action(await view())?.workingValues.fields?.accessions).toBe('Typed but not fetched')
  const opened=await view(),taskId=opened.state.activeTaskId
  expect(opened.state.tasks).toHaveLength(1);expect(action(opened).adapterId).toBe('dna-alignment')
  const source=await get('sequences/task-source/'+conversationId);expect(source.fasta).toBe(fasta)
  const phone=await device(390);await phone.goto(desktop.url());await closeChat(phone)
  await expect(phone.getByLabel('DNA FASTA',{exact:true})).toHaveValue(fasta);await closeChat(phone)
  await phone.getByRole('button',{name:'Review import',exact:true}).click()
  const acceptImport=phone.getByRole('button',{name:'Accept and import 2 sequences',exact:true});await expect(acceptImport).toBeEnabled()
  const importReview=action(await view()).review;console.info('CC10 import reviewed',importReview)
  if(process.env.CC10_RESTART_SERVICE){execFileSync('systemctl',['--user','restart',process.env.CC10_RESTART_SERVICE],{timeout:60000});await expect.poll(async()=>{try{return (await request.get('/api/health',{timeout:3000})).ok()}catch{return false}},{timeout:90000}).toBe(true)}
  await phone.reload();await expect(acceptImport).toBeEnabled();await closeChat(phone);expect(action(await view()).review).toEqual(importReview)
  await acceptImport.scrollIntoViewIfNeeded();await expect(acceptImport).toBeInViewport({ratio:1});await phone.screenshot({path:test.info().outputPath('import-review-phone.png')})
  let importAckLost=false
  await phone.route('**/api/agent/interactions/*/save',async route=>{const response=await route.fetch();expect(response.ok(),await response.text()).toBe(true);importAckLost=true;await route.abort('failed')})
  await acceptImport.click();await expect.poll(()=>importAckLost).toBe(true);await phone.unroute('**/api/agent/interactions/*/save')
  await phone.reload();await closeChat(phone)
  await expect(phone.getByRole('heading',{name:'Review alignment collection',exact:true})).toBeVisible()
  expect((await view()).state.activeTaskId).toBe(taskId);expect(action(await view()).workingValues.receipts).toHaveLength(1)
  await phone.getByLabel('Collection name',{exact:true}).fill('My corrected DNA collection')
  await expect(phone.getByRole('button',{name:'Review collection',exact:true})).toBeEnabled();await closeChat(phone);await phone.getByRole('button',{name:'Review collection',exact:true}).click()
  await expect(phone.getByRole('button',{name:'Accept and save collection',exact:true})).toBeEnabled()
  const collectionReview=action(await view()).review;console.info('CC10 collection reviewed',collectionReview)
  await desktop.reload();await closeChat(desktop)
  await expect(desktop.getByLabel('Collection name',{exact:true})).toHaveValue('My corrected DNA collection')
  await expect(desktop.getByRole('button',{name:'Accept and save collection',exact:true})).toBeEnabled();expect(action(await view()).review).toEqual(collectionReview)
  await desktop.getByRole('button',{name:'Accept and save collection',exact:true}).click()
  await expect(desktop.getByText('Collection saved. Ready to align.',{exact:false})).toBeVisible()
  expect((await view()).state.activeTaskId).toBe(taskId)
  await desktop.getByLabel('MAFFT endpoint',{exact:true}).selectOption(endpointId)
  await desktop.getByLabel('Alignment strategy',{exact:true}).selectOption('globalpair')
  await desktop.getByLabel('Refinement iterations',{exact:true}).fill('2')
  await expect.poll(async()=>action(await view()).workingValues.fields?.parameters?.maxIterations).toBe(2)
  await desktop.reload();await closeChat(desktop)
  await expect(desktop.getByLabel('MAFFT endpoint',{exact:true})).toHaveValue(endpointId);await expect(desktop.getByLabel('Refinement iterations',{exact:true})).toHaveValue('2')
  let executionAckLost=false
  await desktop.route('**/api/agent/interactions/*/save',async route=>{const response=await route.fetch();expect(response.ok(),await response.text()).toBe(true);executionAckLost=true;await route.abort('failed')})
  await desktop.getByRole('button',{name:'Run MAFFT',exact:true}).click();await expect.poll(()=>executionAckLost,{timeout:90000}).toBe(true)
  await desktop.unroute('**/api/agent/interactions/*/save');await desktop.reload()
  await expect.poll(async()=>(await view()).state.activeTaskId,{timeout:60000}).toBeNull()
  const finished=await view(),completed=finished.state.tasks[0],result=completed.actions[0];console.info('CC10 MAFFT completed',result.boundResult)
  expect(finished.state.tasks).toHaveLength(1);expect(completed.taskId).toBe(taskId);expect(completed.status).toBe('completed');expect(result.boundResult.type).toBe('DnaAlignmentReference')
  const runId=result.boundResult.references.alignmentRun.recordId,run=await get('records/'+runId),collectionId=result.boundResult.references.collectionRevision.recordId
  expect(run.record.payload.status).toBe('succeeded');expect(run.record.payload.parameters).toEqual({strategy:'globalpair',maxIterations:2});expect(run.record.payload.inputs.queries.id).toBe(collectionId)
  const reopened=await get('sequences/alignment/'+runId),rows=reopened.manifest.artifacts.find((a:any)=>a.name==='alignment').value
  expect(rows.map((r:any)=>r.aligned.replaceAll('-','').toUpperCase()).sort()).toEqual(['AACGTACGT','AACGTTACGT'].sort())
  for(const row of rows){let n=0;expect(row.coordinateMap).toEqual([...row.aligned].map(c=>c==='-'?null:++n))}
  const resultUrl='/ingestion/dna/'+studyId+'?alignment='+runId
  await desktop.goto(resultUrl);await expect(desktop.getByLabel('Aligned sequences',{exact:true})).toBeVisible();await desktop.screenshot({path:test.info().outputPath('saved-alignment-desktop.png')})
  const small=await device(320);await small.goto(resultUrl);await closeChat(small);await expect(small.getByLabel('Aligned sequences',{exact:true})).toBeVisible();await small.reload();await closeChat(small)
  await expect(small.getByLabel('Aligned sequences',{exact:true})).toBeVisible();expect(await get('records/'+runId)).toEqual(run)
  await small.getByRole('button',{name:'Show panel',exact:true}).click();await expect(small.getByRole('log',{name:'Conversation'})).toContainText('Aligned 2 pinned sequences with MAFFT.');await expect(small.getByRole('button',{name:'Send',exact:true})).toBeInViewport({ratio:1})
  await small.screenshot({path:test.info().outputPath('completed-alignment-phone.png')})
  await test.info().attach('cc10-native-proof',{body:JSON.stringify({fixture,finished,run,reopened,desktopAndPhone:true,apiRestart:Boolean(process.env.CC10_RESTART_SERVICE),importAckLost,executionAckLost},null,2),contentType:'application/json'})
 }catch(error){
  await test.info().attach('primary-failure',{body:String(error),contentType:'text/plain'})
  for(const context of contexts)for(const page of context.pages()){await test.info().attach('failure-page',{body:await page.locator('body').innerText({timeout:2000}).catch(()=>''),contentType:'text/plain'});await page.screenshot({timeout:5000,path:test.info().outputPath('failure-'+contexts.indexOf(context)+'.png')}).catch(()=>{})}
  throw error
 }finally{for(const context of contexts)await context.close()}
})
