import {chromium} from '@playwright/test'
import {mkdirSync} from 'node:fs'
const [,,base='http://localhost:5174/e2e/fixtures/journey-map-preview.html',out='test-results/journey-map']=process.argv
mkdirSync(out,{recursive:true})
const browser=await chromium.launch()
for(const [name,query,width] of [['tooltip-default','',1280],['tooltip-paper-dark','?case=paper&theme=dark',1280]]){
 const page=await browser.newPage({viewport:{width,height:900}})
 await page.goto(base+query)
 const map=page.getByRole('region',{name:'Journey Map',exact:true})
 await page.getByRole('button',{name:query?'Locate paper Done':'Select wells Done',exact:true}).focus()
 await page.waitForTimeout(150)
 await map.screenshot({path:`${out}/${name}-${width}.png`})
 await page.screenshot({path:`${out}/${name}-full-${width}.png`})
 await page.close()
}
await browser.close()
console.log('done')
