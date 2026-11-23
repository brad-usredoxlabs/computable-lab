import {test,expect} from '@playwright/test'
import {readFileSync,writeFileSync} from 'node:fs'
import {execFileSync} from 'node:child_process'
import {inspectControllerJourney} from './helpers/controllerJourney'
test('reopens current native boards from the original conversation with their exact prefilled context',async({browser,request,baseURL})=>{
 test.skip(!process.env.CC16_COMPONENT_FIXTURE,'Requires new disposable native owner fixtures');test.setTimeout(180000)
 const f=JSON.parse(readFileSync(process.env.CC16_COMPONENT_FIXTURE!,'utf8').trim().split('\n').at(-1)!),headers={'x-user-id':f.actor}
 for(const [family,width] of [['equipment',1440],['protocol',320]] as const){
  const initial=f[family].view,task=initial.state.tasks[0],action=task.actions.find((item:any)=>item.actionId===task.currentActionId)
  const context=await browser.newContext({baseURL,extraHTTPHeaders:headers,viewport:{width,height:900}})
  await context.addInitScript(actor=>{localStorage.setItem('cl.currentUserId',actor);localStorage.setItem('ai-panel-open','true')},f.actor)
  try{
   const page=await context.newPage(),writes:string[]=[],url=new URL(initial.projection.originRoute,baseURL)
   page.on('request',r=>{const path=new URL(r.url()).pathname;if(r.method()!=='GET'&&(/^\/api\/records(?:\/[^/]+)?$/.test(path)||/\/drafts\/(compile|accept)|\/execute|\/protocol-authoring$/.test(path)))writes.push(r.method()+' '+path)})
   url.searchParams.set('agentConversation',initial.state.conversationId);url.searchParams.set('agentTask',task.taskId)
   await page.goto(url.toString());await inspectControllerJourney(page,request,initial.state.conversationId,headers)
   expect(new URL(page.url()).searchParams.get('prefillName')).toBe(String(action.input.query??task.context.query??''))
   expect(writes).toEqual([])
   await page.screenshot({path:test.info().outputPath('reopened-'+family+'-'+width+'.png')})
  }finally{await context.close()}
 }
})
test('native equipment and protocol owners share verified journey facts across desktop and phones',async({browser,request,baseURL})=>{
 test.skip(!process.env.CC16_COMPONENT_FIXTURE,'Requires new disposable native owner fixtures')
 test.setTimeout(360000)
 const f=JSON.parse(readFileSync(process.env.CC16_COMPONENT_FIXTURE!,'utf8').trim().split('\n').at(-1)!),headers={'x-user-id':f.actor},proof:any[]=[]
 const get=async(path:string)=>{const r=await request.get('/api/'+path,{headers});expect(r.ok(),await r.text()).toBe(true);return r.json()}
 for(const family of ['equipment','protocol']){
  let view=f[family].view,route=view.projection.route
  const id=view.state.conversationId
  for(const width of [1440,390,320]){
   const context=await browser.newContext({baseURL,extraHTTPHeaders:headers,viewport:{width,height:900},isMobile:width<500,hasTouch:width<500})
   await context.addInitScript(actor=>{localStorage.setItem('cl.currentUserId',actor);localStorage.setItem('ai-panel-open','true')},f.actor)
   try{
    const page=await context.newPage();await page.goto(route);await inspectControllerJourney(page,request,id,headers)
    await page.screenshot({path:test.info().outputPath(family+'-'+width+'.png')})
    if(width===390&&process.env.COMPUTABLE_E2E_RESTART_API_SERVICE){
     execFileSync('systemctl',['--user','restart',process.env.COMPUTABLE_E2E_RESTART_API_SERVICE],{timeout:60000})
     await expect.poll(async()=>{try{return(await request.get('/api/health')).ok()}catch{return false}},{timeout:120000}).toBe(true)
     await page.reload();await inspectControllerJourney(page,request,id,headers)
    }
    if(width===320){
     const hide=page.getByRole('button',{name:'Hide panel',exact:true});if(await hide.isVisible())await hide.click()
     if(family==='equipment'){
      await page.getByRole('checkbox',{name:'I attest that this physical sample or equipment exists.',exact:true}).check()
      const save=page.getByTestId('record-create-submit');await expect(save).toBeEnabled();await save.focus();await save.press('Enter')
     }else{
      await page.getByRole('checkbox',{name:/I reviewed the source context/}).check()
      await page.getByRole('button',{name:'Review save',exact:true}).click();await page.getByRole('button',{name:'Accept and save',exact:true}).click()
      await expect.poll(async()=>(await get('agent/chat-tasks/'+id)).state.tasks[0].actions.at(-1)?.adapterId,{timeout:60000}).toBe('protocol-handoff')
      view=await get('agent/chat-tasks/'+id);await page.goto(view.projection.route);await inspectControllerJourney(page,request,id,headers)
      await page.screenshot({path:test.info().outputPath('handoff-320.png')})
      for(const handoffWidth of [1440,390]){const check=await browser.newContext({baseURL,extraHTTPHeaders:headers,viewport:{width:handoffWidth,height:900}});try{await check.addInitScript(actor=>{localStorage.setItem('cl.currentUserId',actor);localStorage.setItem('ai-panel-open','true')},f.actor);const p=await check.newPage();await p.goto(view.projection.route);await inspectControllerJourney(p,request,id,headers);await p.screenshot({path:test.info().outputPath('handoff-'+handoffWidth+'.png')})}finally{await check.close()}}
      const hideAgain=page.getByRole('button',{name:'Hide panel',exact:true});if(await hideAgain.isVisible())await hideAgain.click()
      await page.getByRole('button',{name:'Review attachment',exact:true}).click();await page.getByRole('button',{name:'Attach and return',exact:true}).click()
     }
     await expect.poll(async()=>(await get('agent/chat-tasks/'+id)).state.activeTaskId,{timeout:60000}).toBeNull()
     const final=await get('agent/chat-tasks/'+id+'?journey=1');expect(final.projection.journey.status).toBe('completed');proof.push(final)
    }
   }finally{await context.close()}
  }
 }
 writeFileSync(test.info().outputPath('native-owner-proof.json'),JSON.stringify({fixture:f,proof,limits:'Starting proposals and stored source extraction are fixtures; native saves and shared facts are real.'},null,2))
})
