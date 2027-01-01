/** Run with tsx from the repository root. Browser requests stay inside Playwright. */
import { createRequire } from 'node:module'
import { resolve } from 'node:path'
import assert from 'node:assert/strict'
import { createRecordHandlers } from '../server/src/api/handlers/RecordHandlers.ts'
import { LocalIdentityService } from '../server/src/security/LocalIdentityService.ts'
import { MemoryRecordStore } from '../server/src/test-support/MemoryRecordStore.ts'
import { proposalsFor } from '../server/src/knowledge/InquiryProposal.ts'
import { twoSites } from '../app/src/knowledge/inquiry/example.ts'

const app = createRequire(resolve('app/package.json'))
const { chromium } = app('@playwright/test')
const { build } = app('esbuild')
const { outputFiles } = await build({
  stdin: { contents: `
    import {createRoot} from 'react-dom/client'
    import './src/shared/styles/tokens.css'
    import {useState} from 'react'
    import {apiClient} from './src/shared/api/client'
    import {DesignProvenance,ExperimentPurpose} from './src/knowledge/inquiry/ExperimentalIntent'
    import {ProjectInquiry} from './src/knowledge/inquiry/ProjectInquiry'
    import {InquiryConversationProvider, useInquiryConversation} from './src/knowledge/inquiry/InquiryConversationContext'
    import {ReasoningCard} from './src/knowledge/inquiry/ReasoningCard'
    import {InquiryConversation} from './src/knowledge/inquiry/InquiryConversation'
    import './src/agent/HarnessChatPane.css'
    function Discussion() {
      const context = useInquiryConversation()
      return context.attached && context.selection && <aside className="harness-chat-pane">
        <InquiryConversation selection={context.selection} detach={()=>context.attach(false)} />
      </aside>
    }
    function Review() {
      const [design,setDesign] = useState()
      const [experiment,setExperiment] = useState()
      return <InquiryConversationProvider>
        <ProjectInquiry studyId="STU-sites" openChat={()=>{}} openExperiment={id=>apiClient.getRecord(id).then(setExperiment)} />
        <Discussion />
        {experiment && <ExperimentPurpose payload={experiment.payload}
          experiment={{id:experiment.recordId,sha:experiment.meta.contentSha}} open={id=>apiClient.getRecord(id).then(setDesign)} />}
        {design && <DesignProvenance basis={design.payload.designBasis} />}
      </InquiryConversationProvider>
    }
    createRoot(document.querySelector('main')).render(window.chatSuggestion
      ? <ReasoningCard proposal={window.chatSuggestion}/> : location.search === '?review'
      ? <Review />
      : <ProjectInquiry studyId="STU-sites" />)
  `, resolveDir: resolve('app'), loader: 'tsx' },
  loader:{'.yaml':'text'}, jsx: 'automatic', minify: true, bundle: true, write: false, outfile: 'check.js', define: { 'import.meta.env': '{}' },
})
const store = new MemoryRecordStore([
  { recordId:'STU-sites', schemaId:'https://computable-lab.com/schema/computable-lab/study.schema.yaml',
    payload:{kind:'study',recordId:'STU-sites',title:'Two sites',shortSlug:'two-sites',inquiry:twoSites},meta:{contentSha:'v1'} },
  { recordId:'EXP-export', schemaId:'experiment', payload:{kind:'experiment',studyId:'STU-sites',title:'Export comparison'},meta:{contentSha:'v1'} },
  { recordId:'PRT-site',schemaId:'protocol',payload:{kind:'protocol',title:'Site comparison',state:'effective',purpose:'Compare origins'},meta:{contentSha:'v1'} },
  { recordId:'CLM-time',schemaId:'claim',payload:{kind:'claim',statement:'Time may explain differences.'},meta:{contentSha:'v1'} },
  { recordId:'USR-reviewer', schemaId:'user', payload:{kind:'user',status:'active'} },
])
const handlers = createRecordHandlers(store,undefined,undefined,undefined,undefined,undefined,
  { identityService:new LocalIdentityService(store), inquiryModel: () => ({ model:'test', client:{
    complete: async request => ({ id:'test', choices:[{index:0, finish_reason:'stop',
      message:{role:'assistant',content:request.messages[0].content.includes('scientific librarian')
        ? JSON.stringify({title:'Review reports',overview:'Compare verified records.',choices:[
          {id:'PRT-site',reason:'Compares origins.'},{id:'CLM-time',reason:'Consider reporting dates.'}]})
        : request.messages[0].content.includes('Assess only the selected observation')
        ? JSON.stringify({type:'interpretation',text:'The difference remains uncertain.',basis:[JSON.parse(request.messages[1].content).observationId],
          assessment:{hypothesisId:JSON.parse(request.messages[1].content).hypothesisId,bearing:'inconclusive'}})
        : request.messages[0].content.includes('Draft ONE')
        ? JSON.stringify({type:'hypothesis',text:'A conditional site effect',revises:'narrow',rationale:'Incomplete reporting',basis:['b-result','c-result']})
        : '{"citations":["narrow"]}'}}] }),
  } }) })
