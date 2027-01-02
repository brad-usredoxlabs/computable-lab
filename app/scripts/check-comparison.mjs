import { chromium } from 'playwright'
import assert from 'node:assert/strict'
import { writeFileSync, readFileSync, unlinkSync } from 'node:fs'
import { randomUUID } from 'node:crypto'

// Render actual CLL output with the running app's Vite transforms, without signing in.
const text = readFileSync(process.argv[2], 'utf8')
const name = 'comparison-' + randomUUID() + '.html'
const path = new URL('../' + name, import.meta.url)
const browser = await chromium.launch({ executablePath: process.env.CHROMIUM || '/usr/bin/chromium' })
try {
  writeFileSync(
    path,
    `<main></main><script type="module">
    import React from 'react'
    import { createRoot } from 'react-dom/client'
    import { MemoryRouter } from 'react-router-dom'
    import { RangePlots } from '/src/agent/RangePlots.tsx'
    const e = React.createElement
    createRoot(document.querySelector('main')).render(e(MemoryRouter, null, e(RangePlots, {text:window.sample})))
  </script>`,
    { flag: 'wx' },
  )
  const page = await browser.newPage({ viewport: { width: 375, height: 740 } })
  await page.addInitScript((data) => {
    window.sample = data
  }, text)
  await page.goto(new URL('/' + name, process.argv[3] || 'http://localhost:5223').href)
  await page.waitForSelector('figure', { timeout: 10000 })
  assert.equal(await page.locator('figure').count(), 2)
  assert.match(await page.innerText('main'), /above.*distance 2 mg\/L/)
  assert.match(await page.innerText('main'), /instrument mismatch/)
  assert.deepEqual(
    (await page.locator('pre').allTextContents()).sort(),
    JSON.parse(text)
      .rows.map((r) => r.rangePlot.chart)
      .sort(),
  )
  assert.equal(await page.locator('a[href="/record/EVD-ASN-A"]').count(), 1)
} finally {
  unlinkSync(path)
  await browser.close()
}
