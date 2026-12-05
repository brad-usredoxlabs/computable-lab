import {expect,test} from '@playwright/test'

/** Baseline strip heights (px) measured BEFORE the compact-strip change with
 * app/scripts/measure-journey-map.mjs at viewport 1280/1440; the full capture
 * lives in /home/brad/opt/qwen4-fleet/reports/journey-compact/measurements-baseline.json.
 * The compact strip must keep the default footprint within 75–90% reduction,
 * i.e. at most 25% of the recorded baseline. */
const BASELINE_STRIP_HEIGHT={default:371.9,paper:274.5}

/** Before ANY interaction the navigator must be the real map: visible region,
 * blue current marker, and a visible semantic label with nonzero bounds. No
 * caret/disclosure/wrapper may hide it (a closed `<details>` ancestor is a
 * defect, and so is any details wrapper anywhere in the map subtree). */
async function expectVisibleNavigator(map:import('@playwright/test').Locator,currentLabel:string){
 const box=await map.boundingBox()
 expect(box,`map region has nonzero bounds`).not.toBeNull()
 expect(box!.width).toBeGreaterThan(0);expect(box!.height).toBeGreaterThan(0)
 expect(await map.evaluate(element=>element.closest('details')!==null)).toBe(false)
 expect(await map.evaluate(element=>{let node:HTMLElement|null=element;while(node){if(node.tagName==='DETAILS'&&!node.open)return true;node=node.parentElement}return false})).toBe(false)
 expect(await map.locator('details').count()).toBe(0)
 const marker=map.locator('.journey-map__steps button[aria-current=step]')
 await expect(marker).toBeVisible()
 const markerBox=await marker.boundingBox()
 expect(markerBox,`current marker has nonzero bounds`).not.toBeNull()
 expect(markerBox!.width).toBeGreaterThan(0);expect(markerBox!.height).toBeGreaterThan(0)
 const label=marker.locator('.journey-map__label')
 await expect(label).toHaveText(currentLabel)
 const labelBox=await label.boundingBox()
 expect(labelBox,`current label has nonzero bounds`).not.toBeNull()
 expect(labelBox!.width).toBeGreaterThan(0);expect(labelBox!.height).toBeGreaterThan(0)
}

test('Journey Map retains the current branch while inspecting and reloading on desktop and phone',async({browser,baseURL})=>{
 for(const width of [1280,390,320]){
  const context=await browser.newContext({baseURL,viewport:{width,height:900},hasTouch:width<500,isMobile:width<500})
  const page=await context.newPage(),errors:string[]=[],writes:string[]=[]
  page.on('pageerror',error=>errors.push(error.message));page.on('request',request=>{if(request.method()!=='GET')writes.push(request.method()+' '+request.url())})
  await page.goto('/e2e/fixtures/journey-map-preview.html?agentConversation=fixture&ws=run%3Atest')
  const map=page.getByRole('region',{name:'Journey Map',exact:true})
  await expect(map).toBeVisible()
  await expectVisibleNavigator(map,'Acquire solvent')
  const current=map.getByRole('button',{name:'Acquire solvent You are here',exact:true})
  await expect(current).toHaveAttribute('aria-current','step')
  await map.getByRole('button',{name:'Select wells Done',exact:true}).click()
  await expect(map.getByRole('heading',{name:'Viewing: Select wells'})).toBeVisible()
  await expect(current).toHaveAttribute('aria-current','step');await expect(current).toHaveAttribute('aria-pressed','false')
  await page.reload();await expect(map.getByRole('heading',{name:'Viewing: Select wells'})).toBeVisible()
  await expect(current).toHaveAttribute('aria-current','step')
  expect(new URL(page.url()).searchParams.get('agentConversation')).toBe('fixture')
  await map.getByRole('button',{name:'Return to current',exact:true}).click()
  await expect(current).toHaveAttribute('aria-pressed','true')
  const bounds=await map.evaluate(element=>({client:element.clientWidth,scroll:element.scrollWidth,buttons:[...element.querySelectorAll('button')].filter(button=>button.getClientRects().length>0).map(button=>({width:button.getBoundingClientRect().width,height:button.getBoundingClientRect().height}))}))
  expect(bounds.scroll).toBeLessThanOrEqual(bounds.client+1)
  if(width<500)for(const button of bounds.buttons){expect(button.width).toBeGreaterThanOrEqual(44);expect(button.height).toBeGreaterThanOrEqual(44)}
  expect(writes).toEqual([]);expect(errors).toEqual([])
  await page.screenshot({path:test.info().outputPath(`journey-map-${width}.png`)})
  await context.close()
 }
})

