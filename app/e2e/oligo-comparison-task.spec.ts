import {expect as playwrightExpect,test,type BrowserContext} from '@playwright/test'
import {readFileSync} from 'node:fs'
import {execFileSync} from 'node:child_process'
const expect=playwrightExpect.configure({timeout:45000})

test('CC-11b retains comparison and child intake across devices, native saves, real MAFFT and explicit revision',async({browser,request,baseURL})=>{
 test.skip(!process.env.CC11B_FIXTURE,'Requires a seeded disposable actor/project and real MAFFT endpoint.')
 test.setTimeout(600000)
 const fixture=JSON.parse(readFileSync(process.env.CC11B_FIXTURE!,'utf8').trim().split('\n').at(-1)!),{actor,studyId,threadId,alignmentRunId,endpointId}=fixture,headers={'x-user-id':actor},contexts:BrowserContext[]=[]
 const get=async(path:string)=>{const r=await request.get('/api/'+path,{headers,timeout:90000});expect(r.ok(),await r.text()).toBe(true);return r.json()}
 const device=async(width:number)=>{
  const context=await browser.newContext({baseURL,viewport:{width,height:900},isMobile:width<500,hasTouch:width<500,extraHTTPHeaders:headers});contexts.push(context)
  await context.addInitScript(({actor,studyId,threadId})=>{localStorage.setItem('cl.currentUserId',actor);localStorage.setItem('ai-panel-open','true');sessionStorage.setItem('cl.ai-thread-tab-ids',JSON.stringify({[studyId]:threadId}));sessionStorage.setItem('cl.ai-active-conversation',JSON.stringify({endpoint:'sequences',scope:studyId}))},{actor,studyId,threadId})
  const page=await context.newPage();page.setDefaultTimeout(45000);return page
 }
 const closeChat=async(page:any)=>{const button=page.getByRole('button',{name:'Hide panel',exact:true});if(await button.isVisible())await button.click()}
 let conversationId=''
 const view=()=>get('agent/chat-tasks/'+conversationId),active=(v:any)=>v.state.tasks.find((t:any)=>t.taskId===v.state.activeTaskId),action=(v:any)=>{const t=active(v);return t?.actions.find((a:any)=>a.actionId===t.currentActionId)}
 const childBases='ACGTAGCTAGCGATGCTACGATCGTAGCTAG'
 try{
  await expect.poll(async()=>{try{await get('records/'+actor);return true}catch{return false}},{timeout:90000}).toBe(true);const originalBackbone=await get('records/'+alignmentRunId)
  const desktop=await device(1440);await desktop.goto(fixture.originRoute)
  await expect(desktop.getByTestId('workstate-card-accept')).toBeEnabled({timeout:90000});await desktop.getByTestId('workstate-card-accept').click()
  await expect(desktop).toHaveURL(new RegExp('/sequences/oligo-comparison/'+alignmentRunId))
  conversationId=new URL(desktop.url()).searchParams.get('agentConversation')!;expect(conversationId).toBeTruthy()
  await expect(desktop.getByLabel('Compare CC11b library probe (oligo specification)',{exact:true})).toBeEnabled({timeout:90000});await closeChat(desktop)
  await desktop.getByLabel('Compare CC11b library probe (oligo specification)').check();await desktop.getByLabel('Role for CC11b library probe (oligo specification)').selectOption('probe')
  await desktop.getByLabel('Comparison name').fill('Retained scientist comparison')
  await desktop.getByText('Advanced comparison settings',{exact:true}).click();await desktop.getByLabel('Comparison MAFFT endpoint').selectOption(endpointId)
  await expect.poll(async()=>action(await view())?.workingValues.fields?.label).toBe('Retained scientist comparison')
  const opened=await view(),taskId=opened.state.activeTaskId,parentId=action(opened).actionId;expect(opened.state.tasks).toHaveLength(1)
  const phone=await device(390);await phone.goto(desktop.url());await closeChat(phone)
  await expect(phone.getByLabel('Comparison name')).toHaveValue('Retained scientist comparison');await expect(phone.getByLabel('Role for CC11b library probe (oligo specification)')).toHaveValue('probe')
  await expect(phone.getByTestId('journey-map')).toContainText('Run comparison')
  await phone.getByRole('button',{name:'Add primer',exact:true}).click();await expect(phone).toHaveURL(/\/intake\?/)
  await expect(phone.getByLabel('Sequence, 5′ → 3′',{exact:true})).toBeEnabled();await closeChat(phone)
  await phone.getByLabel('Name',{exact:true}).fill('CC11b supplied child primer');await phone.getByLabel('Sequence, 5′ → 3′',{exact:true}).fill(childBases)
  await phone.getByRole('button',{name:'Add modification',exact:true}).click();await phone.getByLabel('Modification label',{exact:true}).fill('Biotin')
  await expect.poll(async()=>action(await view())?.workingValues.fields?.sequence?.residues).toBe(childBases)
  const childView=await view();expect(action(childView).parent.actionId).toBe(parentId);expect(active(childView).actions[0].workingValues.fields.label).toBe('Retained scientist comparison')
  if(process.env.CC11B_RESTART_SERVICE){execFileSync('systemctl',['--user','restart',process.env.CC11B_RESTART_SERVICE],{timeout:60000});await expect.poll(async()=>{try{return (await request.get('/api/health',{timeout:3000})).ok()}catch{return false}},{timeout:90000}).toBe(true)}
  await phone.reload();await expect(phone.getByLabel('Name',{exact:true})).toHaveValue('CC11b supplied child primer');await expect(phone.getByLabel('Sequence, 5′ → 3′',{exact:true})).toHaveValue(childBases);await expect(phone.getByLabel('Modification label',{exact:true})).toHaveValue('Biotin');await closeChat(phone)
  let childAckLost=false
  await phone.route('**/api/agent/interactions/*/save',async route=>{const response=await route.fetch();expect(response.ok(),await response.text()).toBe(true);childAckLost=true;await route.abort('failed')})
  const save=phone.getByRole('button',{name:'Save oligo and return',exact:true});await save.scrollIntoViewIfNeeded();await expect(save).toBeInViewport({ratio:1});await phone.screenshot({path:test.info().outputPath('child-intake-390.png')});await save.click()
  await expect.poll(()=>childAckLost).toBe(true);await phone.unroute('**/api/agent/interactions/*/save');await phone.reload()
  await expect.poll(async()=>action(await view())?.actionId).toBe(parentId)
  await expect(phone.getByLabel('Compare CC11b supplied child primer (oligo specification)')).toBeChecked();await expect(phone.getByLabel('Comparison name')).toHaveValue('Retained scientist comparison');await expect(phone.getByLabel('Role for CC11b library probe (oligo specification)')).toHaveValue('probe')
  const returned=await view();expect(active(returned).taskId).toBe(taskId);expect(active(returned).actions).toHaveLength(2);expect(action(returned).boundInputs.primer.type).toBe('OligoReference')
  await desktop.goto(returned.projection.route);await closeChat(desktop);await expect(desktop.getByLabel('Compare CC11b supplied child primer (oligo specification)')).toBeChecked();await expect(desktop.getByRole('button',{name:'Review comparison',exact:true})).toHaveCount(0)
  let executionAckLost=false
  await desktop.route('**/api/agent/interactions/*/save',async route=>{const response=await route.fetch({timeout:90000});expect(response.ok(),await response.text()).toBe(true);executionAckLost=true;await route.abort('failed')})
  await desktop.getByRole('button',{name:'Run comparison',exact:true}).click();await expect.poll(()=>executionAckLost,{timeout:90000}).toBe(true);await desktop.unroute('**/api/agent/interactions/*/save');await desktop.reload()
  await expect.poll(async()=>(await view()).state.activeTaskId,{timeout:60000}).toBeNull()
  const finished=await view(),completed=finished.state.tasks.find((t:any)=>t.taskId===taskId),result=completed.actions.find((a:any)=>a.actionId===parentId)
  expect(completed.status).toBe('completed');expect(result.boundResult.type).toBe('OligoComparisonReference');expect(result.boundResult.references.comparisonArtifact.recordKind).toBe('analysis-output-artifact')
  expect(result.workingValues.execution.phase).toBe('succeeded')
  const runId=result.boundResult.references.comparisonRun.recordId,run=await get('records/'+runId),saved=await get('sequences/oligo-placement/'+runId)
  expect(run.record.payload.status).toBe('succeeded');expect(saved.comparison.oligos).toHaveLength(2)
  expect(saved.review.oligos.find((o:any)=>o.recordId===fixture.oligoId).modifications).toEqual([{position:'5-prime',label:'FAM',role:'reporter'},{position:'3-prime',label:'BHQ-1',role:'quencher'}])
  const backbone=await get('sequences/alignment/'+alignmentRunId);expect(saved.comparison.backbone).toEqual(backbone.manifest.artifacts.find((a:any)=>a.name==='alignment').value)
  for(const oligo of saved.comparison.oligos){
   expect(oligo.orientations).toHaveLength(2)
   for(const orientation of oligo.orientations){expect(orientation.coordinateMap.map((base:any)=>base.oligoPosition).sort((a:number,b:number)=>a-b)).toEqual(Array.from({length:oligo.residues.length},(_,i)=>i+1));expect(orientation.score).toBe(orientation.perReference.reduce((n:number,row:any)=>n+row.score,0));for(const row of orientation.perReference)expect(row.score).toBe(row.exact*2+row.compatible*0-row.mismatches*3-(row.referenceGaps+row.queryGaps+row.unmappedBases)*4)}
  }
  expect(await get('records/'+alignmentRunId)).toEqual(originalBackbone)
  const resultUrl=finished.projection.delivery.payload.nativeSelection.url
  await desktop.goto(resultUrl);await expect(desktop.getByText('Saved comparison · succeeded',{exact:true})).toBeVisible();await expect(desktop.getByLabel('Aligned sequences',{exact:true})).toBeVisible();await closeChat(desktop)
  expect(new URL(desktop.url()).searchParams.has('agentInspect')).toBe(true);await desktop.screenshot({path:test.info().outputPath('saved-comparison-desktop.png')})
  const small=await device(320);await small.goto(resultUrl);await closeChat(small);await expect(small.getByText('Saved comparison · succeeded',{exact:true})).toBeVisible();await small.reload();await closeChat(small);expect(await get('records/'+runId)).toEqual(run)
  await expect(small.getByRole('button',{name:'Revise saved comparison',exact:true})).toBeVisible();await small.getByRole('button',{name:'Revise saved comparison',exact:true}).click()
  await expect(small.getByLabel('Comparison name')).toHaveValue('Retained scientist comparison');await expect(small.getByLabel('Role for CC11b library probe (oligo specification)')).toHaveValue('probe')
  await small.getByLabel('Role for CC11b library probe (oligo specification)').selectOption('primer');await expect.poll(async()=>action(await view())?.workingValues.fields?.selection?.find((row:any)=>row.recordId===fixture.oligoId)?.role).toBe('primer')
  const revised=await view();expect(active(revised).taskId).toBe(taskId);expect(action(revised).input.revisesActionId).toBe(parentId);expect(active(revised).actions.find((a:any)=>a.actionId===parentId).boundResult).toEqual(result.boundResult);expect(await get('records/'+runId)).toEqual(run)
  const runButton=small.getByRole('button',{name:'Run comparison',exact:true});await runButton.scrollIntoViewIfNeeded();await expect(runButton).toBeInViewport({ratio:1});await small.screenshot({path:test.info().outputPath('revised-selection-320.png')})
  await small.getByRole('button',{name:'Add probe',exact:true}).click();await small.getByRole('button',{name:'Cancel and return to comparison',exact:true}).click();await expect(small.getByLabel('Role for CC11b library probe (oligo specification)')).toHaveValue('primer')
  await runButton.scrollIntoViewIfNeeded();await runButton.focus();await expect(runButton).toBeFocused();await runButton.press('Enter');await expect.poll(async()=>(await view()).state.activeTaskId,{timeout:90000}).toBeNull()
  const revisedFinished=await view();expect(revisedFinished.state.tasks.find((t:any)=>t.taskId===taskId).actions.filter((a:any)=>a.adapterId==='oligo-comparison')).toHaveLength(2);expect(await get('records/'+runId)).toEqual(run)
  await test.info().attach('cc11b-scientific-proof',{body:JSON.stringify({fixture,finished,run,saved,revisedFinished,childAckLost,executionAckLost,apiRestart:Boolean(process.env.CC11B_RESTART_SERVICE)},null,2),contentType:'application/json'})
 }catch(error){
  await test.info().attach('primary-failure',{body:String(error),contentType:'text/plain'})
  for(const context of contexts)for(const page of context.pages()){await test.info().attach('failure-page',{body:await page.locator('body').innerText({timeout:2000}).catch(()=>''),contentType:'text/plain'});await page.screenshot({timeout:5000,path:test.info().outputPath('failure-'+contexts.indexOf(context)+'.png')}).catch(()=>{})}
  throw error
 }finally{await Promise.all(contexts.map(context=>context.close()))}
})
