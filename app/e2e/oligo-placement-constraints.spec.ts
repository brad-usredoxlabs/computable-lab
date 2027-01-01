import {expect,test,type BrowserContext} from '@playwright/test'
import {readFileSync} from 'node:fs'
import {parse as parseYaml} from 'yaml'

/**
 * Fixed-backbone oligo placement: hard constraints and engine semantics,
 * verified in a real browser against the lane stack (default
 * http://127.0.0.1:5212).
 *
 * Why the scientific surface is fixture-served:
 *  - A succeeded comparison run pins its frozen execution through
 *    record-revision records, which are system-owned: the record API refuses
 *    to write them (403 SYSTEM_OWNED) by design, so they cannot be seeded
 *    through any public HTTP surface.
 *  - Executing a comparison requires a registered MAFFT endpoint; this gate
 *    must never run an engine.
 * The repo's established pattern for these surfaces (dna-alignment.spec.ts,
 * gc-analysis-boards.spec.ts) is therefore to intercept the API surface with
 * route fixtures. The fixtures here are not invented prose: the scoring
 * policy and the engine-semantics contract are read from the SAME authored
 * YAML files the server loads (config/sequence-analysis/oligo-placement.yaml
 * and oligo-placement-semantics.yaml), and the constraint verdicts are
 * computed with the same pure rules the server evaluator declares (one
 * internal-query-gap violation per orientation from the union of unused
 * reference-bearing columns; unmapped-base positions from the first scored
 * reference row).
 *
 * The three synthetic comparison fixtures violate (or satisfy) the active
 * hard constraints:
 *   exact    — every original base sits in a fixed column (satisfied)
 *   gap      — one reference-bearing column between the fragment's first and
 *              last mapped columns carries no fragment base (inadmissible)
 *   unmapped — the first original base has no fixed alignment column
 *              (inadmissible)
 *
 * Every assertion about execution is a negative one: no acceptance, no
 * engine, no scientific writes. Preparation stays behind the explicit native
 * Run gesture, and the review card it compiles is the only new surface state.
 */

const semanticsYaml=parseYaml(readFileSync(new URL('../../config/sequence-analysis/oligo-placement-semantics.yaml',import.meta.url),'utf8')) as Record<string,any>
const policyYaml=parseYaml(readFileSync(new URL('../../config/sequence-analysis/oligo-placement.yaml',import.meta.url),'utf8')) as {policy:Record<string,any>;roles:string[];defaultRole:string;maxOligos:number}
// Mirrors oligoPlacementEngineContract() in server/src/sequences/oligoPlacementSemantics.ts.
const semantics={known:true as const,operation:semanticsYaml.operation,engine:semanticsYaml.engine,semantics:semanticsYaml.semantics,hardConstraints:semanticsYaml.semantics?.hardConstraints??{},inspection:semanticsYaml.inspection,nonClaims:Array.isArray(semanticsYaml.nonClaims)?semanticsYaml.nonClaims:[]}
const POLICY=policyYaml.policy
const SCORES=POLICY.scores as Record<string,number>
const BASES='AGCTGATCGATTCGACGTAGCTAGCGATGCTACGATCGTAGCTAGCATGCTAGCTAGCTGACTGATCGTAGCTGATGCTAGCTAGCTGATCGTACGATCGTAGC'
const COMPLEMENTS:Record<string,string>={A:'T',T:'A',G:'C',C:'G'}
const reverseComplement=(value:string)=>[...value].reverse().map(base=>COMPLEMENTS[base]??base).join('')
const studyId='STU-OLIGOCONF-FIXTURE',baseRunId='ANR-OLIGOCONF-BASE',endpointId='EP-OLIGOCONF-MAFFT'
const actor='USR-OLIGOCONF-BROWSER'
const exactQuery=BASES.substring(10,31),gapQuery=BASES.substring(10,20)+BASES.substring(21,31),unmappedQuery=BASES.substring(11,32)
/** The same query maps the server test uses: mapped bases always agree with
 * the fixed backbone byte; the gap fixture skips column 21 and the unmapped
 * fixture leaves oligo position 1 without a column. */
