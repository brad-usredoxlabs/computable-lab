import {expect,test} from '@playwright/test'
import {mkdirSync,writeFileSync} from 'node:fs'
import {join} from 'node:path'
import {gcReportMarkdown,gcSampleSummary} from '../../server/src/analysis/GcAnalysisReport'

/** Disposable preview spec for the GC sample-acquisition summary. Serves the
 * self-contained synthetic fixture (EGG1/EGG2/EGG3 + reference standard) at
 * the review URL; no backend, no integration jobs, no acquisition writes. */
const html=`<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><script type="module">import RefreshRuntime from '/@react-refresh';RefreshRuntime.injectIntoGlobalHook(window);window.$RefreshReg$=()=>{};window.$RefreshSig$=()=>type=>type;window.__vite_plugin_react_preamble_installed__=true;</script><script type="module" src="/e2e/fixtures/gc-sample-summary.tsx"></script></head><body><div id="root"></div></body></html>`
const artifactsDir=process.env.GC_SUMMARY_ARTIFACT_DIR??join(process.cwd(),'test-results','gc-sample-summary')
mkdirSync(artifactsDir,{recursive:true})

test('shows n/N, mean and CV per reference peak, keeps the standard out, exports matching Markdown, and writes nothing',async({page},info)=>{
 test.setTimeout(120000)
 const errors:string[]=[]
 page.on('pageerror',error=>errors.push(error.message))
 await page.route('**/runs/RUN-GC-SUMMARY-QA/analysis',route=>route.fulfill({contentType:'text/html',body:html}))
 await page.setViewportSize({width:1440,height:900})
 await page.goto('/runs/RUN-GC-SUMMARY-QA/analysis')
 await expect(page.getByRole('heading',{name:'GC sample summary preview — RUN-GC-SUMMARY-QA'})).toBeVisible({timeout:60000})
 const table=page.getByRole('table',{name:'Exact analysis values to save'})
 await expect(table.getByRole('columnheader',{name:'Contributing'})).toBeVisible()
 await expect(table.getByRole('columnheader',{name:/Mean \(pA·min\)/})).toBeVisible()
 await expect(table.getByRole('columnheader',{name:'CV (%)'})).toBeVisible()
 // The reference standard column is never shown and never contributes.
 await expect(table.getByRole('columnheader',{name:'Reference standard'})).toHaveCount(0)
 // EGG marker 1: 20/10/15 → 3/3, mean 15, CV 33.33% (standard 999 excluded)
 const row1=table.getByRole('row',{name:/EGG marker 1/}).first()
 await expect(row1.locator('td').nth(3)).toHaveText('3/3')
 await expect(row1.locator('td').nth(4)).toHaveText('15')
 await expect(row1.locator('td').nth(5)).toHaveText('33.33')
 // EGG marker 2: EGG2 unresolved → 2/3, mean 220, CV 115.71%; unknown stays unknown
 const row2=table.getByRole('row',{name:/EGG marker 2/}).first()
 await expect(row2.locator('td').nth(3)).toHaveText('2/3')
 await expect(row2.locator('td').nth(4)).toHaveText('220')
 await expect(row2.locator('td').nth(5)).toHaveText('115.71')
 // EGG marker 3: only one contributing acquisition → mean 60, CV explicitly unavailable (never 0, never blank-faked)
 const row3=table.getByRole('row',{name:/EGG marker 3/}).first()
 await expect(row3.locator('td').nth(3)).toHaveText('1/3')
 await expect(row3.locator('td').nth(4)).toHaveText('60')
 await expect(row3.locator('td').nth(5)).toContainText('Unavailable')
 // Export parity: the node-side Markdown export renders the same numbers from the same oracle payload.
 const oracle=await page.evaluate(()=>JSON.parse(document.getElementById('summary-oracle')!.textContent!))
 const markdown=gcReportMarkdown(oracle.report,oracle.pin)
 expect(markdown).toContain('| 3 | 3 | 15 | 33.33 |')
 expect(markdown).toContain('| 2 | 3 | 220 | 115.71 |')
 expect(markdown).toContain('unavailable')
 expect(markdown).toContain('never zero')
 expect(markdown).toContain('Sample acquisitions')
 expect(markdown).toContain('RUN-GC-SUMMARY-QA')
 expect(gcSampleSummary(oracle.report)).toEqual(oracle.summary)
 writeFileSync(join(artifactsDir,'sample-summary-export.md'),markdown)
 // The preview performed no writes at all: zero integration jobs, zero acquisition writes.
 expect(await page.evaluate(()=>(window as any).__summaryWrites)).toEqual([])
 // Narrow-width behaviour: the values scroll inside their region without moving the chrome.
 await page.setViewportSize({width:390,height:720})
 const scroll=page.locator('.gc-visual__scroll').first()
 await expect(scroll).toBeVisible()
 expect(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth)).toBe(true)
 await page.screenshot({path:join(artifactsDir,'gc-sample-summary-narrow.png'),fullPage:true})
 await page.setViewportSize({width:1440,height:900})
 await page.screenshot({path:join(artifactsDir,'gc-sample-summary-desktop.png'),fullPage:true})
 expect(errors).toEqual([])
})
