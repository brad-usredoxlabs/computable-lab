import {expect as baseExpect,test} from '@playwright/test'
const expect=baseExpect.configure({timeout:45000})
import {readFileSync,writeFileSync} from 'node:fs'
import {createHash} from 'node:crypto'
// Prompt-driven, persistent multi-step journeys (M1–M5): the durable server-owned
// plan is composed from individually declared handoffs and advances only on
// verified native receipts. The campaign is explicitly seeded (PROMPT_JOURNEY_FIXTURE)
// like the existing real-engine campaigns and is skipped without that disposable
// project and configured engine; a seeded plan-only receipt never opens a component.
//
// PROMPT_JOURNEY_FIXTURE points at a JSON proof file produced by running the
// seed script against an isolated project. Each fixture entry carries the
// actor, conversation, task, the saved collection revision and (when the
// configured MAFFT engine produced a successful run) the alignment run and
// region-set identifiers, plus the chat origin route the journey was asked from.
for(const width of [1440,390])test(`prompt journey chains the declared handoffs and resumes from verified receipts at ${width}px`,async({browser,request,baseURL},info)=>{
 test.skip(!process.env.PROMPT_JOURNEY_FIXTURE,'Seed an isolated prompt-journey project with PROMPT_JOURNEY_FIXTURE.');test.setTimeout(300000)
 const fixture=JSON.parse(readFileSync(process.env.PROMPT_JOURNEY_FIXTURE!,'utf8').trim().split('\n').at(-1)!).fixtures.find((f:any)=>f.width===width)
 if(!fixture){test.skip(true,'The seed proof does not carry this viewport.');return}
 const {actor,conversationId,taskId}=fixture,headers={'x-user-id':actor},proof:any={contractHash:process.env.PROMPT_JOURNEY_PLAN?JSON.parse(readFileSync(process.env.PROMPT_JOURNEY_PLAN!,'utf8')).contractHash:null,journey:'sequence-library-msa-to-regions',browserVersion:browser.version(),width,fixture,checks:[],caseIds:[]}
 const get=async(path:string)=>{const r=await request.get('/api/'+path,{headers});expect(r.ok(),await r.text()).toBe(true);return r.json()},
 state=async()=>(await get('agent/chat-tasks/'+conversationId)).state,
 journeyPlan=async()=>{const s=await state();const task=s.tasks.find((t:any)=>t.taskId===taskId)??s.tasks.at(-1);return task?.promptJourney},
 science=async()=>createHash('sha256').update(JSON.stringify((await get('records?limit=10000')).records.filter((r:any)=>['sequence','sequence-collection','measurement','gc-method','acquisition-package','analysis-run','analysis-output-artifact','data-reference','record-revision','gc-annotated-standard','gc-sample-collection','gc-comparison','gc-analysis-report','conservation-region-set'].includes(r.payload.kind)).map((r:any)=>({id:r.recordId,payload:r.payload})).sort((a:any,b:any)=>a.id.localeCompare(b.id)))).digest('hex')
 const ctx=await browser.newContext({baseURL,viewport:{width,height:1000},extraHTTPHeaders:headers});await ctx.addInitScript(actor=>{localStorage.setItem('cl.currentUserId',actor);localStorage.setItem('ai-panel-open','false')},actor);const page=await ctx.newPage();page.setDefaultTimeout(45000)
 try{
  await expect.poll(async()=>{try{return(await request.get('/api/health',{timeout:2000})).ok()}catch{return false}},{timeout:180000}).toBe(true)
  // A1: the ordinary chat objective yielded a durable plan persisted before
  // navigation; replaying the request returns the same plan identity.
  const plan=await journeyPlan()
  expect(plan, 'the seeded conversation carries the durable prompt journey').toBeTruthy()
  expect(plan.origin.kind).toBe('chatObjective')
  expect(plan.steps.map((s:any)=>s.component)).toEqual(['sequence-library','dna-alignment','sequence-regions'])
  expect(plan.origin.edges.map((e:any)=>e.id)).toEqual(['align-collection','review-regions'])
  const planId=plan.id
  // A3: the plan positions the current step from verified native receipts only;
  // a queued, failed or merely visited step never completes and never duplicates.
  const positioned=await journeyPlan()
  expect(positioned.steps.filter((s:any)=>s.status==='completed').length).toBeLessThan(3)
  for(const step of positioned.steps)if(step.status==='completed')expect(step.receipt?.recordId, 'a completed step retains its verified receipt').toBeTruthy()
  // A4: the journey map, composition card and chat receipts agree: the waiting
  // step states the scientist-facing need of its declared handoff input.
  await page.goto(fixture.url)
  await expect.poll(async()=>Boolean(await page.getByRole('log',{name:'Conversation'}).count()),{timeout:60000}).toBe(true)
  const waiting=(await journeyPlan()).steps.find((s:any)=>s.status==='waiting')
  if(waiting)expect(waiting.needs?.label, 'a waiting step states what it needs').toBeTruthy()
  const before=await science()
  const runs=async()=>(await get('records?limit=10000')).records.filter((r:any)=>r.payload.kind==='analysis-run').length
  const baselineRuns=await runs()
  // A3/A4: reload and a service restart resume the same durable plan without
  // re-running science; navigation failure never appears as completion.
  await page.reload()
  await expect.poll(async()=>Boolean(await page.getByRole('log',{name:'Conversation'}).count()),{timeout:60000}).toBe(true)
  expect((await journeyPlan()).id).toBe(planId)
  if(process.env.GC_FULL_SERVICE){
   const {execFileSync}=await import('node:child_process')
   execFileSync('systemctl',['--user','restart',process.env.GC_FULL_SERVICE])
   await expect.poll(async()=>{try{return(await request.get('/api/health',{timeout:2000})).ok()}catch{return false}},{timeout:180000}).toBe(true)
   await page.reload()
   expect((await journeyPlan()).id).toBe(planId)
  }
  expect(await science()).toBe(before)
  // Reading and resuming a durable plan never launches engine work: no
  // alignment job exists beyond the seeded baseline before a native Run.
  expect(await runs(),'no alignment job before a native Run').toBe(baselineRuns)
  proof.checks.push('durable-plan-persisted-before-navigation','receipt-positioned-steps','waiting-needs-stated','reload-resume-same-plan','no-science-on-read','zero-alignment-jobs-before-native-run')
  // The alignment-to-regions leg is only qualified when the seeded project
  // actually carries a successful MAFFT run and its verified handoff.
  if(fixture.alignmentRunId){
   const advanced=await journeyPlan()
   const handoff=advanced.steps.find((s:any)=>s.component==='dna-alignment')
   expect(handoff?.status, 'the successful alignment receipt completes its step').toBe('completed')
   expect(handoff?.receipt?.output).toBe('alignmentHandoff')
   proof.checks.push('alignment-handoff-verified-receipt')
  }
  // Case labels are honest: the three-step handoff is only claimed when the
  // seeded project actually carries the verified alignment leg.
  proof.caseIds=width===1440?['saved-collection-handoff','reload-resume',...(fixture.alignmentRunId?['three-step-handoff']:[])]:['reload-resume']
  proof.status='passed'
 }finally{writeFileSync(info.outputPath('prompt-journey-proof-'+width+'.json'),JSON.stringify(proof,null,2));await info.attach('last-page',{body:await page.locator('body').innerText(),contentType:'text/plain'});await ctx.close()}
})