function buildMap(residues:string,startColumn:number,skip:(column:number)=>boolean,mute:(oligoPosition:number)=>boolean):Array<number|null>{
 const map:Array<number|null>=[];let column=startColumn
 for(let j=0;j<residues.length;j++){
  if(mute(j+1)){map.push(null);continue}
  while(skip(column))column++
  if(residues[j]!==BASES[column-1]!.toUpperCase())throw new Error('fixture map disagrees with the backbone')
  map.push(column);column++
 }
 return map
}
const MAPS:Record<string,Array<number|null>>={exact:buildMap(exactQuery,11,()=>false,()=>false),gap:buildMap(gapQuery,11,column=>column===21,()=>false),unmapped:buildMap(unmappedQuery,13,()=>false,column=>column===1)}
const BACKBONE=[
 {sequenceId:'SEQ-OLIGOCONF-R0',revisionId:'REV-OLIGOCONF-R0',aligned:BASES,coordinateMap:[...BASES].map((_,column)=>column+1)},
 {sequenceId:'SEQ-OLIGOCONF-R1',revisionId:'REV-OLIGOCONF-R1',aligned:BASES.slice(0,49)+'-'+BASES.slice(50),coordinateMap:[...BASES].map((_,column)=>column===49?null:column+1-(column>49?1:0))},
]
function scoreRow(reference:{sequenceId:string;aligned:string},query:string,map:Array<number|null>,queryGapColumns:number[],orientation:'as-supplied'|'reverse-complement'){
 let exact=0,mismatches=0,unmappedBases=0
 // Server convention (scorePlacement): as-given position numbering in both
 // orientations (rc rows number query.length-i).
 const baseMap=map.map((column,i)=>{
  const oligoPosition=orientation==='as-supplied'?i+1:map.length-i
  if(column===null){unmappedBases++;return {oligoPosition,alignmentColumn:null,state:'unmapped'}}
  const subject=reference.aligned[column-1]!.toUpperCase()
  if(subject=== '-')return {oligoPosition,alignmentColumn:column,state:'reference-gap'}
  if(subject===query[i]!.toUpperCase()){exact++;return {oligoPosition,alignmentColumn:column,state:'exact'}}
  mismatches++;return {oligoPosition,alignmentColumn:column,state:'mismatch'}
 })
 const score=exact*SCORES.exact!+mismatches*SCORES.mismatch!+unmappedBases*SCORES.unmapped!
 const mapped=map.filter((column):column is number=>column!==null)
 return {referenceId:reference.sequenceId,referenceRevisionId:'rev',orientation,exact,compatible:0,mismatches,referenceGaps:0,queryGaps:queryGapColumns.length,mappedBases:mapped.length,score,queryLength:query.length,alignmentStart:Math.min(...mapped),alignmentEnd:Math.max(...mapped),referenceStart:null,referenceEnd:null,fivePrimeReference:null,threePrimeReference:null,baseMap,queryGapColumns}
}
type OrientationFixture={orientation:'as-supplied'|'reverse-complement';residues:string;aligned:string;coordinateMap:Array<{oligoPosition:number;alignmentColumn:number|null}>;perReference:Array<ReturnType<typeof scoreRow>>;score:number;mappedBases:number;unmappedBases:number;queryGapColumns:number[]}
function orientationFixtures(name:string,residues:string):OrientationFixture[]{
 const map=MAPS[name]!
 const gapColumns=name==='gap'?[21]:[]
 return (['as-supplied','reverse-complement'] as const).map(orientation=>{
  const query=orientation==='as-supplied'?residues:reverseComplement(residues)
  const alignedChars=Array.from({length:BASES.length},()=>'-' as string)
  map.forEach((column,j)=>{if(column!==null)alignedChars[column-1]=query[j]!})
  const perReference=BACKBONE.map(reference=>scoreRow(reference,query,map,gapColumns,orientation))
  return {orientation,residues:query,aligned:alignedChars.join(''),coordinateMap:map.map((column,index)=>({oligoPosition:orientation==='as-supplied'?index+1:map.length-index,alignmentColumn:column})),perReference,score:perReference.reduce((total,row)=>total+row.score,0),mappedBases:map.filter(column=>column!==null).length,unmappedBases:map.filter(column=>column===null).length,queryGapColumns:gapColumns}
 })
}
/** Faithful mirror of evaluateOrientationConstraints/evaluatePlacementConstraints
 * (server/src/sequences/oligoPlacement.ts): one internal-query-gap violation
 * per orientation from the union of unused reference-bearing columns across
 * references; unmapped-base positions are orientation-independent and taken
 * from the first scored reference row, and base letters come from the oligo's
 * as-given residues at the reported position (never the orientation-local
 * reverse-complement string). Omitted policy fields inherit true. */
