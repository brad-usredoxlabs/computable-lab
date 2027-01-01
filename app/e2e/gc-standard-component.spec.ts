import {expect,test} from '@playwright/test'
const html=`<html><head><meta name="viewport" content="width=device-width,initial-scale=1"/><style>body{margin:0}*{box-sizing:border-box}</style><script type="module">import RefreshRuntime from '/@react-refresh';RefreshRuntime.injectIntoGlobalHook(window);window.$RefreshReg$=()=>{};window.$RefreshSig$=()=>type=>type;window.__vite_plugin_react_preamble_installed__=true;</script><script type="module" src="/@vite/client"></script></head><body><div id="root"></div><script type="module" src="/e2e/fixtures/component-transition.tsx"></script></body></html>`
for(const width of [1440,390,320])test(`GC saved-standard handoff, inspection and return retain edits at ${width}px`,async({page},info)=>{
 const params='agentConversation=CNV-fixture&agentTask=TASK-fixture&gc=1',route=(action:string)=>'/__component-transition/'+action+'?'+params+'&agentAction='+action
 const source={taskId:'TASK-fixture',actionId:'producer',component:'gc-review',title:'Producer',status:'pending'}
 const destination={id:'compare-multiple-samples',title:'Compare multiple samples',component:'fixture-consumer',status:'ready',transitionSupported:true,evidenceHash:'selected-evidence'}
 const context={source,lifecycle:{contractHash:'contract',pendingReview:{draftId:'DRAFT-pending'},acceptedOutputs:{annotatedStandard:{status:'ready',value:{id:'GCSTD-existing',revisionRef:{id:'REV-selected'}}}},destinations:[destination]},outputLabels:{reference:'Saved result'},currentRoute:route('producer'),inspectionRoute:'/__component-transition/inspect?'+params+'&agentInspect=producer',resumeAvailable:false}
 let state:any={state:{conversationId:'CNV-fixture',revision:2,activeTaskId:'TASK-fixture',binding:{endpoint:'sequences',threadId:'retained-thread'},tasks:[{taskId:'TASK-fixture',status:'waiting',context:{},currentActionId:'producer',actions:[{actionId:'producer',adapterId:'gc-review',status:'pending',input:{},workingValues:{fields:{note:'Original work'}}}]}]},projection:{route:route('producer'),originRoute:'/sequences',taskId:'TASK-fixture'}}
 const writes:string[]=[],commands:any[]=[]
 await page.setViewportSize({width,height:900})
 await page.route('**/__component-transition/**',r=>r.fulfill({contentType:'text/html',body:html}))
 await page.route(url=>url.pathname.startsWith('/api/'),async r=>{
  const path=new URL(r.request().url()).pathname,method=r.request().method(),task=state.state.tasks[0]
  if(method!=='GET')writes.push(path)
  if(path.endsWith('/continuation')){const parent=new URL(r.request().url()).searchParams.get('actionId')==='producer';return r.fulfill({json:parent?{...context,resumeAvailable:task.currentActionId==='consumer',currentRoute:state.projection.route}:{...context,source:{...source,actionId:'consumer',title:'Consumer'},lifecycle:{...context.lifecycle,destinations:[],acceptedOutputs:{}}}})}
  if(path.endsWith('/update')){const body=r.request().postDataJSON();task.actions.find((a:any)=>a.actionId===body.actionId).workingValues=body.workingValues;state.state.revision++}
  if(path.endsWith('/transition')){const body=r.request().postDataJSON();commands.push(body);expect(body.expectedRevision).toBe(state.state.revision);expect(body.evidenceHash).toBe('selected-evidence');task.actions[0].status='suspended';if(!task.actions[1])task.actions.push({actionId:'consumer',adapterId:'fixture-consumer',status:'pending',input:{},workingValues:{fields:{note:''}},componentTransition:{sourceActionId:'producer',inputs:{reference:{id:'REV-selected'}}}});task.actions[1].status='pending';task.currentActionId='consumer';state.state.revision++;state.projection.route=route('consumer')}
  if(path.endsWith('/resume')){task.actions[1].status='suspended';task.actions[0].status='pending';task.currentActionId='producer';state.state.revision++;state.projection.route=route('producer')}
  return r.fulfill({json:structuredClone(state)})
 })
 const errors:string[]=[];page.on('pageerror',e=>errors.push(e.message))
 await page.goto(route('producer'));await expect(page.getByTestId('gc-standard-continuation').getByText('REV-selected',{exact:true})).toBeVisible()
 await page.getByLabel('Working note').fill('Buffered producer edit')
 const next=page.getByTestId('gc-standard-continuation').getByRole('button',{name:'Compare multiple samples',exact:true});await next.focus();await next.press('Enter')
 await expect(page.getByRole('heading',{name:'Receiving component'})).toBeVisible();expect(state.state.tasks[0].actions[0].workingValues.fields.note).toBe('Buffered producer edit')
 await page.getByLabel('Working note').fill('Buffered consumer edit')
 await page.getByRole('button',{name:'View saved inputs'}).click();await expect(page.getByRole('heading',{name:'Saved input inspection'})).toBeVisible();await expect(page.getByTestId('owner')).toHaveText('consumer')
 expect(state.state.tasks[0].actions[1].workingValues.fields.note).toBe('Buffered consumer edit')
 await page.getByRole('button',{name:'Return to current work'}).click();await expect(page.getByLabel('Working note')).toHaveValue('Buffered consumer edit')
 await page.reload();await expect(page.getByLabel('Working note')).toHaveValue('Buffered consumer edit')
 await page.getByRole('button',{name:'Return to Producer edits'}).click();await expect(page.getByLabel('Working note')).toHaveValue('Buffered producer edit')
 await page.getByTestId('gc-standard-continuation').getByRole('button',{name:'Compare multiple samples',exact:true}).click();await expect(page.getByLabel('Working note')).toHaveValue('Buffered consumer edit')
 await page.screenshot({path:info.outputPath('retained-navigation-'+width+'.png')})
 expect(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth)).toBe(true);expect(errors).toEqual([]);expect(commands).toHaveLength(2);expect(state.state.tasks[0].actions).toHaveLength(2)
 expect(writes.every(path=>/\/(update|transition|resume)$/.test(path))).toBe(true)
})

