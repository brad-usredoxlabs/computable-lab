import {test,expect} from '@playwright/test'
import {readFileSync,mkdirSync} from 'node:fs'
import {createRequire} from 'node:module'
import {resolve} from 'node:path'
const require=createRequire(resolve('../server/package.json'))
// The advice text under test comes from the authored versioned contract, not
// from component prose; the fixture renders exactly this data.
const contract=require('yaml').parse(readFileSync(resolve('../config/sequence-analysis/primer3-engine-semantics.yaml'),'utf8'))
// The react plugin requires the refresh preamble and the vite client is
// imported by every transformed module; the chromium project below disables
// Chromium's local network access checks so the HMR websocket connects and
// the page stays console-clean (asserted at the end of the test).
const html=`<html><head><meta name="viewport" content="width=device-width,initial-scale=1"/><script type="module">import RefreshRuntime from '/@react-refresh';RefreshRuntime.injectIntoGlobalHook(window);window.$RefreshReg$=()=>{};window.$RefreshSig$=()=>type=>type;window.__vite_plugin_react_preamble_installed__=true;</script><script type="module" src="/@vite/client"></script></head><body><div id="root"></div><script type="module" src="/e2e/fixtures/primer-design-parameters-preview.tsx"></script></body></html>`
const artifactDir=process.env.CL_BROWSER_ARTIFACT_DIR||resolve('../artifacts/primer-design-native-ai-v1')
test('explains each Primer3 design parameter from the contract and restores the exact baseline on reject without any write',async({page})=>{
 mkdirSync(artifactDir,{recursive:true})
 await page.setViewportSize({width:1440,height:1200})
 const consoleErrors:string[]=[]
 page.on('console',message=>{if(message.type()==='error')consoleErrors.push(message.text())})
 page.on('pageerror',error=>consoleErrors.push(String(error)))
 await page.addInitScript(contract=>{(window as any).primerContract=contract},contract)
 const writes:string[]=[]
 await page.route('**/api/**',async route=>{if(route.request().method()!=='GET')writes.push(route.request().url());await route.abort()})
 await page.route('**/__primer-design-parameters-fixture',route=>route.fulfill({contentType:'text/html',body:html}))
 await page.goto('/__primer-design-parameters-fixture')
 const advice=page.getByTestId('primer-design-parameter-advice')
 await expect(advice).toBeVisible()
 // Every executed setting and Primer3 constraint meaning comes from the contract.
 for(const [testId,text] of [['primer-advice-primer3-regions-mode','search strategy'],['primer-advice-primer3-regions-placement','binding windows relative to the saved region'],['primer-advice-primer3-regions-flankBases','Maximum flank length in source bases'],['primer-advice-primer3-regions-requireAllTargets','exact agreement at all supplied target binding sites'],['primer-advice-primer3-regions-excludedRegions','1-based inclusive reference positions'],['primer-advice-primer3-regions-PRIMER_MIN_SIZE','Minimum generated primer length'],['primer-advice-primer3-regions-PRIMER_MIN_TM','SantaLuci thermodynamics with salt corrections'],['primer-advice-primer3-regions-PRIMER_INTERNAL_MIN_SIZE','pickProbe is true'],['primer-advice-primer3-regions-PRIMER_NUM_RETURN','Maximum number of candidate pairs']] as const){
  await expect(page.getByTestId(testId)).toContainText(text)
 }
 await expect(advice).toContainText('refused before the engine runs')
 await expect(advice).toContainText('not an off-target search')
 await expect(advice).toContainText('does not establish experimental performance')
 await page.screenshot({path:resolve(artifactDir,'contract-parameter-advice.png'),fullPage:true})
 // The baseline has no probe; the proposal raises the minimum primer size and adds a probe.
 await expect(page.getByTestId('primer-fixture-settings.constraints.PRIMER_MIN_SIZE')).toHaveValue('18')
 await expect(page.locator('[data-testid^="primer-fixture-settings.constraints.PRIMER_INTERNAL_"]')).toHaveCount(0)
 await page.getByRole('button',{name:'Show proposed parameters'}).click()
 await expect(page.getByTestId('primer-fixture-settings.constraints.PRIMER_MIN_SIZE')).toHaveValue('20')
 await expect(page.locator('[data-testid^="primer-fixture-settings.constraints.PRIMER_INTERNAL_"]')).toHaveCount(5)
 await expect(page.locator('[data-proposed-field]')).toHaveCount(7)
 await page.screenshot({path:resolve(artifactDir,'proposed-parameters-projection.png'),fullPage:true})
 // Reject restores the exact baseline, including the absent probe limits.
 await page.getByRole('button',{name:'Reject changes'}).click()
 await expect(page.getByTestId('primer-fixture-settings.constraints.PRIMER_MIN_SIZE')).toHaveValue('18')
 await expect(page.locator('[data-testid^="primer-fixture-settings.constraints.PRIMER_INTERNAL_"]')).toHaveCount(0)
 await expect(page.locator('[data-proposed-field]')).toHaveCount(0)
 await page.screenshot({path:resolve(artifactDir,'rejected-baseline-restored.png'),fullPage:true})
 // Accept records the reviewed projection without any scientific write.
 await page.getByRole('button',{name:'Show proposed parameters'}).click()
 await page.getByTestId('primer-fixture-settings.constraints.PRIMER_MIN_SIZE').fill('22')
 await page.getByRole('button',{name:'Accept proposed preparation'}).click()
 const accepted=JSON.parse(await page.getByTestId('accepted-form').innerText())
 expect(accepted.constraints.PRIMER_MIN_SIZE).toBe(22)
 expect(accepted.pickProbe).toBe(true)
 expect(writes).toEqual([])
 // The fixture renders from the real contract with zero console errors.
 expect(consoleErrors).toEqual([])
})