type Violation={constraint:'internal-query-gap'|'unmapped-base';orientation:string;referenceId:string|null;columns:number[];positions:Array<{oligoPosition:number;base:string|null}>}
function evaluateOrientation(orientation:string,row:OrientationFixture,originalResidues:string){
 const violations:Violation[]=[]
 const columns=[...new Set(row.perReference.flatMap(reference=>reference.queryGapColumns??[]))].sort((a,b)=>a-b)
 if(POLICY.forbidInternalQueryGaps!==false&&columns.length)violations.push({constraint:'internal-query-gap',orientation,referenceId:null,columns,positions:[]})
 if(POLICY.forbidUnmappedQueryBases!==false){
  const positions=(row.perReference[0]?.baseMap??[]).filter(entry=>entry.state==='unmapped').map(entry=>({oligoPosition:entry.oligoPosition,base:originalResidues[entry.oligoPosition-1]??null}))
  if(positions.length)violations.push({constraint:'unmapped-base',orientation,referenceId:row.perReference[0]?.referenceId??null,columns:[],positions})
 }
 return {orientation,status:violations.length?'fail':'pass',violations}
}
const FIXTURES=(['exact','gap','unmapped'] as const).map(name=>{
 const oligoId=`SEQ-OLIGOCONF-${name}`,label=`Constraint fixture ${name}`,role=name==='gap'?'primer':'probe',residues=name==='exact'?exactQuery:name==='gap'?gapQuery:unmappedQuery
 const orientations=orientationFixtures(name,residues)
 const comparison={sourceAlignmentId:baseRunId,policy:POLICY,backbone:BACKBONE,oligos:[{recordId:oligoId,label,role,residues,preferredOrientation:'as-supplied' as const,perReference:BACKBONE.map(reference=>({referenceId:reference.sequenceId,preferredOrientation:'as-supplied' as const})),orientations}]}
 const constraints=comparison.oligos.map(oligo=>{
  const rows=oligo.orientations.map(orientation=>evaluateOrientation(orientation.orientation,orientation,oligo.residues))
  return {recordId:oligo.recordId,label:oligo.label??null,role:oligo.role??null,status:rows.some(row=>row.status==='fail')?'fail':rows.some(row=>row.status==='pass')?'pass':'unknown',orientations:rows}
 })
 return {name,oligoId,label,role,residues,runId:`ANR-OLIGOCONF-${name}`,comparison,constraints}
})
const candidates=FIXTURES.map(fixture=>({recordId:fixture.oligoId,kind:'sequence',label:fixture.label,residues:fixture.residues,length:fixture.residues.length,modifications:[]}))

