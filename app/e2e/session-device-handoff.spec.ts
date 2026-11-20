import {expect,test,type BrowserContext} from '@playwright/test'

/** Real API + independent storage contexts. Never resets the scientist's session. */
test('laptop and phone resume the same run and selected conversation',async({browser,request,baseURL})=>{
 test.setTimeout(120000)
 const suffix=Date.now().toString(36).toUpperCase(),userId='USR-HANDOFF-'+suffix
 const first='RUN-handoff-a-'+suffix,second='RUN-handoff-b-'+suffix
 const userHeaders={'x-user-id':userId},contexts:BrowserContext[]=[]
 async function create(kind:string,payload:Record<string,unknown>,headers?:Record<string,string>){
  const response=await request.post('/api/records',{headers,data:{schemaId:`https://computable-lab.com/schema/computable-lab/${kind}.schema.yaml`,payload}})
  expect(response.ok(),await response.text()).toBe(true)
 }
 async function session(){return(await(await request.get('/api/session',{headers:userHeaders})).json()).session}
 async function device(viewport:{width:number;height:number}){
  const context=await browser.newContext({baseURL,viewport});contexts.push(context)
  await context.addInitScript(id=>localStorage.setItem('cl.currentUserId',id),userId)
  return context.newPage()
 }
 try{
  await create('user',{kind:'user',recordId:userId,username:'handoff-'+suffix.toLowerCase(),displayName:'BROWSER TEST — device handoff',email:'handoff-'+suffix.toLowerCase()+'@example.test',status:'active'})
  for(const id of [first,second])await create('run',{kind:'run',recordId:id,title:'BROWSER TEST — handoff '+id,status:'planned'},userHeaders)
  const laptop=await device({width:1440,height:1000})
  await laptop.goto('/runs/'+first)
  await expect.poll(async()=>{const s=await session();return s.tabs.find((t:any)=>t.runId===first)?.conversation?.threadId},{timeout:30000}).toBeTruthy()
  const binding=(await session()).tabs.find((t:any)=>t.runId===first).conversation
  const message='Device handoff transcript '+suffix
  const seeded=await request.post('/api/ai/threads/'+binding.endpoint,{headers:{...userHeaders,'x-cl-thread-id':binding.threadId,...(binding.scope?{'x-cl-thread-scope':binding.scope}:{})},data:{message:{role:'assistant',content:message}}})
  expect(seeded.ok(),await seeded.text()).toBe(true)
  await laptop.reload()
  await expect(laptop.getByTestId('harness-chat-pane').getByText(message,{exact:true})).toBeVisible({timeout:20000})
  const phone=await device({width:390,height:844})
  await phone.goto('/')
  await expect(phone).toHaveURL(new RegExp('/runs/'+first+'(?:\\?|$)'),{timeout:20000})
  await expect(phone.getByTestId('harness-chat-pane').getByText(message,{exact:true})).toBeAttached({timeout:20000})
  expect(await phone.evaluate(()=>JSON.parse(sessionStorage.getItem('cl.ai-thread-tab-ids')??'{}'))).toMatchObject({[binding.scope??'']:binding.threadId})
  await laptop.goto('/runs/'+second)
  await expect.poll(async()=>(await session()).activeTabId,{timeout:20000}).toContain(second)
  await phone.evaluate(()=>window.dispatchEvent(new Event('focus')))
  await expect(phone).toHaveURL(new RegExp('/runs/'+second+'(?:\\?|$)'),{timeout:20000})
  await phone.reload()
  await expect(phone).toHaveURL(new RegExp('/runs/'+second+'(?:\\?|$)'),{timeout:20000})
  // Let mount-time registration and its documented 500ms save settle before
  // checking an idle focus read. Pending local edits correctly defer a pull.
  await phone.waitForTimeout(700)
  const chat=await phone.getByTestId('harness-chat-pane').elementHandle()
  const checked=phone.waitForResponse(r=>r.url().endsWith('/api/session')&&r.request().method()==='GET',{timeout:10000})
  await phone.evaluate(()=>window.dispatchEvent(new Event('focus')));await checked
  expect(await phone.getByTestId('harness-chat-pane').evaluate((node,original)=>node===original,chat)).toBe(true)
  await phone.screenshot({path:test.info().outputPath('phone-handoff.png')})
  await test.info().attach('session',{body:JSON.stringify(await session(),null,2),contentType:'application/json'})
 }finally{
  for(const context of contexts)await context.close()
  for(const id of [second,first])await request.delete('/api/records/'+id,{headers:userHeaders}).catch(()=>{})
  await request.delete('/api/records/'+userId).catch(()=>{})
 }
})