// A lost streaming response leaves polling as the only record of the AI result.
// These deliberately use an older bookmark with no agentAction query parameter.
for(const width of [1440,390,320])for(const automatic of [false,true])test(`GC pending response ${automatic?'opens analysis through polling':'re-enables the comparison button'} at ${width}px`,async({page},info)=>{
 const params='agentConversation=CNV-fixture&agentTask=TASK-fixture&gc=1',producer='/__component-transition/producer?'+params,consumer='/__component-transition/consumer?'+params+'&agentAction=consumer'
 const source={taskId:'TASK-fixture',actionId:'producer',component:'gc-review',title:'Producer',status:'pending'}
 const destination={id:'compare-multiple-samples',title:'Compare multiple samples',component:'fixture-consumer',status:'ready',transitionSupported:true,evidenceHash:'selected-evidence'}
 const continuation={source,lifecycle:{contractHash:'contract',pendingReview:null,acceptedOutputs:{annotatedStandard:{status:'ready',value:{id:'GCSTD-existing',revisionRef:{id:'REV-selected'}}}},destinations:[destination]},outputLabels:{annotatedStandard:'Saved standard'},currentRoute:producer,inspectionRoute:'/__component-transition/inspect?'+params+'&agentInspect=producer',resumeAvailable:false}
 const state:any={state:{conversationId:'CNV-fixture',revision:482,activeTaskId:'TASK-fixture',binding:{endpoint:'sequences',threadId:'retained-thread'},tasks:[{taskId:'TASK-fixture',status:'waiting',context:{},currentActionId:'producer',turns:[{phase:'compiling',messageId:'pending'}],actions:[{actionId:'producer',adapterId:'gc-review',status:'pending',input:{},workingValues:{fields:{note:'Saved producer work'}}}]}]},projection:{route:producer,originRoute:'/sequences',taskId:'TASK-fixture'}}
 const writes:string[]=[],errors:string[]=[];page.on('pageerror',e=>errors.push(e.message))
 const openConsumer=()=>{const task=state.state.tasks[0];task.actions[0].status='suspended';task.actions.push({actionId:'consumer',adapterId:'fixture-consumer',status:'pending',input:{},workingValues:{fields:{}},componentTransition:{sourceActionId:'producer',inputs:{annotatedStandard:{id:'GCSTD-existing',revisionRef:{id:'REV-selected'}}}}});task.currentActionId='consumer';state.state.revision++;state.projection.route=consumer}
 await page.setViewportSize({width,height:900})
 await page.route('**/__component-transition/**',r=>r.fulfill({contentType:'text/html',body:html}))
 await page.route(url=>url.pathname.startsWith('/api/'),async r=>{
  const path=new URL(r.request().url()).pathname
  if(r.request().method()!=='GET')writes.push(path)
  if(path.endsWith('/continuation'))return r.fulfill({json:new URL(r.request().url()).searchParams.get('actionId')==='producer'?continuation:{...continuation,source:{...source,actionId:'consumer'},lifecycle:{...continuation.lifecycle,destinations:[]}}})
  if(path.endsWith('/transition')){expect(state.state.tasks[0].turns[0].phase).toBe('responded');expect(r.request().postDataJSON()).toMatchObject({expectedRevision:state.state.revision,transitionId:'compare-multiple-samples',evidenceHash:'selected-evidence'});openConsumer()}
  return r.fulfill({json:structuredClone(state)})
 })
 await page.goto(producer)
 const card=page.getByTestId('gc-standard-continuation'),button=card.getByRole('button',{name:'Compare multiple samples',exact:true})
 await expect(card.getByText('REV-selected',{exact:true})).toBeVisible();await expect(button).toBeDisabled();await expect(card.getByRole('status')).toContainText('Preparing AI response')
 await page.screenshot({path:info.outputPath('gc-pending-'+width+'.png')});expect(writes).toEqual([])
 state.state.tasks[0].turns[0].phase='responded';state.state.revision++
 if(automatic)openConsumer()
 else{await expect(button).toBeEnabled({timeout:15000});await expect(card.getByRole('status')).toHaveCount(0);await button.focus();await button.press('Enter')}
 await expect(page).toHaveURL(new RegExp('/consumer\\?'),{timeout:15000});await expect(page.getByRole('heading',{name:'Receiving component'})).toBeVisible()
 expect(state.state.tasks[0].actions).toHaveLength(2);expect(state.state.tasks[0].actions[0].workingValues.fields.note).toBe('Saved producer work');expect(writes).toEqual(automatic?[]:['/api/agent/interactions/CNV-fixture/transition']);expect(errors).toEqual([])
 await page.screenshot({path:info.outputPath('gc-recovered-'+width+'.png')})
})
