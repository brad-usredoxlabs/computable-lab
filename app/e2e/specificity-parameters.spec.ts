import {test,expect} from '@playwright/test'
import {readFileSync,mkdirSync} from 'node:fs'
import {createRequire} from 'node:module'
import {resolve} from 'node:path'
const require=createRequire(resolve('../server/package.json'))
// The advice text under test comes from the authored versioned contract, not
// from component prose; the fixture renders exactly this data.
const contract=require('yaml').parse(readFileSync(resolve('../config/sequence-analysis/specificity-engine-semantics.yaml'),'utf8'))
const html=`<html><head><meta name="viewport" content="width=device-width,initial-scale=1"/><script type="module">import RefreshRuntime from '/@react-refresh';RefreshRuntime.injectIntoGlobalHook(window);window.$RefreshReg$=()=>{};window.$RefreshSig$=()=>type=>type;window.__vite_plugin_react_preamble_installed__=true;</script><script type="module" src="/@vite/client"></script></head><body><div id="root"></div><script type="module" src="/e2e/fixtures/specificity-parameters-preview.tsx"></script></body></html>`
const artifactDir=process.env.CL_BROWSER_ARTIFACT_DIR||resolve('../artifacts/specificity-native-ai-v1')
test('explains each BLAST/virtual-PCR parameter from the contract and restores the exact baseline on reject without any write',async({page})=>{
 mkdirSync(artifactDir,{recursive:true})
 await page.setViewportSize({width:1440,height:1200})
 await page.addInitScript(contract=>{(window as any).specificityContract=contract},contract)
 const writes:string[]=[]
 await page.route('**/api/**',async route=>{if(route.request().method()!=='GET')writes.push(route.request().url());await route.abort()})
 await page.route('**/__specificity-parameters-fixture',route=>route.fulfill({contentType:'text/html',body:html}))
 await page.goto('/__specificity-parameters-fixture')
 const advice=page.getByTestId('specificity-parameter-advice')
 await expect(advice).toBeVisible()
 // Every executed BLAST and virtual-PCR parameter meaning comes from the contract.
 for(const [testId,text] of [['specificity-advice-blastn-task','word-size, scoring and filtering preset'],['specificity-advice-blastn-evalue','expected to occur by chance'],['specificity-advice-blastn-maxHits','stay unresolved'],['specificity-advice-blastn-dust','DUST low-complexity masking'],['specificity-advice-pcr-minLength','Shortest predicted product length'],['specificity-advice-pcr-maxLength','Longest predicted product length'],['specificity-advice-pcr-maxMismatches','primer-template mismatches'],['specificity-advice-pcr-exactThreePrime','3-prime bases at each primer end'],['specificity-advice-pcr-maxProducts','refuses the run']] as const){
  await expect(page.getByTestId(testId)).toContainText(text)
 }
 await expect(advice).toContainText('does not establish absence of all binding')
 await expect(advice).toContainText('do not model labels or establish experimental performance')
 await page.screenshot({path:resolve(artifactDir,'contract-parameter-advice.png'),fullPage:true})
 // The baseline has BLASTn only; the proposal edits evalue and adds virtual PCR.
 await expect(page.getByTestId('specificity-fixture-specificity.checks.blastn.parameters.evalue')).toHaveValue('10')
 await expect(page.locator('[data-testid^="specificity-fixture-specificity.checks.pcr"]')).toHaveCount(0)
 await page.getByRole('button',{name:'Show proposed parameters'}).click()
 await expect(page.getByTestId('specificity-fixture-specificity.checks.blastn.parameters.evalue')).toHaveValue('1')
 await expect(page.locator('[data-testid^="specificity-fixture-specificity.checks.pcr"]')).toHaveCount(5)
 await expect(page.locator('[data-proposed-field]')).toHaveCount(6)
 await page.screenshot({path:resolve(artifactDir,'proposed-parameters-projection.png'),fullPage:true})
 // Reject restores the exact baseline, including the absent virtual-PCR check.
 await page.getByRole('button',{name:'Reject changes'}).click()
 await expect(page.getByTestId('specificity-fixture-specificity.checks.blastn.parameters.evalue')).toHaveValue('10')
 await expect(page.locator('[data-testid^="specificity-fixture-specificity.checks.pcr"]')).toHaveCount(0)
 await expect(page.locator('[data-proposed-field]')).toHaveCount(0)
 await page.screenshot({path:resolve(artifactDir,'rejected-baseline-restored.png'),fullPage:true})
 // Accept records the reviewed projection without any scientific write.
 await page.getByRole('button',{name:'Show proposed parameters'}).click()
 await page.getByTestId('specificity-fixture-specificity.checks.blastn.parameters.evalue').fill('3')
 await page.getByRole('button',{name:'Accept proposed preparation'}).click()
 const accepted=JSON.parse(await page.getByTestId('accepted-form').innerText())
 expect(accepted.checks.blastn.parameters.evalue).toBe(3)
 expect(accepted.checks.pcr.parameters.exactThreePrime).toBe(3)
 expect(writes).toEqual([])
})
