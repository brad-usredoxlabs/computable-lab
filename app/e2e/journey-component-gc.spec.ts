import {test,expect as baseExpect} from '@playwright/test'
import {readFileSync,writeFileSync} from 'node:fs'
import {execFileSync} from 'node:child_process'
const expect=baseExpect.configure({timeout:90000})
test('JCC retains successful GC evidence after a real failed attempt and opens native boards on desktop and phones',async({browser,request,baseURL})=>{
 test.skip(!process.env.JCC_GC_FIXTURE,'Disposable real-engine fixture required');test.setTimeout(900000)
 const f=JSON.parse(readFileSync(process.env.JCC_GC_FIXTURE!,'utf8').trim().split('\n').at(-1)!),headers={'x-user-id':f.actor},views=[]
 const get=async(path:string)=>{const r=await request.get('/api/'+path,{headers,timeout:180000});expect(r.ok(),await r.text()).toBe(true);return r.json()}
 const ready=()=>expect.poll(async()=>{try{return(await request.get('/api/health',{timeout:3000})).ok()}catch{return false}},{timeout:240000}).toBe(true);await ready()
 const before=await get('records/'+f.methodId),attempt=await get('records/'+f.failed.analysisRunId);const attached=await request.post('/api/agent/chat-tasks/attach',{headers,data:{binding:{endpoint:'event-editor',scope:f.runId,threadId:f.threadId}},timeout:180000});expect(attached.ok(),await attached.text()).toBe(true);let route=(await attached.json()).view?.projection.route??'/runs/'+f.runId
 for(const width of [1440,390,320]){
  const c=await browser.newContext({baseURL,viewport:{width,height:900},extraHTTPHeaders:headers});await c.addInitScript(f=>{localStorage.setItem('cl.currentUserId',f.actor);localStorage.setItem('ai-panel-open','true');sessionStorage.setItem('cl.ai-thread-tab-ids',JSON.stringify({[f.runId]:f.threadId}))},f)
  try{const p=await c.newPage();await p.goto(route)
   if(width===1440&&!route.includes('/gc?')){await expect(p.getByTestId('workstate-card-accept')).toBeEnabled({timeout:180000});await p.getByTestId('workstate-card-accept').click();await expect(p).toHaveURL(/\/gc\?/,{timeout:180000});route=p.url()}
   const hide=p.getByRole('button',{name:'Hide panel',exact:true});if(await hide.isVisible())await hide.click();await expect(p.getByTestId('chromatogram-svg')).toBeVisible({timeout:180000})
   const map=p.getByTestId('journey-map');await map.getByRole('button',{name:'Integrate trace Done',exact:true}).click();await expect(p.getByText('The latest attempt failed. Earlier saved evidence remains available; adjust the settings and run explicitly.',{exact:true})).toBeVisible();await map.getByRole('button',{name:'Open Integrate trace',exact:true}).click();await expect(p.locator('[data-journey-board="gc-integrate"]')).toHaveAttribute('open','');await map.getByRole('button',{name:'Identify peaks Done',exact:true}).click();await map.getByRole('button',{name:'Open Identify peaks',exact:true}).click();await expect(p.locator('[data-journey-board="gc-identify"]')).toBeFocused()
   const model=await get('journey/views/gc-review?measurementId='+f.measurementId);expect(model.lanes[0].steps.find((s:any)=>s.id==='integrate')).toMatchObject({completion:'saved',execution:'failed'});views.push(model);await p.screenshot({path:test.info().outputPath('gc-'+width+'.png')})
  }finally{await c.close()}
  if(width===390&&process.env.JCC_RESTART_SERVICE){execFileSync('systemctl',['--user','restart',process.env.JCC_RESTART_SERVICE],{timeout:60000});await ready()}
 }
 expect(await get('records/'+f.methodId)).toEqual(before);expect(await get('records/'+f.failed.analysisRunId)).toEqual(attempt);writeFileSync(test.info().outputPath('gc-projection-proof.json'),JSON.stringify({fixture:f,views,inspectionDidNotWrite:true},null,2))
})