test('Journey Map defaults to a compact strip with themed rail, on-demand disclosure, and keyboard access',async({browser,baseURL})=>{
 const scenarios=[
  {name:'default',query:'',title:'Synthetic stock creation journey',cue:'Current: Acquire solvent',milestone:'Select wells Done',viewed:'Viewing: Select wells',description:'Choose the missing solvent identity.',accent:'rgb(9, 105, 218)',connector:'rgb(87, 96, 106)',baseline:'default' as const},
  {name:'paper',query:'?case=paper',title:'Take me to the paper ingestion',cue:'Current: Review and save paper claims',milestone:'Locate paper Done',viewed:'Viewing: Locate paper',description:'Review a finding against its pinned PDF and save the selected claims and evidence.',accent:'rgb(9, 105, 218)',connector:'rgb(87, 96, 106)',baseline:'paper' as const},
  {name:'paper-dark',query:'?case=paper&theme=dark',title:'Take me to the paper ingestion',cue:'Current: Review and save paper claims',milestone:'Locate paper Done',viewed:'Viewing: Locate paper',description:'Review a finding against its pinned PDF and save the selected claims and evidence.',accent:'rgb(88, 166, 255)',connector:'rgb(230, 237, 243)',baseline:'paper' as const},
 ]
 for(const width of [1280,1440])for(const scenario of scenarios){
  const context=await browser.newContext({baseURL,viewport:{width,height:900}})
  const page=await context.newPage(),errors:string[]=[],writes:string[]=[]
  page.on('pageerror',error=>errors.push(error.message))
  page.on('console',message=>{if(message.type()==='error')errors.push(message.text())})
  page.on('request',request=>{if(request.method()!=='GET')writes.push(request.method()+' '+request.url())})
  await page.goto('/e2e/fixtures/journey-map-preview.html'+(scenario.query?scenario.query+'&':'?')+'agentConversation=fixture&ws=run%3Atest')
  const map=page.getByRole('region',{name:'Journey Map',exact:true})
  await expect(map).toBeVisible()
  // Before any interaction the navigator is visible and labelled (follow-up requirement).
  await expectVisibleNavigator(map,scenario.name==='default'?'Acquire solvent':'Review and save paper claims')
  // Compact default footprint: ≤25% of the recorded baseline, within the 40–80px strip target.
  const box=(await map.boundingBox())!
  expect(box.height,`${scenario.name}@${width} compact footprint`).toBeLessThanOrEqual(BASELINE_STRIP_HEIGHT[scenario.baseline]*0.25)
  expect(box.height).toBeGreaterThanOrEqual(40)
  // Compact header: journey title + one current-position cue; the redundant big heading is gone.
  await expect(map.getByRole('heading',{name:scenario.title,exact:true})).toBeVisible()
  await expect(map.getByRole('heading',{name:'Journey Map'})).toHaveCount(0)
  await expect(map.getByText(scenario.cue,{exact:true})).toBeVisible()
  // Branch lane: the steps ol grows inside the flex row so its equal-column
  // grid spreads the dots into distinct, wide-enough hit targets.
  if(scenario.name==='default'){
   const branch=await map.locator('.journey-map__lane--branch .journey-map__steps button').evaluateAll(elements=>elements.map(button=>{const rect=button.getBoundingClientRect();return {centerX:rect.left+rect.width/2,width:rect.width}}))
   expect(branch.length).toBe(3)
   const gaps=branch.slice(1).map((button,index)=>button.centerX-branch[index]!.centerX)
   for(const gap of gaps)expect(gap).toBeGreaterThanOrEqual(120)
   for(const button of branch)expect(button.width).toBeGreaterThanOrEqual(44)
   expect(await map.locator('.journey-map__lane--branch .journey-map__steps').evaluate(element=>getComputedStyle(element).flexGrow)).toBe('1')
  }
  // Rail is the centerpiece: blue current dot and a visible, theme-aware connecting line.
  const dot=map.locator('.journey-map__steps button[aria-current=step] .journey-map__dot')
  await expect(dot).toBeVisible()
  expect(await dot.evaluate(element=>getComputedStyle(element).backgroundColor)).toBe(scenario.accent)
  expect(await map.locator('.journey-map__steps li:not(:last-child)').first().evaluate(element=>getComputedStyle(element,'::after').backgroundColor)).toBe(scenario.connector)
  // Detail is collapsed by default; nothing secondary is on screen.
  await expect(map.locator('.journey-map__detail')).toBeHidden()
  const toggle=map.getByRole('button',{name:'Details',exact:true})
  await expect(toggle).toHaveAttribute('aria-expanded','false')
  await toggle.click()
  await expect(toggle).toHaveAttribute('aria-expanded','true')
  await expect(map.getByText(scenario.description,{exact:true})).toBeVisible()
  if(scenario.name!=='default'){
   await expect(map.getByText('Unfinished values remain with the native tool.',{exact:true})).toBeVisible()
   const open=map.getByRole('button',{name:'Open Review and save paper claims',exact:true})
   await expect(open).toBeVisible()
   const url=page.url()
   await open.click()
   expect(await page.evaluate(()=>(window as unknown as {__journeyOpened?:string}).__journeyOpened)).toBe('Review and save paper claims')
   expect(page.url()).toBe(url)
  }
  // Escape dismisses the disclosure and restores focus to the Details control;
  // all essential journey information stays visible without any expansion.
  await page.keyboard.press('Escape')
  await expect(map.locator('.journey-map__detail')).toBeHidden()
  await expect(toggle).toBeFocused()
  await expect(map.getByRole('heading',{name:scenario.title,exact:true})).toBeVisible()
  await expect(map.getByText(scenario.cue,{exact:true})).toBeVisible()
  await expect(map.locator('.journey-map__steps button[aria-current=step] .journey-map__label')).toBeVisible()
  expect(await map.locator('.journey-map__steps li:not(:last-child)').first().evaluate(element=>getComputedStyle(element,'::after').display)).not.toBe('none')
  // Keyboard focus shows the tooltip; leaving focus hides it (nothing is hover-only).
  const milestone=map.getByRole('button',{name:scenario.milestone,exact:true})
  await milestone.focus()
  const tooltip=page.getByRole('tooltip')
  await expect(tooltip).toContainText(scenario.name==='paper'||scenario.name==='paper-dark'?'Find the source article and pin its identity.':'E2:H7, 1 µL per well')
  // The tooltip is portaled out of the card's overflow:auto box and
  // fixed-positioned, so it can never be clipped by the compact strip.
  expect(await tooltip.evaluate(element=>({fixed:getComputedStyle(element).position==='fixed',inCard:Boolean(element.closest('.journey-map'))}))).toEqual({fixed:true,inCard:false})
  const tipBox=(await tooltip.boundingBox())!,viewport=page.viewportSize()!
  expect(tipBox.x).toBeGreaterThanOrEqual(0);expect(tipBox.y).toBeGreaterThanOrEqual(0)
  expect(tipBox.x+tipBox.width).toBeLessThanOrEqual(viewport.width)
  expect(tipBox.y+tipBox.height).toBeLessThanOrEqual(viewport.height)
  await toggle.focus()
  await expect(page.getByRole('tooltip')).toHaveCount(0)
  // Keyboard activation (Enter on a focused milestone) opens the same disclosure.
  await milestone.focus()
  await page.keyboard.press('Enter')
  await expect(map.locator('.journey-map__detail')).toBeVisible()
  await expect(map.getByRole('heading',{name:scenario.viewed,exact:true})).toBeVisible()
  await page.screenshot({path:test.info().outputPath(`journey-compact-${scenario.name}-${width}.png`)})
  expect(writes).toEqual([]);expect(errors).toEqual([])
  await context.close()
 }
})