test('fixed-backbone placement keeps hard constraints visible and preparation behind an explicit native boundary',async({browser,baseURL})=>{
 test.setTimeout(240000)
 const contexts:BrowserContext[]=[]
 const mutations:string[]=[]
 const pageErrors:string[]=[]
 const compiledIntents:Array<Record<string,any>>=[]
 let acceptAttempts=0,executeAttempts=0
 const savedOf=(runId:string)=>FIXTURES.find(fixture=>fixture.runId===runId)
 const device=async(width:number)=>{
  const context=await browser.newContext({baseURL,viewport:{width,height:950}})
  contexts.push(context)
  await context.addInitScript(id=>localStorage.setItem('cl.currentUserId',id),actor)
  // Pathname predicate (not a glob): the app's own module URLs contain
  // /src/shared/api/ and a '**/api/**' glob would intercept them.
  await context.route(url=>url.pathname.startsWith('/api/'),async route=>{
   const request=route.request(),url=new URL(request.url()),path=url.pathname
   // Browser tab-state persistence is app chrome, never a scientific write.
   if(path==='/api/session')return route.fulfill({json:{}})
   if(request.method()!=='GET'&&!path.endsWith('/attach')){
    mutations.push(request.method()+' '+path)
    if(path==='/api/drafts/accept'){acceptAttempts++;return route.fulfill({status:409,json:{error:'FIXTURE_BOUNDARY',message:'The browser gate never accepts a comparison.'}})}
    if(/\/execute$/.test(path)){executeAttempts++;return route.fulfill({status:409,json:{error:'FIXTURE_BOUNDARY',message:'The browser gate never executes a comparison.'}})}
    if(path==='/api/drafts/compile'){
     const body=request.postDataJSON() as {intent?:Record<string,any>}
     compiledIntents.push(body.intent??{})
     const intent=body.intent??{}
     // canAccept stays false: the compiled review card is visible, but the
     // execution gesture behind it stays gated until a real reviewed accept.
     return route.fulfill({json:{draftId:'DRAFT-OLIGOCONF-FIXTURE',revision:1,reviewHash:'fixture-review-hash',canAccept:false,projection:{},writes:[],reads:{},result:{review:{alignmentRunId:baseRunId,studyId,oligos:(intent.oligos??[]).map((row:any)=>({recordId:row.ref?.id,label:`Constraint fixture ${String(row.ref?.id??'').split('-').at(-2)??''}`,role:row.role,residues:'',modifications:[]})) ,policy:POLICY,endpoint:{label:'BROWSER TEST MAFFT',version:'7.526'}}},trace:[],diagnostics:[]}})
    }
    return route.fulfill({status:405,json:{error:'FIXTURE_LANE',message:'Unexpected mutation '+path}})
   }
   if(path==='/api/sequences/alignment/'+baseRunId)return route.fulfill({json:{studyId,projectIds:[studyId],collection:{recordId:'SEQSET-OLIGOCONF',label:'Fixed references',revisionRef:null},members:BACKBONE.map(row=>({recordId:row.sequenceId,revisionId:row.revisionId,label:row.sequenceId,alphabet:'iupac_dna',length:row.aligned.replaceAll('-','').length})),runId:baseRunId,status:'succeeded',manifest:{version:1,artifacts:[{name:'alignment',dataKind:'alignment',value:BACKBONE}],logs:[],views:[],metrics:[]},parameters:{strategy:'auto',maxIterations:0},runs:[]}})
   if(path==='/api/sequences/alignment')return route.fulfill({json:{projects:[],project:null,endpoints:[{recordId:endpointId,payload:{label:'BROWSER TEST MAFFT',version:'7.526'}}],config:{minimumMembers:2,parameters:{strategy:'auto',maxIterations:0}},marker:null,candidates:[]}})
   if(path==='/api/sequences/contract')return route.fulfill({json:{schema:{},capabilities:{},alphabets:{},oligoSchema:{},handoffSchema:{},projectFilingSchema:{}}})
   if(path==='/api/sequences/oligo-placement/options')return route.fulfill({json:{alignmentRunId:baseRunId,studyId,config:{roles:policyYaml.roles,defaultRole:policyYaml.defaultRole,maxOligos:policyYaml.maxOligos,policy:POLICY},semantics,candidates,comparisons:FIXTURES.map(fixture=>({recordId:fixture.runId,title:fixture.label,status:'succeeded'})),warnings:[]}})
   const savedMatch=path.match(/^\/api\/sequences\/oligo-placement\/(ANR-OLIGOCONF-.+)$/)
   if(savedMatch){
    const fixture=savedOf(savedMatch[1]!)
    if(!fixture)return route.fulfill({status:404,json:{error:'NOT_FOUND',message:'Unknown fixture comparison '+savedMatch[1]}})
    return route.fulfill({json:{recordId:fixture.runId,status:'succeeded',alignmentRunId:baseRunId,projectIds:[studyId],studyId,review:{alignmentRunId:baseRunId,studyId,oligos:fixture.comparison.oligos.map(oligo=>({recordId:oligo.recordId,revisionRef:{kind:'record',type:'record-revision',id:'REV-'+oligo.recordId},kind:'sequence',label:oligo.label,role:oligo.role,residues:oligo.residues,modifications:[]})),policy:POLICY,endpoint:{label:'BROWSER TEST MAFFT',version:'7.526'}},comparison:fixture.comparison,constraints:fixture.constraints}})
   }
   if(path.startsWith('/api/ai/threads'))return route.fulfill({json:{threads:[]}})
   if(path==='/api/agent/chat-tasks/attach')return route.fulfill({json:{view:null}})
   if(request.method()==='GET')return route.fulfill({status:404,json:{error:'NOT_FOUND',message:'Fixture lane does not serve '+path}})
   return route.fulfill({status:405,json:{error:'FIXTURE_LANE',message:'Unexpected mutation '+path}})
  })
  const page=await context.newPage()
  page.setDefaultTimeout(45000)
  page.on('pageerror',error=>pageErrors.push(error.message))
  return page
 }
 try{
  // 1. The workspace renders the fixed-backbone workflow before any
  // analytical choice: backbone overlay, candidate selection, explicit name
  // and endpoint, and the Run gesture it enables.
  const desktop=await device(1440)
  await desktop.goto(`/sequences/oligo-comparison/${baseRunId}`)
  await expect(desktop.getByRole('heading',{name:'Compare primers and probes'})).toBeVisible({timeout:60000})
  await expect(desktop.getByLabel('Aligned sequences',{exact:true})).toBeVisible()
  await expect(desktop.getByLabel('Compare Constraint fixture exact (sequence)')).toBeVisible()
  await expect(desktop.getByLabel('Comparison name')).toBeVisible()
  await expect(desktop.getByRole('button',{name:'Run comparison',exact:true})).toBeVisible()
  await desktop.screenshot({path:test.info().outputPath('workspace-workflow.png'),fullPage:true})

  // 2. Constraint visibility on the saved-results surface and the overlay:
  // concrete evidence per oligo, never a bare status colour.
  const gapFixture=FIXTURES.find(fixture=>fixture.name==='gap')!
  const gapPage=await device(1440)
  await gapPage.goto(`/sequences/oligo-comparison/${baseRunId}?comparison=${gapFixture.runId}`)
  await expect(gapPage.getByText('Saved comparison · succeeded')).toBeVisible({timeout:60000})
  const gapVerdict=gapPage.getByTestId(`oligo-constraint-${gapFixture.oligoId}`)
  await expect(gapVerdict).toContainText('Inadmissible')
  await expect(gapVerdict).toContainText('internal query gap in alignment column 21')
  await expect(gapVerdict.locator('xpath=ancestor::article[1]')).toHaveAttribute('data-constraint-status','fail')
  await expect(gapPage.locator('[data-constraint="inadmissible"]').first()).toContainText('Inadmissible')
  await expect(gapPage.locator('[data-constraint="inadmissible"]').first()).toContainText('alignment column 21')
  await gapPage.screenshot({path:test.info().outputPath('constraint-inadmissible.png'),fullPage:true})

  const unmappedFixture=FIXTURES.find(fixture=>fixture.name==='unmapped')!
  const unmappedPage=await device(1440)
  await unmappedPage.goto(`/sequences/oligo-comparison/${baseRunId}?comparison=${unmappedFixture.runId}`)
  await expect(unmappedPage.getByText('Saved comparison · succeeded')).toBeVisible({timeout:60000})
  const unmappedVerdict=unmappedPage.getByTestId(`oligo-constraint-${unmappedFixture.oligoId}`)
  await expect(unmappedVerdict).toContainText('Inadmissible')
  await expect(unmappedVerdict).toContainText('unmapped original base at oligo position 1')
  await expect(unmappedVerdict.locator('xpath=ancestor::article[1]')).toHaveAttribute('data-constraint-status','fail')
  await unmappedPage.screenshot({path:test.info().outputPath('constraint-unmapped.png'),fullPage:true})

  const exactFixture=FIXTURES.find(fixture=>fixture.name==='exact')!
  const exactPage=await device(1440)
  await exactPage.goto(`/sequences/oligo-comparison/${baseRunId}?comparison=${exactFixture.runId}`)
  await expect(exactPage.getByText('Saved comparison · succeeded')).toBeVisible({timeout:60000})
  await expect(exactPage.getByTestId(`oligo-constraint-${exactFixture.oligoId}`)).toContainText('satisfied')
  await expect(exactPage.locator('[data-constraint-status="fail"]')).toHaveCount(0)
  await expect(exactPage.locator('[data-constraint="inadmissible"]')).toHaveCount(0)
  await expect(exactPage.getByText('All original bases accounted for in fixed columns').first()).toBeVisible()
  await exactPage.screenshot({path:test.info().outputPath('constraint-satisfied.png'),fullPage:true})

  // 3. The semantics explanation renders the authored contract, including
  // both non-claims verbatim from the YAML the server serves.
  const semanticsBlock=exactPage.getByTestId('oligo-placement-semantics').first()
  await expect(semanticsBlock).toContainText(semantics.semantics.placement)
  await expect(semanticsBlock).toContainText('not a de novo multiple sequence alignment')
  for(const nonClaim of semantics.nonClaims)await expect(semanticsBlock).toContainText(nonClaim)
  expect(semantics.inspection.tool).toBe('inspect_oligo_placement')
  expect(semantics.inspection.effect).toBe('read-only')
  expect(semantics.inspection.sections).toEqual(['settings','sources','placements'])

  // 4. Proposal boundary: preparation compiles a native review card through
  // the existing draft authority; the compiled card stays gated (canAccept
  // false in the fixture lane), and neither acceptance nor execution ever
  // rides on it. The Run gesture remains the only explicit path forward.
  await desktop.getByLabel('Compare Constraint fixture exact (sequence)').check()
  await desktop.getByLabel('Comparison name').fill('BROWSER TEST constraint preparation')
  await desktop.getByText('Advanced comparison settings',{exact:true}).click()
  await desktop.getByLabel('Comparison MAFFT endpoint').selectOption(endpointId)
  await expect(desktop.getByRole('button',{name:'Run comparison',exact:true})).toBeEnabled()
  await desktop.getByRole('button',{name:'Run comparison',exact:true}).click()
  await expect(desktop.getByText('Review both orientations against the fixed alignment')).toBeVisible({timeout:60000})
  expect(compiledIntents).toHaveLength(1)
  expect(compiledIntents[0]!.operation).toBe('prepare_oligo_placement')
  expect(compiledIntents[0]!.alignmentRef).toEqual({kind:'record',type:'analysis-run',id:baseRunId})
  expect(compiledIntents[0]!.endpointRef).toEqual({kind:'record',type:'sequence-endpoint',id:endpointId})
  expect((compiledIntents[0]!.oligos as Array<{ref:{id:string},role:string}>)[0]!.ref.id).toBe(exactFixture.oligoId)
  // The compiled review card is visible; its execution button stays gated
  // because the fixture lane refuses to mint an acceptable review.
  await expect(desktop.getByRole('button',{name:'Run comparison',exact:true}).last()).toBeDisabled()
  expect(acceptAttempts).toBe(0)
  expect(executeAttempts).toBe(0)
  await desktop.screenshot({path:test.info().outputPath('proposal-review-card.png'),fullPage:true})

  // 5. The read tool is inert: the surface only ever served the declared
  // inspection contract (tool, sections, read-only effect). No scientific
  // mutation was attempted anywhere in this run, and no page crashed.
  expect(mutations.filter(entry=>!entry.startsWith('POST /api/drafts/compile')&&!entry.startsWith('POST /api/agent/chat-tasks/attach'))).toEqual([])
  expect(pageErrors).toEqual([])
  await test.info().attach('proposal-boundary',{body:JSON.stringify({mutations,acceptAttempts,executeAttempts,compiledIntents}),contentType:'application/json'})
 }finally{
  for(const context of contexts)await context.close().catch(()=>{})
 }
})