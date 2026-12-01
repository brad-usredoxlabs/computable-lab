import { expect, test } from '@playwright/test'

const html = `<html><head><meta name="viewport" content="width=device-width,initial-scale=1"/><style>body{margin:0}</style><script type="module">import RefreshRuntime from '/@react-refresh';RefreshRuntime.injectIntoGlobalHook(window);window.$RefreshReg$=()=>{};window.$RefreshSig$=()=>type=>type;window.__vite_plugin_react_preamble_installed__=true;</script><script type="module" src="/@vite/client"></script></head><body><div id="root"></div><script type="module" src="/e2e/fixtures/gc-workspace-scroll.tsx"></script></body></html>`

for (const width of [1440, 390]) {
  for (const standard of [false, true]) {
    test(`GC ${standard ? 'standard' : 'analysis'} evidence scrolls inside its workspace at ${width}px`, async ({ page }, info) => {
      const errors: string[] = []
      page.on('pageerror', error => errors.push(error.message))
      await page.setViewportSize({ width, height: 720 })
      await page.route('**/__gc-workspace-scroll*', route => route.fulfill({ contentType: 'text/html', body: html }))
      await page.goto('/__gc-workspace-scroll' + (standard ? '?standard' : ''))
      const surface = page.getByTestId('gc-scroll-surface')
      await expect(surface).toBeVisible()
      const box = await surface.boundingBox()
      const chromatograms = page.getByRole('heading', { name: 'Chromatograms', exact: true })
      const graphBox = await chromatograms.boundingBox()
      await page.mouse.move(box!.x + box!.width / 2, box!.y + 200)
      await page.mouse.wheel(0, graphBox!.y - box!.y - 50)
      await expect.poll(() => surface.evaluate(element => element.scrollTop)).toBeGreaterThan(0)
      await expect(chromatograms).toBeInViewport()
      await expect(page.getByTestId('gc-overlay-excluded-0')).toBeVisible()
      const apex = page.locator('circle[aria-label^="Sample 10, peak 1,"]')
      expect(Number(await apex.getAttribute('cy'))).toBeLessThan(100)
      await page.screenshot({path: info.outputPath('gc-excluded-solvent.png')})
      await page.getByLabel('Chromatogram options').click()
      await page.getByRole('button', {name: 'Include excluded regions in scale'}).click()
      expect(Number(await apex.getAttribute('cy'))).toBeGreaterThan(350)
      await page.getByLabel('Chromatogram options').click()
      await page.getByRole('button', {name: 'Fit peaks outside excluded regions'}).click()

      // Keyboard scrolling must reach the last table row without moving chrome.
      await surface.focus()
      await page.keyboard.press('Control+End')
      await expect(page.getByTestId('last-evidence')).toBeInViewport()
      await expect(page.getByRole('button', { name: 'Save analysis', exact: true })).not.toBeInViewport()
      await expect(page.locator('.topbar')).toBeInViewport()
      await page.keyboard.press('Control+Home')
      await expect(page.getByRole('button', { name: 'Save analysis', exact: true })).toBeInViewport()
      expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true)
      expect(errors).toEqual([])
    })
  }
}
