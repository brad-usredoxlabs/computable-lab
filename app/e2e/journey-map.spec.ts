import {expect,test} from '@playwright/test'

test('Journey Map retains the current branch while inspecting and reloading on desktop and phone',async({browser,baseURL})=>{
 for(const width of [1280,390,320]){
  const context=await browser.newContext({baseURL,viewport:{width,height:900},hasTouch:width<500,isMobile:width<500})
  const page=await context.newPage(),errors:string[]=[],writes:string[]=[]
  page.on('pageerror',error=>errors.push(error.message));page.on('request',request=>{if(request.method()!=='GET')writes.push(request.method()+' '+request.url())})
  await page.goto('/e2e/fixtures/journey-map-preview.html?agentConversation=fixture&ws=run%3Atest')
  const map=page.getByRole('region',{name:'Journey Map',exact:true})
  await expect(map).toBeVisible()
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
  const bounds=await map.evaluate(element=>({client:element.clientWidth,scroll:element.scrollWidth,buttons:[...element.querySelectorAll('button')].map(button=>({width:button.getBoundingClientRect().width,height:button.getBoundingClientRect().height}))}))
  expect(bounds.scroll).toBeLessThanOrEqual(bounds.client+1)
  if(width<500)for(const button of bounds.buttons){expect(button.width).toBeGreaterThanOrEqual(44);expect(button.height).toBeGreaterThanOrEqual(44)}
  expect(writes).toEqual([]);expect(errors).toEqual([])
  await page.screenshot({path:test.info().outputPath(`journey-map-${width}.png`)})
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
  await page.reload();await expect(map.getByRole('heading',{name:/Identify peaks/})).toBeVisible({timeout:60000})
  await expect(page.getByTestId('chromatogram-svg')).toBeVisible()
  expect(writes).toEqual([])
  await page.screenshot({path:test.info().outputPath('gc-revisited-identification.png')})
 }finally{await context.close()}
})
