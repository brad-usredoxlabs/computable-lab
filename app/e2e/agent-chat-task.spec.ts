import {expect,test,type BrowserContext} from '@playwright/test'

/** Uses the running chat/orchestrator/compiler and native material controller.
 * The first HTTP stream is deliberately dropped after the backend finishes.
 * External vendor search is disabled; no scientific proposal is applied. */
test('a dropped chat stream restores its task on another device and keeps its identity through material acquisition',async({browser,request,baseURL})=>{
 test.setTimeout(240000)
 const suffix=Date.now().toString(36).toUpperCase(),actor='USR-CHATENTRY-'+suffix,runId='RUN-chat-entry-'+suffix,graphId='EVG-chat-entry-'+suffix,threadId='chat-entry-'+suffix
 const headers={'x-user-id':actor},ids:string[]=[],contexts:BrowserContext[]=[]
 const reagent='ChatEntryReagent'+suffix,prompt=`Add 1 uL of ${reagent} to wells E4 and F5 of plate1.`
 async function create(schema:string,payload:Record<string,unknown>,as=headers){const response=await request.post('/api/records',{headers:as,data:{schemaId:`https://computable-lab.com/schema/computable-lab/${schema}.schema.yaml`,payload}});expect(response.ok(),await response.text()).toBe(true);ids.push(String(payload.recordId??payload.id))}
 async function device(width:number,height:number){const context=await browser.newContext({baseURL,viewport:{width,height},isMobile:width<500,hasTouch:width<500});contexts.push(context);await context.addInitScript(id=>localStorage.setItem('cl.currentUserId',id),actor);const page=await context.newPage();await page.route('**/api/vendor/exa/search*',route=>route.fulfill({json:{configured:false,items:[]}}));return page}
 try{
  await create('user',{kind:'user',recordId:actor,username:'chat-entry-'+suffix.toLowerCase(),displayName:'BROWSER TEST — chat entry',email:'chat-entry-'+suffix.toLowerCase()+'@example.test',status:'active'},{'x-user-id':'USR-BRAD'})
  const plate={labwareId:'plate1',labwareType:'plate_96',name:'plate1',addressing:{type:'grid',rows:8,columns:12,rowLabels:['A','B','C','D','E','F','G','H'],columnLabels:Array.from({length:12},(_,i)=>String(i+1))},geometry:{maxVolume_uL:300,minVolume_uL:10,wellShape:'round'}}
  await create('event-graph',{kind:'event-graph',id:graphId,name:'BROWSER TEST — chat entry',runId,status:'draft',events:[],labwares:[plate],methodContext:{runId,vocabId:'liquid-handling/v1',platform:'manual',deckVariant:'manual_freeform',locked:false},editorLayout:{surface:'event-editor/v1',placements:[{placementId:'pl-plate1',labwareId:'plate1',location:{kind:'lawn',xMm:16,yMm:16},orientation:'landscape'}]}})
  await create('run',{kind:'run',recordId:runId,title:'BROWSER TEST — chat entry '+suffix,status:'planned',methodEventGraphId:graphId,createdBy:actor})
  await request.put('/api/session',{headers,data:{tabs:[{kind:'run',runId,title:'Chat entry fixture',conversation:{endpoint:'event-editor',scope:runId,threadId}}],activeTabId:'run:'+runId,route:'/runs/'+runId}})
  const laptop=await device(1440,1000)
  let completed=false,chatRequests=0,streamBody=''
  await laptop.route('**/api/ai/assist/stream',async route=>{chatRequests++;const input=route.request().postDataJSON();await test.info().attach('source-context',{body:JSON.stringify({runId:input.context?.runId,eventGraphId:input.context?.eventGraphId,protocolId:input.context?.protocolId,recordId:input.context?.recordId}),contentType:'application/json'});const response=await route.fetch({timeout:180000});streamBody=await response.text();completed=true;await route.abort('failed')})
  await laptop.goto('/runs/'+runId)
  const composer=laptop.getByRole('textbox',{name:'Message',exact:true});await expect(composer).toBeEnabled({timeout:30000});await composer.fill(prompt);await laptop.getByRole('button',{name:'Send',exact:true}).click()
  await expect.poll(()=>completed,{timeout:180000}).toBe(true)
  expect(streamBody).toContain('"type":"agent_task"');expect(streamBody).toContain('"type":"done"')
  const attached=await request.post('/api/agent/chat-tasks/attach',{headers,data:{binding:{endpoint:'event-editor',scope:runId,threadId}}});expect(attached.ok(),await attached.text()).toBe(true)
  const original=(await attached.json()).view;expect(original).toBeTruthy();const conversationId=original.state.conversationId,taskId=original.state.activeTaskId
  expect(original.state.tasks).toHaveLength(1);expect(original.state.tasks[0].chatTurn.phase).toBe('responded')
  expect(original.state.tasks[0].chatTurn.delivery.result.clarificationRequests.some((question:any)=>question.kind==='material'&&question.pendingCheckpoint)).toBe(true)
  const phone=await device(390,844);await phone.goto('/runs/'+runId)
  await phone.waitForURL(url=>url.searchParams.get('agentConversation')===conversationId,{timeout:30000})
  await expect(phone.getByRole('button',{name:'Hide panel',exact:true})).toHaveAttribute('aria-expanded','true')
  const door=phone.getByTestId('chat-clarification-door-add-from-vendor-or-ontology');await expect(door).toBeVisible()
  const materialId='MAT-CHATENTRY-'+suffix;await create('material',{kind:'material',id:materialId,name:reagent,domain:'chemical'})
  await door.click();await phone.waitForURL(url=>url.pathname==='/ingestion/materials')
  const hide=phone.getByRole('button',{name:'Hide panel',exact:true});if(await hide.isVisible())await hide.click()
  const candidate=phone.getByRole('button').filter({hasText:reagent});await expect(candidate.first()).toBeVisible({timeout:30000});await candidate.first().click()
  await phone.getByRole('button',{name:'Use material and return',exact:true}).click()
  await phone.waitForURL(url=>url.pathname==='/runs/'+runId,{timeout:30000});await expect(phone.getByTestId('chat-preview')).toBeInViewport({ratio:1})
  const restored=await(await request.get('/api/agent/material-tasks/'+conversationId,{headers})).json();expect(restored.state.tasks).toHaveLength(1);expect(restored.state.activeTaskId).toBe(taskId)
  const events=restored.state.tasks[0].actions.at(-1).continuation.result.events;expect(events.map((event:any)=>event.details.well)).toEqual(['E4','F5'])
  const graph=await(await request.get('/api/records/'+graphId,{headers})).json();expect(graph.record.payload.events).toEqual([])
  await phone.reload();await expect(phone.getByTestId('chat-preview')).toBeInViewport({ratio:1})
  const thread=await(await request.get(`/api/ai/threads/event-editor?scope=${runId}&threadId=${threadId}`,{headers:{...headers,'x-cl-thread-scope':runId,'x-cl-thread-id':threadId}})).json()
  expect(thread.messages.filter((message:any)=>message.role==='user'&&message.content===prompt)).toHaveLength(1)
  expect(chatRequests).toBe(1)
  await phone.screenshot({path:test.info().outputPath('chat-entry-phone.png')})
  await test.info().attach('task',{body:JSON.stringify(restored,null,2),contentType:'application/json'})
 }finally{
  for(const context of contexts)await context.close()
  let pending=[...new Set(ids)].reverse().filter(id=>id!==actor)
  for(let pass=0;pass<4&&pending.length;pass++){const remaining:string[]=[];for(const id of pending){const response=await request.delete('/api/records/'+id,{headers});if(!response.ok()&&response.status()!==404)remaining.push(id)}pending=remaining}
  expect(pending,'Disposable scientific fixtures must be deleted before their actor').toEqual([])
  await request.delete('/api/records/'+actor,{headers:{'x-user-id':'USR-BRAD'}})
 }
})
