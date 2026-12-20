// Baseline/after measurement for the compact Journey Map task.
// Usage: node scripts/measure-journey-map.mjs <baseUrl> <outJson> [phase]
import {chromium} from '@playwright/test'
import {writeFileSync} from 'node:fs'

const [,,baseUrl,outJson,phase]=process.argv
const cases=[
 {name:'multi-step',query:''},
 {name:'paper',query:'?case=paper'},
 {name:'paper-dark',query:'?case=paper&theme=dark'},
]
const results={phase:phase??'measure',generatedAt:new Date().toISOString(),baseUrl,viewports:{}}
const browser=await chromium.launch({executablePath:process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH||undefined})
for(const width of [1280,1440]){
 const context=await browser.newContext({baseURL:baseUrl,viewport:{width,height:900}})
 const page=await context.newPage()
 for(const c of cases){
  await page.goto('/e2e/fixtures/journey-map-preview.html'+c.query)
  const map=page.getByTestId('journey-map')
  await map.waitFor()
  const box=await map.evaluate(el=>{const r=el.getBoundingClientRect();return {width:Math.round(r.width*10)/10,height:Math.round(r.height*10)/10,top:Math.round(r.top),bottom:Math.round(r.bottom)}})
  const key=`${c.name}@${width}`
  results.viewports[key]={width,case:c.name,...box}
  await page.screenshot({path:outJson.replace(/\.json$/,'')+`-${phase??'measure'}-${c.name}-${width}.png`,fullPage:false})
 }
 await context.close()
}
// phone widths, paper case
for(const width of [320,390]){
 const context=await browser.newContext({baseURL:baseUrl,viewport:{width,height:844},hasTouch:true,isMobile:true})
 const page=await context.newPage()
 await page.goto('/e2e/fixtures/journey-map-preview.html?case=paper')
 const map=page.getByTestId('journey-map')
 await map.waitFor()
 const box=await map.evaluate(el=>{const r=el.getBoundingClientRect();return {width:Math.round(r.width*10)/10,height:Math.round(r.height*10)/10}})
 results.viewports[`paper@${width}`]={width,case:'paper',...box}
 await page.screenshot({path:outJson.replace(/\.json$/,'')+`-${phase??'measure'}-paper-${width}.png`,fullPage:true})
 await context.close()
}
await browser.close()
writeFileSync(outJson,JSON.stringify(results,null,2)+'\n')
console.log(JSON.stringify(results.viewports,null,2))