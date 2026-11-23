import {expect,type APIRequestContext,type Page} from '@playwright/test'

/** Exercises the actual shared projection and rendered native anchor; no save/run. */
export async function inspectControllerJourney(page:Page,request:APIRequestContext,conversationId:string,headers:Record<string,string>){
 const response=await request.get('/api/agent/chat-tasks/'+conversationId+'?journey=1',{headers})
 expect(response.ok(),await response.text()).toBe(true)
 const task=await response.json(),view=task.projection.journey
 expect(task.projection.journeyDefinition).toBe('controller');expect(view.definitionId).toBe('controller')
 const step=view.lanes.flatMap((lane:any)=>lane.steps).find((item:any)=>item.id===view.currentStepId)
 expect(step?.canOpen).toBe(true)
 const map=page.getByTestId('journey-map'),writes:string[]=[]
 const watch=(request:any)=>{if(request.method()!=='GET'&&/\/api\/(drafts\/(compile|accept)|agent\/interactions\/[^/]+\/(save|select|advance)|.*execute)/.test(new URL(request.url()).pathname))writes.push(request.url())}
 page.on('request',watch)
 try{
  await expect(map).toBeVisible({timeout:60000})
  await map.getByRole('button',{name:new RegExp('^'+step.label.replace(/[.*+?^${}()|[\]\\]/g,'\\$&')+' (You are here|Needs attention)$')}).click()
  const open=map.getByRole('button',{name:'Open '+step.label,exact:true});await open.focus();await open.press('Enter')
  await expect(page.locator('[data-journey-board="'+step.board+'"]')).toBeFocused({timeout:30000})
  const bounds=await map.evaluate(element=>({client:element.clientWidth,scroll:element.scrollWidth}));expect(bounds.scroll).toBeLessThanOrEqual(bounds.client+1)
  expect(writes).toEqual([])
 }finally{page.off('request',watch)}
 return view
}
