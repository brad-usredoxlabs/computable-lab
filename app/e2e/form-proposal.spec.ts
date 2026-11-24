import {test,expect} from '@playwright/test'
import {readFileSync} from 'node:fs'
import {createRequire} from 'node:module'
import {resolve} from 'node:path'
const require=createRequire(resolve('../server/package.json'))
const library=require('yaml').parse(readFileSync(resolve('../schema/registry/compound-classes/restek-35077.yaml'),'utf8'))
const html=`<html><head><meta name="viewport" content="width=device-width,initial-scale=1"/><script type="module">import RefreshRuntime from '/@react-refresh';RefreshRuntime.injectIntoGlobalHook(window);window.$RefreshReg$=()=>{};window.$RefreshSig$=()=>type=>type;window.__vite_plugin_react_preamble_installed__=true;</script><script type="module" src="/@vite/client"></script></head><body><div id="root"></div><script type="module" src="/e2e/fixtures/form-proposal-preview.tsx"></script></body></html>`
for(const width of [1440,390])test(`reviews 35 native rows and settings, edits, rejects and accepts once at ${width}px`,async({page})=>{
 await page.setViewportSize({width,height:900})
 await page.addInitScript(library=>{(window as any).proposalReference=library},library)
 const writes:string[]=[]
 await page.route('**/api/**',async route=>{if(route.request().method()!=='GET')writes.push(route.request().url());await route.abort()})
 await page.route('**/__form-proposal-fixture',route=>route.fulfill({contentType:'text/html',body:html}))
 await page.goto('/__form-proposal-fixture')
 await page.getByRole('button',{name:'Show proposed mapping and settings'}).click()
 await expect(page.getByRole('button',{name:'Accept assignments and save'})).toHaveCount(1)
 await expect(page.locator('[data-proposed-field]')).toHaveCount(36)
 await expect(page.getByTestId('proposal-params-peak_width_s')).toHaveValue('18')
 const selects=page.getByTestId('gc-assignment-panel').locator('tbody tr td:nth-child(3) select')
 await expect(selects).toHaveCount(35);await expect(selects.nth(0)).toHaveValue(library.candidates[2].compoundId);await expect(selects.nth(34)).toHaveValue(library.candidates[36].compoundId)
 await page.getByTestId('proposal-params-peak_width_s').fill('20')
 await page.getByRole('button',{name:'Reject changes'}).click()
 await expect(page.getByTestId('proposal-params-peak_width_s')).toHaveValue('12');await expect(selects.nth(0)).toHaveValue('')
 await page.getByRole('button',{name:'Show proposed mapping and settings'}).click()
 await page.getByTestId('proposal-params-peak_width_s').fill('21')
 await page.getByRole('button',{name:'Accept assignments and save'}).click()
 const accepted=JSON.parse(await page.getByTestId('accepted-form').innerText());expect(accepted.names).toHaveLength(35);expect(accepted.parameters.peak_width_s).toBe(21);expect(accepted.names.every((name:any)=>name.state==='suggested')).toBe(true)
 expect(writes).toEqual([])
 expect(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth)).toBe(true)
})
