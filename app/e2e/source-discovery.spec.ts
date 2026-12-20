import { test, expect } from '@playwright/test'

test('Add a source checks saved documents before opt-in web results and preserves user choice',async ({page})=>{
  const searches:URL[]=[]
  await page.route('**/api/records?*',route=>{
    const url = new URL(route.request().url())
    if(url.searchParams.get('kind')!=='vendor-pdf')return route.continue()
    return route.fulfill({json:{records:[{recordId:'VPDF-DEMO',payload:{title:'Acme reference guide'}}]}})
  })
  await page.route('**/vendors/graph-lemur/pdfs?*',route=>{
    searches.push(new URL(route.request().url()))
    return route.fulfill({json:{discovery:{searchQuery:'Acme user manual',purpose:'equipment',planned:true,ranked:true},
      items:[{url:'https://example.org/manual.pdf',title:'Acme manual',documentType:'manual'}]}})
  })
  await page.goto('/ingestion/vendor-pdf?journeyBoard=add-source&purpose=equipment')
  const board=page.locator('[data-journey-board="add-source"]')
  await expect(board).toBeVisible()
  await expect(page.getByTestId('recent-vendor-pdf-VPDF-DEMO')).toBeVisible()
  await board.getByLabel('Find a source').fill('Acme')
  await board.getByRole('button',{name:'Search',exact:true}).click()
  await expect(board.getByText('Already in your lab')).toBeVisible()
  expect(searches).toHaveLength(0)
  await board.getByText('Search the web instead').click()
  await expect(board.getByText('Acme manual',{exact:true})).toBeVisible()
  expect(searches).toHaveLength(1)
  expect(searches[0].searchParams.get('purpose')).toBe('equipment')
  await board.getByText(/AI-assisted search/).click()
  await expect(board.getByText(/Sent to Exa/)).toContainText('Acme user manual')
  await expect(board.getByRole('link',{name:'Preview original'})).toHaveAttribute('href','https://example.org/manual.pdf')
  await expect(board.getByTestId('vendor-pdf-ingest-success')).toHaveCount(0)
})