const browser = await chromium.launch()
try {
  const page = await browser.newPage({viewport:{width:960,height:820}})
  page.setDefaultTimeout(30000)
  const errors:string[]=[]
  page.on('pageerror', error=>{ errors.push(error.message); console.error(error.message) })
  await page.route('**/*', async route=>{
    const request=route.request(), url=new URL(request.url())
    if(process.env.DEBUG_INQUIRY) console.log(request.method(),url.pathname)
    if(url.origin!=='http://inquiry.test') return route.abort()
    if(url.pathname==='/') return route.fulfill({contentType:'text/html',body:
      '<!doctype html><meta charset="utf-8"><body class="cl-app" style="background:var(--cl-bg);font:15px system-ui"><main style="margin:24px"></main><link rel="stylesheet" href="/check.css"><script src="/check.js"></script>'})
    const asset=outputFiles.find(f=>f.path.endsWith(url.pathname))
    if(asset) return route.fulfill({contentType:url.pathname.endsWith('css')?'text/css':'text/javascript',body:asset.text})
    const inquiry=url.pathname==='/api/records/STU-sites/inquiry'
    if(url.pathname==='/api/schemas') return route.fulfill({json:{schemas:[{
      id:'https://computable-lab.com/schema/computable-lab/experiment.schema.yaml',path:'schema/studies/experiment.schema.yaml',title:'Experiment'
    }]}})
    if(!url.pathname.startsWith('/api/records')) return route.abort()
    let status=200
    const reply={ header(){return this}, status(n:number){ status=n;return this } }
    const req={params:{id:url.pathname.split('/')[3]},headers:{'x-user-id':'USR-reviewer'},query:Object.fromEntries(url.searchParams),body:request.postDataJSON()}
    const json=url.pathname==='/api/records' ? (request.method()==='GET' ? await handlers.listRecords(req,reply) : await handlers.createRecord(req,reply)) : inquiry?await handlers.readInquiry(req,reply):request.method()==='GET'?await handlers.getRecord(req,reply):await handlers.updateRecord(req,reply)
    if(request.method()==='POST' && json.record?.payload?.kind==='experiment')
      store.records.get(json.record.recordId).meta.contentSha='exp-v1'
    return route.fulfill({status,json})
  })
  await page.goto('http://inquiry.test/')
  await page.getByText(/^Withdraw the original/).click()
  await page.getByLabel('Reasoning detail').getByText(/^A site effect/).click()
  await page.getByText('The reporting effect rules out site as the sole explanation.').waitFor()
  if(process.env.INQUIRY_SCREENSHOT) await page.screenshot({path:process.env.INQUIRY_SCREENSHOT,fullPage:true})
  await page.getByText('Browse linked records').click()
  await page.getByText('Export comparison').waitFor()
  await page.getByText('Ask AI about this history').click()
  await page.getByText('Find passages').click()
  await page.getByRole('status').getByText(/^The reporting effect/).waitFor()
  await page.getByLabel('As understood').selectOption('a-result')
  assert.equal(await page.getByText('Browse linked records').count(),0)
  await page.getByText('Ask AI about this history').click()
  await page.getByText('Find passages').click()
  await page.getByText('No supported answer found in this history.').waitFor()
  await page.getByText('The site alone explains the difference.').waitFor()
  assert.equal(await page.getByText(/^Withdraw the original/).count(),0)
  await page.setViewportSize({width:375,height:740})
  await page.getByText('Return to current understanding').click()
  await page.getByText('Add entry').click()
  await page.getByLabel('Entry type').selectOption('decision')
  await page.locator('textarea').fill('Retain both interpretations pending review.')
  await page.getByText('Add a source or occurrence date').click()
  await page.getByText('Browse linked records').click()
  await page.getByText('Use EXP-export').click()
  await page.getByText('Check source').click()
  await page.getByText(/Linking EXP-export/).waitFor()
  assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth),true)
  await page.getByText('Save entry').click()
  await page.getByText('Retain both interpretations pending review.').waitFor()
  await page.reload()
  await page.getByText('Retain both interpretations pending review.').click()
  await page.getByText(/Recorded by USR-reviewer/).waitFor()
  await page.getByText('Check source · EXP-export').click()
  await page.getByText(/Export comparison · revision verified/).waitFor()
  assert.deepEqual(store.records.get('STU-sites')!.payload.inquiry.at(-1).source, {recordId:'EXP-export',sha:'v1'})
  await page.goto('http://inquiry.test/?review')
  await page.getByText('Discuss in project chat').click()
  await page.getByLabel('Draft target').selectOption('narrow')
  await page.getByLabel('Message').fill('Limit the claim to verifiable records.')
  const before = structuredClone(store.records.get('STU-sites'))
  await page.getByText('Draft reasoning entry').click()
  await page.getByText('Reject suggestion').click()
  assert.deepEqual(store.records.get('STU-sites'), before)
  await page.getByText('Draft reasoning entry').click()
  await page.getByRole('textbox', {name:'Hypothesis'}).fill('Site may matter among verified records.')
  assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth),true)
  await page.getByText('Accept and save entry').click()
  await page.getByRole('button', {name:'Site may matter among verified records.'}).waitFor()
  await page.reload()
  await page.getByRole('button', {name:'Site may matter among verified records.'}).click()
  await page.getByText(/AI suggestion · test · Edited before acceptance/).waitFor()
  const saved = store.records.get('STU-sites')!.payload.inquiry
  assert.equal(saved.length, before.payload.inquiry.length+1)
  assert.deepEqual(saved.at(-1).basis, ['b-result','c-result'])
  assert.equal(saved.at(-1).revises,'narrow')
  await page.getByRole('button',{name:/^Which older records/}).click()
  await page.getByText('Define next investigation').click()
  await page.locator('textarea[name=statement]').fill('Compare reports with known origins.')
  await page.getByText('Save entry').click()
  await page.getByText('Propose experiment').click()
  await page.getByLabel('Experiment title').fill('Verified reporting histories')
  await page.getByLabel('What decision could this inform?').fill('Decide whether to retain the site explanation.')
  assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth),true)
  await page.getByText('Create draft experiment').click()
  const purpose=page.getByLabel('Scientific purpose')
  await purpose.getByText(/Compare reports with known origins/).waitFor()
  const experiments=[...store.records.values()].filter(r=>r.payload.inquiryIntent)
  assert.equal(experiments.length,1)
  assert.equal(experiments[0].payload.state,'draft')
  assert.equal(experiments[0].payload.inquiryIntent.gapId,'gap')
  assert.equal([...store.records.values()].some(r=>r.payload.kind==='run'),false)
  await page.reload()
  await page.getByRole('button',{name:/^Which older records/}).click()
  await page.getByRole('button',{name:'Verified reporting histories',exact:true}).click()
  await purpose.getByText(/Decide whether to retain/).waitFor()
  const beforeDesign=store.records.size
  await page.getByText('Design a local protocol').click()
  await page.getByText('Suggest design').click()
  await page.getByText('Discard design').click()
  assert.equal(store.records.size,beforeDesign)
  await page.getByText('Suggest design').click()
  await page.getByLabel('Local protocol title').fill('Verified comparison')
  assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth),true)
  await page.getByText('Save local draft').click()
  const basis=page.getByLabel('Design provenance')
  await basis.getByText(/Edited during review/).waitFor()
  await basis.getByText('Original scientific purpose').click()
  await basis.getByText(/Compare reports with known origins/).waitFor()
  await basis.getByText(/Revision verified · Compare origins/).waitFor()
  assert.equal([...store.records.values()].filter(r=>r.payload.kind==='local-protocol').length,1)
  assert.equal([...store.records.values()].some(r=>['run','event-graph'].includes(r.payload.kind)),false)
  store.records.get('PRT-site').meta.contentSha='v2'
  await page.reload()
  await page.getByRole('button',{name:/^Which older records/}).click()
  await page.getByRole('button',{name:'Verified reporting histories',exact:true}).click()
  await page.getByText('Design a local protocol').click()
  await page.getByText('Verified comparison · draft').click()
  await basis.getByText(/Source changed since review · Compare origins/).waitFor()
  assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth),true)
  const local=[...store.records.values()].find(r=>r.payload.kind==='local-protocol')
  local.meta.contentSha='design-v1'
  for(const payload of [
    {kind:'run',recordId:'RUN-report',studyId:'STU-sites',experimentId:experiments[0].recordId,status:'completed',
      localProtocolRef:{kind:'record',id:local.recordId},executedEventGraphId:'EG-reports'},
    {kind:'event-graph',recordId:'EG-reports',runId:'RUN-report',events:[{label:'Report received'}]},
  ]) store.records.set(payload.recordId,{recordId:payload.recordId,schemaId:payload.kind,payload,meta:{contentSha:'v1'}})
  await page.reload()
  await page.getByRole('button',{name:'Compare reports with known origins.',exact:true}).click()
  await page.getByText('Record outcome').click()
  await page.getByLabel('What did you observe?').fill('Only three reports had verified origins.')
  await page.getByText('Save observation').click()
  await page.getByText('Outcome provenance').click()
  await page.getByText('Reviewed revision · Verified comparison').waitFor()
  const observed=store.records.get('STU-sites').payload.inquiry.at(-1)
  assert.equal(observed.outcome.length,4)
  await page.getByText('Suggest interpretation').click()
  await page.getByText('Reject suggestion').click()
  assert.equal(store.records.get('STU-sites').payload.inquiry.at(-1).id,observed.id)
  await page.getByText('Suggest interpretation').click()
  await page.locator('textarea[name=statement]').fill('Too few verified reports to distinguish explanations.')
  await page.getByText('Accept and save entry').click()
  await page.getByText('Revise assessed hypothesis').waitFor()
  const interpreted=store.records.get('STU-sites').payload.inquiry.at(-1)
  assert.equal(interpreted.aiReview.edited,true)
  assert.deepEqual(interpreted.basis,[observed.id])
  assert.equal(interpreted.revises,undefined)
  await page.getByText('Revise assessed hypothesis').click()
  await page.locator('textarea[name=statement]').fill('Reporting history may explain some differences.')
  await page.locator('textarea[name=why]').fill('The limited verified set leaves other explanations open.')
  await page.getByText('Save entry').click()
  await page.getByRole('button',{name:'Reporting history may explain some differences.'}).waitFor()
  await page.reload()
  await page.getByRole('button',{name:'Reporting history may explain some differences.'}).click()
  await page.getByRole('button',{name:'Too few verified reports to distinguish explanations.'}).click()
  await page.getByRole('button',{name:'Only three reports had verified origins.'}).click()
  await page.getByText('Outcome provenance').waitFor()
  assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth),true)
  const study = store.records.get('STU-sites')!
  const prior = study.payload.inquiry.length
  const propose = () => proposalsFor(store).compileChat(study,'USR-reviewer','test',{
    operation:'propose_interpretation',questionId:'sites',hypothesisId:study.payload.inquiry.at(-1).id,
    observationIds:['a'],bearing:'inconclusive',text:'The pooled comparison fits several explanations.',
    limitations:['Only pooled results were reviewed.'],uncertainty:'Do reporting systems differ?',
  }, id=>store.get(id))
  await page.addInitScript(draft=>{window.chatSuggestion=JSON.parse(sessionStorage.getItem('nextProposal') || 'null') ?? draft},await propose())
  await page.reload()
  await page.getByRole('button',{name:'Reject',exact:true}).click()
  await page.getByText('Suggestion rejected.').waitFor()
  await page.reload()
  await page.getByText('Suggestion rejected.').waitFor()
  assert.equal(store.records.get('STU-sites')!.payload.inquiry.length,prior)
  await page.evaluate(draft=>sessionStorage.setItem('nextProposal',JSON.stringify(draft)),await propose())
  await page.reload()
  await page.getByText('Only pooled results were reviewed.').waitFor()
  assert.equal(study.payload.inquiry.length,prior)
  await page.getByRole('button',{name:'Edit',exact:true}).click()
  await page.getByLabel('Statement').fill('The pooled result alone is inconclusive.')
  await page.getByRole('button',{name:'Accept and save'}).click()
  await page.getByText('Saved in Project reasoning.').waitFor()
  const acceptedChat = store.records.get('STU-sites')!.payload.inquiry.at(-1)
  assert.equal(acceptedChat.aiReview.edited,true)
  assert.deepEqual(acceptedChat.basis,['a',study.payload.inquiry[prior-1].id])
  assert.equal(acceptedChat.uncertainty,'Do reporting systems differ?')
  await page.reload()
  await page.getByText('Saved in Project reasoning.').waitFor()
  assert.deepEqual(errors,[])
  console.log('Two-site history, AI citations, earlier abstention, narrow layout, pinned source, rejection, edited acceptance, gap to experiment, design review, drift, outcome review, interpretation, revision and reload passed.')
} finally { await browser.close() }
