// Real workbench, client and journey configuration. Exclude unrelated shell,
// history, chat and authoring panes. Only synthetic requests reach the router.
import { chromium, expect } from '@playwright/test'
import { createServer } from 'vite'
import { mkdir, mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { syntheticPdf } from '../server/src/benchmark/syntheticManual.ts'

const out = process.env.READER_EVIDENCE || '/run/fleet/browser'
await mkdir(out,{recursive:true})
const cacheDir = await mkdtemp(join(tmpdir(),'reader-vite-'))
const entry = `
import React from 'react'
import {createRoot} from 'react-dom/client'
import {BrowserRouter, Routes, Route} from 'react-router-dom'
import {ProtocolWorkbenchPage} from '/src/ingestion/ProtocolWorkbenchPage'
import {journey} from '/src/ingestion/protocolJourney'
createRoot(document.getElementById('root')).render(<BrowserRouter><Routes><Route path={journey.workbench.route} element={<ProtocolWorkbenchPage/>}/></Routes></BrowserRouter>)`
const stubs = `
export const AppShell=({leftPane})=>leftPane, useOptionalOpenTabs=()=>null, useAgentTask=()=>null,
HistoryAndSources=()=>null, WorkspaceTabStrip=()=>null, SurfaceChatBridge=()=>null, HarnessChatPane=()=>null,
TaskSurfaceContext=()=>null, ProtocolDraftingPanel=()=>null`
const server = await createServer({configFile:false, envFile:false, optimizeDeps:{entries:[],include:['react','react-dom/client','react-router-dom','yaml']}, cacheDir, appType:'custom',
  esbuild:{jsx:'automatic'}, server:{host:'127.0.0.1',port:0,hmr:false,fs:{allow:[resolve('..'),resolve('../node_modules')]}},
  plugins:[{name:'synthetic-reader',enforce:'pre',
    configureServer(s){s.middlewares.use((req,res,next)=>{
      if(!req.url.startsWith('/runs/')) return next()
      res.setHeader('Content-Type','text/html')
      res.end('<!doctype html><meta charset="utf-8"><style>body{font:16px system-ui;color:#18334b;--accent:#126651;--surface:#f4f7f8;--border:#cad5db}button:hover{background:#e4f1ec}</style><div id="root"></div><script type="module" src="/reader.jsx"></script>')
    })},
    resolveId(id){
      if(id==='/reader.jsx')return resolve('reader.jsx')
      if(/\/(shell|HistoryAndSources|WorkspaceTabStrip|SurfaceChatBridge|OpenTabsContext|HarnessChatPane|AgentTaskProvider|TaskSurfaceContext|ProtocolDraftingPanel)$/.test(id))return '\0reader-stubs'
    },
    load(id){if(id===resolve('reader.jsx'))return entry;if(id==='\0reader-stubs')return stubs},
  }]})
let browser, context
try {
  await server.listen()
  const origin='http://127.0.0.1:'+server.httpServer.address().port
  browser=await chromium.launch({channel:'chromium'})
  context=await browser.newContext({viewport:{width:1366,height:768},serviceWorkers:'block'})
  await context.tracing.start({screenshots:true,snapshots:true})
  const page=await context.newPage()
  page.on('pageerror',e=>console.error(e.message))
  const pdf=syntheticPdf()
  const ready={status:'ready',sourceId:'VPDF-FERRY',selection:{method:'upload',fileName:'manual.pdf'}}
  let workbench=null, denied=false, partial=true, writes=0, release
  const barrier=new Promise(resolve=>{release=resolve})
  await context.route('**/*',async route=>{
    const req=route.request(), url=new URL(req.url()), path=url.pathname
    if(url.origin!==origin)return route.abort()
    if(!path.startsWith('/api/'))return route.continue()
    if(req.method()!=='GET') {
      writes++
      if(!path.endsWith('/protocol-source') || req.method()!=='POST')return route.abort()
      if(writes===1) await barrier
      workbench=ready
    }
    if(path.endsWith('/protocol-source'))return route.fulfill({json:{workbench}})
    if(path.endsWith('/RUN-FERRY'))return route.fulfill({json:{record:{payload:{title:'Harbour crossing'}}}})
    if(denied)return route.fulfill({status:403,json:{error:'Forbidden'}})
    if(path.endsWith('/pdf'))return route.fulfill({contentType:'application/pdf',body:pdf})
    if(path.endsWith('/VPDF-FERRY'))return route.fulfill({json:{record:{payload:{
      title:'Coastal ferry timetable',file:{media_type:'application/pdf'},extractionDiagnostics:partial?[{message:'Check printed times.'}]:[],
      extractedText:[{pageNumber:1,text:'Ferry 09:15 to North Pier (express, no vehicles)'},{pageNumber:2,text:'North Pier | Ferry 08:45 | yes'}]
    }}}})
    return route.abort()
  })
  const shot=name=>page.screenshot({path:join(out,name+'.png')})
  await page.goto(origin+'/runs/RUN-FERRY/protocol')
  await expect(page.getByRole('heading',{name:'Add a source'})).toBeVisible()
  await shot('choose')
  const file=page.getByLabel('Protocol source file')
  const upload={name:'manual.pdf',mimeType:'application/pdf',buffer:pdf}
  await file.setInputFiles(upload)
  await expect(page.getByTitle('Local PDF preview')).toBeVisible()
  await expect(page.getByLabel('Original page 1')).toBeVisible({timeout:15000})
  await shot('preview')
  await file.setInputFiles(upload)
  await expect.poll(()=>writes).toBe(1)
  await page.getByText('Stop waiting').click()
  await page.getByTestId('vendor-pdf-search-input').fill('Edited trip')
  release()
  await expect.poll(()=>workbench?.status).toBe('ready')
  await expect(page.getByTestId('vendor-pdf-search-input')).toHaveValue('Edited trip')
  await page.reload()
  const find=page.getByLabel('Find in source text')
  await find.fill('08:45')
  await expect(page.getByText(/Partial text available/)).toBeVisible()
  await find.press('Tab')
  await page.keyboard.press('Enter')
  await expect(page.getByTitle('Saved source document')).toHaveAttribute('href',/#page=2$/)
  await expect(page.getByLabel('Selected evidence')).toContainText('North Pier | Ferry 08:45 | yes')
  await page.getByLabel('Selected evidence').scrollIntoViewIfNeeded()
  await expect(page.getByLabel('Original page 2')).toBeVisible()
  await shot('evidence')
  partial=false
  await page.reload()
  await find.fill('zzz')
  await expect(page.getByText('No matches in the available text.',{exact:true})).toBeVisible()
  expect(writes).toBe(1)
  for(const status of ['failed','acquiring']){
    workbench={status,selection:{method:'url',url:'https://example.test/guide.pdf'}}
    await page.reload()
    await page.getByRole('button',{name:status==='failed'?'Retry acquisition':'Resume acquisition'}).click()
    await expect(find).toBeVisible()
  }
  denied=true
  await page.evaluate(()=>window.dispatchEvent(new Event('focus')))
  await expect(page.getByRole('alert')).toBeVisible()
  await expect(find).toHaveCount(0)
  await expect(page.getByTitle('Saved source document')).toHaveCount(0)
  expect(writes).toBe(3)
  await shot('denied')
  console.log('Reader journey passed')
} finally {
  try {await context?.tracing.stop({path:join(out,'reader.zip')})}
  finally {await browser?.close();await server.close();await rm(cacheDir,{recursive:true,force:true})}
}