test('Journey Map stays compact and overflow-free on phones with reachable controls',async({browser,baseURL})=>{
 for(const width of [320,390]){
  const context=await browser.newContext({baseURL,viewport:{width,height:844},hasTouch:true,isMobile:true})
  const page=await context.newPage(),errors:string[]=[],writes:string[]=[]
  page.on('pageerror',error=>errors.push(error.message))
  page.on('console',message=>{if(message.type()==='error')errors.push(message.text())})
  page.on('request',request=>{if(request.method()!=='GET')writes.push(request.method()+' '+request.url())})
  await page.goto('/e2e/fixtures/journey-map-preview.html?case=paper&agentConversation=fixture&ws=run%3Atest')
  const map=page.getByRole('region',{name:'Journey Map',exact:true})
  await expect(map).toBeVisible()
  await expect(map.getByText('Current: Review and save paper claims',{exact:true})).toBeVisible()
  // Current position is visible without any expansion on phones, too.
  await expectVisibleNavigator(map,'Review and save paper claims')
  const overflow=await map.evaluate(element=>({client:element.clientWidth,scroll:element.scrollWidth,body:document.documentElement.scrollWidth,viewport:document.documentElement.clientWidth}))
  expect(overflow.scroll).toBeLessThanOrEqual(overflow.client+1)
  expect(overflow.body).toBeLessThanOrEqual(overflow.viewport+1)
  // The dot/line connector stays visible on phones (contained horizontal rail,
  // not display:none) with the light-theme line colour.
  const connector=await map.locator('.journey-map__steps li:not(:last-child)').first().evaluate(element=>{const style=getComputedStyle(element,'::after');return {display:style.display,background:style.backgroundColor}})
  expect(connector.display).not.toBe('none')
  expect(connector.background).toBe('rgb(87, 96, 106)')
  expect(await map.locator('.journey-map__steps').evaluate(element=>element.scrollWidth<=element.clientWidth+1)).toBe(true)
  // Every actionable control keeps a ≥44×44 touch target.
  const buttons=await map.evaluate(element=>[...element.querySelectorAll('button')].filter(button=>button.getClientRects().length>0).map(button=>({width:button.getBoundingClientRect().width,height:button.getBoundingClientRect().height})))
  expect(buttons.length).toBeGreaterThan(0)
  for(const button of buttons){expect(button.width).toBeGreaterThanOrEqual(44);expect(button.height).toBeGreaterThanOrEqual(44)}
  await page.screenshot({path:test.info().outputPath(`journey-compact-paper-phone-${width}.png`)})
  // Expanded details stay reachable and are not clipped by a fixed height.
  await map.getByRole('button',{name:'Details',exact:true}).click()
  await expect(map.getByText('Review a finding against its pinned PDF and save the selected claims and evidence.',{exact:true})).toBeVisible()
  const detail=await map.locator('.journey-map__detail').evaluate(element=>({client:element.clientHeight,scroll:element.scrollHeight}))
  expect(detail.scroll).toBeLessThanOrEqual(detail.client+1)
  await page.screenshot({path:test.info().outputPath(`journey-compact-paper-phone-details-${width}.png`)})
  // Focus tooltip on phones: portaled, fixed, viewport-contained, labelled.
  await map.getByRole('button',{name:'Details',exact:true}).click()
  const phoneMilestone=map.getByRole('button',{name:'Locate paper Done',exact:true})
  await phoneMilestone.focus()
  const phoneTip=page.getByRole('tooltip')
  await expect(phoneTip).toContainText('Locate paper')
  await expect(phoneTip).toContainText('Done')
  const phoneTipBox=(await phoneTip.boundingBox())!
  expect(phoneTipBox.x).toBeGreaterThanOrEqual(0)
  expect(phoneTipBox.x+phoneTipBox.width).toBeLessThanOrEqual(width)
  await page.screenshot({path:test.info().outputPath(`journey-compact-paper-phone-tooltip-${width}.png`)})
  expect(writes).toEqual([]);expect(errors).toEqual([])
  await context.close()
 }
})

