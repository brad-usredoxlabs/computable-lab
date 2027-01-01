import { test, expect } from '@playwright/test'

for(const viewport of [{width:390,height:844},{width:320,height:568}]) {
 test(`DNA ingestion through saved alignment retains the conversation at ${viewport.width}px`,async({browser})=>{
  const context=await browser.newContext({viewport,isMobile:true,hasTouch:true})
  const page=await context.newPage()
  const project='STU-dna-journey-fixture'
  const threadId='dna-existing-conversation'
  const stamp='2026-11-19T14:00:00Z'
  let imported=false;let writeCount=0;let runAction:any
  const candidates=[{recordId:'SEQ-one',label:'Reference one',alphabet:'iupac_dna',length:8,eligible:true,suggested:false},{recordId:'SEQ-two',label:'Reference two',alphabet:'iupac_dna',length:7,eligible:true,suggested:false}]
  const collection={recordId:'SET-reviewed',label:'Reviewed references',revisionRef:{id:'REV-set'}}
  const members=candidates.map((row,i)=>({...row,revisionId:`REV-${i}`}))
  const manifest={artifacts:[{name:'alignment',dataKind:'alignment',value:[{sequenceId:'SEQ-one',revisionId:'REV-0',aligned:'ACGTACGT',coordinateMap:[1,2,3,4,5,6,7,8]},{sequenceId:'SEQ-two',revisionId:'REV-1',aligned:'ACGT-CGT',coordinateMap:[1,2,3,4,null,5,6,7]}]}]}
  await page.addInitScript(({threadId})=>{
   localStorage.setItem('cl.currentUserId','USR-BRAD')
   sessionStorage.setItem('cl.ai-thread-tab-ids',JSON.stringify({'RUN-dna-origin':threadId}))
   sessionStorage.setItem('cl.ai-active-conversation',JSON.stringify({endpoint:'event-editor',scope:'RUN-dna-origin'}))
  },{threadId})
  await page.route('**/api/**',async route=>{
   const request=route.request();const path=new URL(request.url()).pathname
   if(path.startsWith('/api/ai/threads/'))return route.fulfill({json:path.endsWith('/threads')?{threads:[{threadId,title:'Original DNA conversation',updatedAt:stamp,messageCount:2}]}:{threadId,endpoint:'event-editor',userId:'USR-BRAD',messages:[{role:'user',content:'Ingest these DNA sequences and align them.',createdAt:stamp},{role:'assistant',content:'Review the DNA sequences; I will keep this conversation here.',createdAt:stamp}],mentions:[],updatedAt:stamp}})
   if(path==='/api/sequences/alignment')return route.fulfill({json:{projects:[],project:{recordId:project,payload:{title:'DNA fixture project'}},marker:{id:'16s-rrna',label:'16S rRNA'},config:{minimumMembers:2,parameters:{strategy:'auto',maxIterations:0}},candidates:imported?candidates:[],endpoints:[{recordId:'EP-mafft',payload:{label:'Verified MAFFT',version:'7.526'}}]}})
   if(path==='/api/drafts/compile') {
    writeCount++;const body=request.postDataJSON()
    return route.fulfill({json:{draftId:body.adapter==='sequence-ingestion'?'DRAFT-import':'DRAFT-set',revision:1,reviewHash:'reviewed',canAccept:true,projection:body.intent,diagnostics:[],writes:[]}})
   }
   if(path==='/api/drafts/accept') {
    writeCount++;const body=request.postDataJSON()
    if(body.draftId==='DRAFT-import'){imported=true;return route.fulfill({json:{accepted:true,sequences:candidates.map(row=>({recordId:row.recordId}))}})}
    return route.fulfill({json:{accepted:true,recordId:collection.recordId,revisionRef:collection.revisionRef}})
   }
   if(path==='/api/sequences/actions'){writeCount++;runAction=request.postDataJSON();return route.fulfill({json:{recordId:'ANR-saved',status:'succeeded',manifest}})}
   if(path==='/api/sequences/alignment/REV-set')return route.fulfill({json:{studyId:project,collection,members,runs:[]}})
   if(path==='/api/sequences/alignment/ANR-saved')return route.fulfill({json:{studyId:project,collection,members,runId:'ANR-saved',status:'succeeded',manifest,runs:[]}})
   if(request.method()!=='GET')return route.fulfill({json:{}})
   return route.continue()
  })
  await page.goto(`/ingestion/dna/${project}`)
  await expect(page.getByRole('heading',{name:'DNA ingestion',exact:true})).toBeVisible()
  await page.getByLabel('DNA FASTA',{exact:true}).fill('>Reference one\nACGTACGT\n>Reference two\nACGTCGT')
  await page.getByRole('button',{name:'Review import',exact:true}).click()
  const acceptImport=page.getByRole('button',{name:'Accept and import 2 sequences',exact:true})
  await acceptImport.scrollIntoViewIfNeeded();await expect(acceptImport).toBeInViewport({ratio:1});await acceptImport.click()
  await expect(page.getByRole('heading',{name:'Review alignment collection',exact:true})).toBeVisible()
  await expect(page.getByLabel('Select Reference one')).toBeChecked()
  await expect(page.getByLabel('Select Reference two')).toBeChecked()
  await page.getByLabel('Collection name').fill('Reviewed references')
  await page.getByRole('button',{name:'Review collection',exact:true}).click()
  const acceptCollection=page.getByRole('button',{name:'Accept and save collection',exact:true})
  await acceptCollection.scrollIntoViewIfNeeded();await expect(acceptCollection).toBeInViewport({ratio:1});await acceptCollection.click()
  await page.getByRole('button',{name:'Run MAFFT',exact:true}).click()
  await expect(page.getByLabel('Aligned sequences',{exact:true})).toContainText('ACGT-CGT')
  expect(runAction.inputs.queries).toEqual({kind:'record',type:'record-revision',id:'REV-set'})
  const before=writeCount;await page.reload()
  await expect(page.getByLabel('Aligned sequences',{exact:true})).toContainText('ACGT-CGT')
  expect(writeCount).toBe(before)
  await expect(page.getByText(/MALFORMED_WS_PARAM/)).toHaveCount(0)
  await page.getByRole('button',{name:'Show panel',exact:true}).click()
  await expect(page.getByRole('log',{name:'Conversation'})).toContainText('I will keep this conversation here.')
  await expect(page.getByRole('textbox',{name:'Message',exact:true})).toBeInViewport({ratio:1})
  await expect(page.getByRole('button',{name:'Send',exact:true})).toBeInViewport({ratio:1})
  await page.screenshot({path:test.info().outputPath('dna-alignment-phone.png')})
  await context.close()
 })
}
