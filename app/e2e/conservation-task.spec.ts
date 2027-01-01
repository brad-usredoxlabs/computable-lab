import {test,expect as baseExpect,type BrowserContext} from '@playwright/test'
import {readFileSync,writeFileSync} from 'node:fs'
import {execFileSync} from 'node:child_process'
const expect=baseExpect.configure({timeout:45000})
test('CC-11c retains scientific choices, search scope and append-only region revisions through cold devices and lost responses',async({browser,request,baseURL})=>{
 test.skip(!process.env.CC11C_FIXTURE,'Requires private disposable fixtures and a real MAFFT backbone.')
 test.setTimeout(600000)
 const fixturePath=process.env.CC11C_FIXTURE!,fixture=JSON.parse(readFileSync(fixturePath,'utf8').trim().split('\n').at(-1)!),headers={'x-user-id':fixture.actor},contexts:BrowserContext[]=[]
 const node=process.env.CC11C_NODE??'/home/brad/.local/share/mise/installs/node/26.13.1/bin/node',tsx=process.env.CC11C_TSX??'/home/brad/.local/state/computable-5174/tools/node_modules/tsx/dist/cli.mjs',configPath=process.env.CC11C_CONFIG??'/home/brad/.local/state/computable-runtime/5192-cc.yaml'
 const script=(name:string,args:Record<string,unknown>)=>JSON.parse(execFileSync(node,[tsx,'app/e2e/fixtures/'+name,JSON.stringify({...args,fixturePath,configPath})],{cwd:'..',encoding:'utf8',timeout:120000,maxBuffer:10000000}).trim().split('\n').at(-1)!)
 const get=async(path:string)=>{const r=await request.get('/api/'+path,{headers,timeout:90000});expect(r.ok(),await r.text()).toBe(true);return r.json()}
 const device=async(width:number)=>{
  const context=await browser.newContext({baseURL,viewport:{width,height:900},isMobile:width<500,hasTouch:width<500,extraHTTPHeaders:headers});contexts.push(context)
  await context.addInitScript(({actor,studyId,threadId})=>{localStorage.setItem('cl.currentUserId',actor);localStorage.setItem('ai-panel-open','true');sessionStorage.setItem('cl.ai-thread-tab-ids',JSON.stringify({[studyId]:threadId}));sessionStorage.setItem('cl.ai-active-conversation',JSON.stringify({endpoint:'sequences',scope:studyId}))},fixture)
  const page=await context.newPage();page.setDefaultTimeout(45000);return page
 }
 const closeChat=async(page:any)=>{const b=page.getByRole('button',{name:'Hide panel',exact:true});if(await b.isVisible())await b.click()}
 const restart=async()=>{if(process.env.CC11C_RESTART_SERVICE){execFileSync('systemctl',['--user','restart',process.env.CC11C_RESTART_SERVICE],{timeout:60000});await expect.poll(async()=>{try{return(await request.get('/api/health',{timeout:3000})).ok()}catch{return false}},{timeout:90000}).toBe(true)}}
 let id='';const view=()=>get('agent/chat-tasks/'+id),current=(v:any)=>{const t=v.state.tasks.find((t:any)=>t.taskId===v.state.activeTaskId);return t?.actions.find((a:any)=>a.actionId===t.currentActionId)}
 try{
  await expect.poll(async()=>{try{await get('records/'+fixture.actor);return true}catch{return false}},{timeout:90000}).toBe(true)
  const originalAlignment=await get('records/'+fixture.alignmentRunId),desktop=await device(1440);await desktop.goto(fixture.originRoute);await expect(desktop.getByTestId('workstate-card-accept')).toBeEnabled({timeout:90000});await desktop.getByTestId('workstate-card-accept').click()
  await expect(desktop).toHaveURL(new RegExp('/sequences/regions/'+fixture.alignmentRunId));id=new URL(desktop.url()).searchParams.get('agentConversation')!;expect(id).toBeTruthy()
  await expect(desktop.getByLabel('Scientific question')).toBeEnabled({timeout:90000});await closeChat(desktop)
  await desktop.getByLabel('Region set name').fill('Retained target region choice');await desktop.getByLabel('Calculation',{exact:true}).selectOption('target_outgroup_separation_v1')
  for(let i=1;i<=3;i++)await desktop.getByLabel('Group for CC11c reference '+i,{exact:true}).selectOption(i===3?'outgroup':'target')
  await desktop.getByLabel('Minimum column coverage').fill('0.8');await desktop.getByLabel('Review notes').fill('Retain my manual biological rationale')
  await desktop.getByLabel('Start column',{exact:true}).fill('2');await desktop.getByLabel('End column',{exact:true}).fill('20');await desktop.getByRole('button',{name:'Add region',exact:true}).click()
  await expect.poll(async()=>current(await view())?.workingValues.fields?.regions?.length).toBe(1)
  const started=await view(),taskId=started.state.activeTaskId,parentId=current(started).actionId
  const phone=await device(390);await phone.goto(desktop.url());await closeChat(phone);await expect(phone.getByLabel('Review notes')).toHaveValue('Retain my manual biological rationale');await expect(phone.getByLabel('Group for CC11c reference 3')).toHaveValue('outgroup')
  await restart();await phone.reload();await closeChat(phone);await expect(phone.getByLabel('Review notes')).toHaveValue('Retain my manual biological rationale');await expect(phone.getByTestId('journey-map')).toContainText('Select regions')
  let searchAckLost=false
  await phone.route('**/api/sequences/regions/task/*/search',async route=>{script('retained-region-search.mts',{conversationId:id,input:route.request().postDataJSON()});searchAckLost=true;await route.abort('failed')})
  await phone.getByText('Retained source searches and coverage',{exact:true}).click();await phone.getByLabel('Nucleotide search query').fill('CC11c deterministic fixture query');await phone.getByRole('button',{name:'Search and retain results',exact:true}).click();await expect.poll(()=>searchAckLost,{timeout:120000}).toBe(true);await phone.unroute('**/api/sequences/regions/task/*/search');await phone.reload();await closeChat(phone)
  const searchHeading=phone.getByText('CC11c deterministic fixture query · 3 returned of 50',{exact:true});await expect(searchHeading).toBeVisible();await searchHeading.click()
  await phone.getByLabel('Decision for CC11C-REF1.1').selectOption('selected');await phone.getByLabel('Decision for CC11C-EXCLUDED.2').selectOption('rejected');await phone.getByLabel('Rejection reason for CC11C-EXCLUDED.2').fill('Outside this supplied comparison')
  await expect.poll(async()=>Object.values(current(await view())?.workingValues.fields?.searchDecisions??{}).length).toBe(1)
  let saveAckLost=false
  await phone.route('**/api/agent/interactions/*/save',async route=>{const r=await route.fetch({timeout:120000});expect(r.ok(),await r.text()).toBe(true);saveAckLost=true;await route.abort('failed')})
  const save=phone.getByRole('button',{name:'Save regions',exact:true});await save.scrollIntoViewIfNeeded();await expect(save).toBeInViewport({ratio:1});await phone.screenshot({path:test.info().outputPath('region-choices-390.png')});await save.click();await expect.poll(()=>saveAckLost,{timeout:120000}).toBe(true);await phone.unroute('**/api/agent/interactions/*/save');await phone.reload()
  await expect.poll(async()=>(await view()).state.activeTaskId,{timeout:90000}).toBeNull()
  const completed=await view(),task=completed.state.tasks.find((t:any)=>t.taskId===taskId),root=task.actions.find((a:any)=>a.actionId===parentId);expect(root.boundResult.type).toBe('ConservationRegionsReference')
  const firstId=root.continuation.nativeSelection.regionSetId,first=await get('sequences/regions/'+firstId),source=await get('sequences/regions/task/'+id+'/source'),alignment=source.rows,groups=first.declaration.groups
  const selected=alignment.filter((r:any)=>groups.target.includes(r.sequenceId)),outside=alignment.filter((r:any)=>groups.outgroup.includes(r.sequenceId)),scores:number[]=[]
  for(let c=1;c<20;c++){if([...selected,...outside].some((r:any)=>!/[ACGT]/i.test(r.aligned[c])))continue;scores.push(Math.max(...'ACGT'.split('').map(b=>selected.filter((r:any)=>r.aligned[c].toUpperCase()===b).length/selected.length*(1-outside.filter((r:any)=>r.aligned[c].toUpperCase()===b).length/outside.length))))}
  expect(first.intervals[0].metricValue).toBeCloseTo(scores.reduce((a,b)=>a+b,0)/scores.length);expect(first.intervals[0].coverage).toBeCloseTo(scores.length/19);expect(first.searchRefs).toHaveLength(1);expect(first.searchDecisions[first.searchRefs[0].id]['CC11C-EXCLUDED.2']).toEqual({status:'rejected',reason:'Outside this supplied comparison'})
  for(const row of first.intervals[0].perSequence)expect(row.positions).toEqual(alignment.find((r:any)=>r.sequenceId===row.sequenceId).coordinateMap.slice(1,20))
  expect(await get('records/'+fixture.alignmentRunId)).toEqual(originalAlignment)
  await desktop.goto(root.continuation.nativeSelection.url);await closeChat(desktop);await expect(desktop.getByText('Saved regions · verified',{exact:true})).toBeVisible();await expect(desktop.getByLabel('Saved scientific choices')).toContainText('Outgroup: CC11c reference 3');await desktop.screenshot({path:test.info().outputPath('saved-regions-desktop.png')})
  const dependent=script('region-dependent.mts',{regionSetId:firstId}),oldDependent=await get('records/'+dependent.oligoId)
  await restart()
  const small=await device(320);await small.goto(root.continuation.nativeSelection.url);await closeChat(small);await expect(small.getByText('Saved regions · verified',{exact:true})).toBeVisible();expect(await get('sequences/regions/'+firstId)).toEqual(first)
  await small.getByRole('button',{name:'Revise saved regions',exact:true}).click();await expect(small.getByLabel('Review notes')).toHaveValue('Retain my manual biological rationale');await small.getByRole('button',{name:'Remove region 2–20',exact:true}).click()
  await small.getByLabel('Start column',{exact:true}).fill('3');await small.getByLabel('End column',{exact:true}).fill('21');await small.getByRole('button',{name:'Add region',exact:true}).click();await small.getByLabel('Review notes').fill('Later decision, retaining previous manual work')
  const next=small.getByRole('button',{name:'Save regions',exact:true});await next.scrollIntoViewIfNeeded();await expect(next).toBeInViewport({ratio:1});await next.focus();await expect(next).toBeFocused();await small.screenshot({path:test.info().outputPath('revised-regions-320.png')});const response=small.waitForResponse(r=>r.url().includes('/api/agent/interactions/')&&r.url().endsWith('/save'),{timeout:120000});await next.press('Enter');const revisedSave=await response;expect(revisedSave.ok(),await revisedSave.text()).toBe(true)
  await expect.poll(async()=>(await view()).state.activeTaskId,{timeout:120000}).toBeNull()
  const finished=await view(),revisedTask=finished.state.tasks.find((t:any)=>t.taskId===taskId),roots=revisedTask.actions.filter((a:any)=>a.adapterId==='sequence-regions');expect(roots).toHaveLength(2);expect(roots[1].input.revisesActionId).toBe(parentId)
  const revised=await get('sequences/regions/'+roots[1].continuation.nativeSelection.regionSetId);expect(new Set(revised.dependencyReview.affected.map((a:any)=>a.recordId+':'+a.revisionRef.id)).size).toBe(revised.dependencyReview.affected.length);expect(revised.dependencyReview.affected.some((a:any)=>a.recordId===dependent.oligoId)).toBe(true);expect(revised.dependencyReview.affected.some((a:any)=>a.recordId===dependent.unrelatedId)).toBe(false)
  expect(await get('records/'+dependent.oligoId)).toEqual(oldDependent);expect(await get('sequences/regions/'+firstId)).toEqual(first);expect(await get('records/'+fixture.alignmentRunId)).toEqual(originalAlignment)
  await desktop.goto(roots[1].continuation.nativeSelection.url);await closeChat(desktop);await expect(desktop.getByText('Dependent scientific work needs review',{exact:true})).toBeVisible();await desktop.screenshot({path:test.info().outputPath('revised-saved-regions-desktop.png')})
  writeFileSync(test.info().outputPath('scientific-readback.json'),JSON.stringify({fixture,completed,first,revised,finished,source,dependent,searchAckLost,saveAckLost,realMafftBackbone:true,searchProvider:'explicit deterministic fixture through native search owner'},null,2))
 }catch(error){for(const [i,c] of contexts.entries())for(const p of c.pages()){await test.info().attach('failure-page-'+i,{body:await p.locator('body').innerText({timeout:2000}).catch(()=>''),contentType:'text/plain'});await p.screenshot({path:test.info().outputPath('failure-'+i+'.png'),timeout:5000}).catch(()=>{})}throw error}
 finally{await Promise.all(contexts.map(c=>c.close()))}
})