test('single-step paper journey renders one dot with a visible label, never collapsed, in both themes',async({browser,baseURL})=>{
 for(const theme of ['light','dark'])for(const width of [1280,1440]){
  const context=await browser.newContext({baseURL,viewport:{width,height:900}})
  const page=await context.newPage(),errors:string[]=[],writes:string[]=[]
  page.on('pageerror',error=>errors.push(error.message))
  page.on('console',message=>{if(message.type()==='error')errors.push(message.text())})
  page.on('request',request=>{if(request.method()!=='GET')writes.push(request.method()+' '+request.url())})
  await page.goto('/e2e/fixtures/journey-map-preview.html?case=single-step&theme='+theme+'&agentConversation=fixture&ws=run%3Atest')
  const map=page.getByRole('region',{name:'Journey Map',exact:true})
  await expect(map).toBeVisible()
  // Before any click/hover/focus/expansion: the whole navigator is visible.
  await expectVisibleNavigator(map,'Review and save paper claims')
  // Exactly one milestone: one dot, one visible label; nothing invented.
  expect(await map.locator('.journey-map__steps button').count()).toBe(1)
  expect(await map.locator('.journey-map__label').count()).toBe(1)
  await expect(map.getByRole('heading',{name:'Take me to the paper ingestion',exact:true})).toBeVisible()
  await expect(map.getByText('Current: Review and save paper claims',{exact:true})).toBeVisible()
  // Height stays against the ORIGINAL paper baseline (≤25% of 274.5px, ≥40px).
  const box=(await map.boundingBox())!
  expect(box.height,`single-step@${width} compact footprint`).toBeLessThanOrEqual(BASELINE_STRIP_HEIGHT.paper*0.25)
  expect(box.height).toBeGreaterThanOrEqual(40)
  // Secondary detail only lives in the disclosure; closing it keeps the essentials.
  await expect(map.locator('.journey-map__detail')).toBeHidden()
  const toggle=map.getByRole('button',{name:'Details',exact:true})
  await toggle.click()
  await expect(map.getByText('Review a finding against its pinned PDF and save the selected claims and evidence.',{exact:true})).toBeVisible()
  await page.screenshot({path:test.info().outputPath(`journey-single-step-${theme}-${width}.png`)})
  await toggle.click()
  await expect(map.locator('.journey-map__detail')).toBeHidden()
  await expect(map.locator('.journey-map__steps button[aria-current=step] .journey-map__label')).toBeVisible()
  await expect(map.getByRole('heading',{name:'Take me to the paper ingestion',exact:true})).toBeVisible()
  expect(writes).toEqual([]);expect(errors).toEqual([])
  await context.close()
 }
})

