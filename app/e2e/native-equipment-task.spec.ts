import {expect,test} from '@playwright/test'
test('live equipment creation uses the controller and native form without a parallel Apply',async({browser,request,baseURL})=>{
 test.setTimeout(180000)
 const suffix=Date.now().toString(36).toUpperCase(),actor='USR-CC06-E-'+suffix,runId='RUN-cc06-equipment-'+suffix,headers={'x-user-id':actor},ids:string[]=[],name='MVP spatula '+suffix
 const create=async(schema:string,payload:any,as=headers)=>{const r=await request.post('/api/records',{headers:as,data:{schemaId:`https://computable-lab.com/schema/computable-lab/${schema}.schema.yaml`,payload}});expect(r.ok(),await r.text()).toBe(true);ids.push(String(payload.recordId??payload.id))}
 let conversationId=''
 const context=await browser.newContext({baseURL,viewport:{width:390,height:844},isMobile:true,hasTouch:true})
 try{
  await create('user',{kind:'user',recordId:actor,username:'cc06-e-'+suffix.toLowerCase(),displayName:'BROWSER TEST CC06 equipment',email:'cc06-e-'+suffix.toLowerCase()+'@example.test',status:'active'},{'x-user-id':'USR-BRAD'})
  await create('run',{kind:'run',recordId:runId,title:'BROWSER TEST CC06 equipment',status:'planned',createdBy:actor})
  await context.addInitScript(id=>{localStorage.setItem('cl.currentUserId',id);localStorage.setItem('ai-panel-open','true')},actor)
  const page=await context.newPage();await page.goto('/runs/'+runId)
  const input=page.getByRole('textbox',{name:'Message',exact:true});await expect(input).toBeEnabled({timeout:45000})
  const responsePromise=page.waitForResponse(r=>r.url().includes('/api/ai/assist/stream')&&r.request().method()==='POST',{timeout:120000})
  await input.fill(`Create our local equipment record for a spatula named "${name}". It is a real spatula already in our lab. Only create the equipment record, do not place anything on a deck or propose events.`);await page.getByRole('button',{name:'Send',exact:true}).click()
  const response=await responsePromise,stream=await response.text();await test.info().attach('live-provider-stream',{body:stream,contentType:'text/plain'});expect(response.ok()).toBe(true)
  const review=page.getByRole('button',{name:'Review '+name,exact:true});await expect(review).toBeVisible({timeout:120000});await expect(page.getByTestId('chat-preview')).toHaveCount(0);await review.click();await page.waitForURL(url=>url.pathname==='/record/new/equipment'&&url.searchParams.has('agentConversation'))
  await expect(page.getByTestId('harness-chat-pane')).toHaveCount(1);await expect(page.getByTestId('harness-chat-pane')).toBeAttached();conversationId=new URL(page.url()).searchParams.get('agentConversation')!
  const view=async()=>{const r=await request.get('/api/agent/chat-tasks/'+conversationId,{headers});expect(r.ok(),await r.text()).toBe(true);return r.json()}
  const before=await view(),action=before.state.tasks[0].actions[0],recordId=action.input.ids.equipment;ids.push(recordId);expect((await request.get('/api/records/'+recordId,{headers})).status()).toBe(404)
  await expect(page.getByTestId('record-create-submit')).toBeVisible({timeout:30000});await page.reload();await expect(page.getByTestId('record-create-panel')).toContainText(name,{timeout:30000})
  const hide=page.getByRole('button',{name:'Hide panel',exact:true});if(await hide.isVisible())await hide.click()
  await page.getByRole('checkbox',{name:'I attest that this physical sample or equipment exists.'}).check()
  const save=page.getByTestId('record-create-submit');await save.scrollIntoViewIfNeeded();await expect(save).toBeInViewport({ratio:1});await page.screenshot({path:test.info().outputPath('equipment-phone-native.png')});await save.click()
  await page.waitForURL(url=>url.pathname==='/runs/'+runId,{timeout:45000});await expect.poll(async()=>(await view()).state.activeTaskId).toBeNull()
  const saved=await request.get('/api/records/'+recordId,{headers});expect(saved.ok(),await saved.text()).toBe(true);expect((await saved.json()).record.payload).toMatchObject({kind:'equipment',name});await test.info().attach('native-equipment-result',{body:JSON.stringify(await view(),null,2),contentType:'application/json'})
 }finally{
  if(conversationId){const r=await request.get('/api/agent/chat-tasks/'+conversationId,{headers});if(r.ok())for(const task of (await r.json()).state.tasks)for(const action of task.actions){for(const ref of Object.values(action.boundResult?.references??{}) as any[])ids.push(ref.recordId);if(action.review)ids.push(action.review.draftId)}}
  await context.close()
  let pending=[...new Set(ids)].filter(id=>id!==actor).reverse();for(let pass=0;pass<6&&pending.length;pass++){const remaining:string[]=[];for(const id of pending){const r=await request.delete('/api/records/'+id,{headers});if(!r.ok()&&r.status()!==404)remaining.push(id)}pending=remaining}expect(pending,'Remove scientific fixtures before their actor').toEqual([])
  if(ids.includes(actor)){const r=await request.delete('/api/records/'+actor,{headers:{'x-user-id':'USR-BRAD'}});expect(r.ok(),await r.text()).toBe(true)}
 }
})