test('GC scientist can revisit identification without accepting or executing while navigating',async({browser,baseURL})=>{
 test.skip(!process.env.JOURNEY_MAP_GC_URL,'Requires an existing readable, settled GC integration; this case makes no scientific writes.')
 const context=await browser.newContext({baseURL,viewport:{width:1440,height:1000},extraHTTPHeaders:{'x-user-id':process.env.JOURNEY_MAP_ACTOR??'USR-BRAD'}})
 const page=await context.newPage(),writes:string[]=[]
 await context.addInitScript(actor=>{localStorage.setItem('cl.currentUserId',actor);localStorage.setItem('ai-panel-open','false')},process.env.JOURNEY_MAP_ACTOR??'USR-BRAD')
 await page.route('**/api/**',route=>{
  const request=route.request(),path=new URL(request.url()).pathname
  if(request.method()!=='GET'&&(/\/drafts\/(compile|accept)/.test(path)||/\/agent\/interactions\/.*\/(save|select)/.test(path)||/\/execute/.test(path))){writes.push(path);return route.abort()}
  return route.continue()
 })
 try{
  await page.goto(process.env.JOURNEY_MAP_GC_URL!)
  const map=page.getByRole('region',{name:'Journey Map',exact:true})
  await expect(map).toBeVisible({timeout:60000})
  await expect(page.getByTestId('chromatogram-svg')).toBeVisible({timeout:60000})
  expect(await map.getByRole('button',{name:'Integrate trace Done'}).evaluate(button=>getComputedStyle(button).borderTopWidth)).toBe('0px')
  await map.getByRole('button',{name:/Identify peaks (Done|You are here)/}).click()
  await map.getByRole('button',{name:'Open Identify peaks',exact:true}).click()
  await expect(page.locator('[data-journey-board="identify"]')).toBeVisible()
  await page.reload();await expect(page.getByRole('heading',{name:/Identify peaks/})).toBeVisible({timeout:60000})
  await expect(page.getByTestId('chromatogram-svg')).toBeVisible()
  expect(writes).toEqual([])
  await page.screenshot({path:test.info().outputPath('gc-revisited-identification.png')})
 }finally{await context.close()}
})