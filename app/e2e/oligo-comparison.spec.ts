import {test,expect} from '@playwright/test'
for(const viewport of [{width:390,height:844},{width:320,height:568},{width:1280,height:900}]) {
 test(`fixed alignment oligo comparison and conversation reopen at ${viewport.width}px`,async({browser})=>{
  const mobile=viewport.width<600;const context=await browser.newContext({viewport,isMobile:mobile,hasTouch:mobile});const page=await context.newPage()
  const studyId='STU-oligo-browser';const alignmentId='ANR-oligo-base';const threadId='oligo-conversation';let accepted=0,executions=0,writes=0,compiledIntent:any
  const policy={version:1,alphabet:'iupac_dna',ambiguity:'template-subset-of-query',scores:{exact:2,compatible:0,mismatch:-3,referenceGap:-4,queryGap:-4,unmapped:-4}}
  const backbone=[{sequenceId:'SEQ-ref',revisionId:'REV-ref',aligned:'AACGTAGCAAT',coordinateMap:[1,2,3,4,5,6,7,8,9,10,11]}]
  const candidate={recordId:'OLIGO-probe',kind:'oligo-spec',label:'Lab probe',residues:'CGTT',length:4,modifications:[{position:'5-prime',label:'FAM',role:'reporter'}]}
  const baseMap=(start:number,reverse:boolean,mismatch=false)=>[0,1,2,3].map((n)=>({oligoPosition:reverse?4-n:n+1,orientedPosition:n+1,alignmentColumn:start+n,referencePosition:start+n,state:mismatch&&n===3?'mismatch':'exact'}))
  const orient=(orientation:string,aligned:string,score:number,start:number)=>({orientation,aligned,residues:orientation==='as-supplied'?'CGTT':'AACG',score,mappedBases:4,unmappedBases:0,coordinateMap:[],perReference:[{referenceId:'SEQ-ref',orientation,score,queryLength:4,mappedBases:4,unmappedBases:0,referenceGaps:0,queryGaps:0,exact:orientation==='as-supplied'?3:4,compatible:0,mismatches:orientation==='as-supplied'?1:0,referenceStart:start,referenceEnd:start+3,alignmentStart:start,alignmentEnd:start+3,fivePrimeReference:orientation==='as-supplied'?start:start+3,threePrimeReference:orientation==='as-supplied'?start+3:start,queryGapColumns:[],baseMap:baseMap(start,orientation!=='as-supplied',orientation==='as-supplied')}]})
  const comparison={sourceAlignmentId:alignmentId,policy,backbone,oligos:[{recordId:candidate.recordId,label:candidate.label,role:'probe',residues:'CGTT',revisionId:'REV-oligo',preferredOrientation:'reverse-complement',perReference:[{referenceId:'SEQ-ref',preferredOrientation:'reverse-complement'}],orientations:[orient('as-supplied','--CGTT-----',3,3),orient('reverse-complement','AACG-------',8,1)]}]}
  const review={studyId,alignmentRunId:alignmentId,policy,oligos:[{...candidate,role:'probe',revisionRef:{id:'REV-oligo'}}]}
  await page.addInitScript(({threadId})=>{localStorage.setItem('cl.currentUserId','USR-BRAD');sessionStorage.setItem('cl.ai-thread-tab-ids',JSON.stringify({'RUN-oligo-origin':threadId}));sessionStorage.setItem('cl.ai-active-conversation',JSON.stringify({endpoint:'event-editor',scope:'RUN-oligo-origin'}))},{threadId})
  await page.route('**/api/**',async route=>{
   const request=route.request();const path=new URL(request.url()).pathname
   if(path.startsWith('/api/ai/threads/'))return route.fulfill({json:path.endsWith('/threads')?{threads:[{threadId,title:'Oligo conversation',messageCount:2,updatedAt:'2026-11-19T15:00:00Z'}]}:{threadId,endpoint:'event-editor',userId:'USR-BRAD',messages:[{role:'user',content:'Compare our primers and probes against this alignment.',createdAt:'2026-11-19T15:00:00Z'},{role:'assistant',content:'The reference alignment will stay fixed while we compare both orientations.',createdAt:'2026-11-19T15:00:00Z'}],mentions:[],updatedAt:'2026-11-19T15:00:00Z'}})
   if(path==='/api/sequences/alignment')return route.fulfill({json:{projects:[],project:{recordId:studyId,payload:{title:'Oligo comparison project'}},candidates:[],marker:{id:'16s-rrna',label:'16S rRNA'},config:{minimumMembers:2},endpoints:[{recordId:'EP-mafft',payload:{label:'MAFFT',version:'7.526'}}]}})
   if(path===`/api/sequences/alignment/${alignmentId}`)return route.fulfill({json:{studyId,runId:alignmentId,status:'succeeded',collection:{recordId:'SET-ref',label:'Fixed reference set',revisionRef:{id:'REV-set'}},members:[{recordId:'SEQ-ref',label:'Reference one',revisionId:'REV-ref',length:11}],manifest:{artifacts:[{name:'alignment',dataKind:'alignment',value:backbone}]},runs:[]}})
   if(path==='/api/sequences/oligo-placement/options')return route.fulfill({json:{alignmentRunId:alignmentId,studyId,config:{roles:['primer','probe'],defaultRole:'primer',maxOligos:100,policy},candidates:[candidate],warnings:[],comparisons:accepted?[{recordId:'ANR-comparison',title:'Reviewed comparison',status:executions?'succeeded':'queued'}]:[]}})
   if(path==='/api/drafts/compile'){writes++;compiledIntent=request.postDataJSON().intent;return route.fulfill({json:{draftId:'DRAFT-oligo',revision:1,reviewHash:'reviewed',canAccept:true,projection:compiledIntent,diagnostics:[],writes:[],result:{review}}})}
   if(path==='/api/drafts/accept'){writes++;accepted++;return route.fulfill({json:{accepted:true,recordId:'ANR-comparison',status:'queued',review}})}
   if(path==='/api/sequences/oligo-placement/ANR-comparison/execute'){writes++;executions++;return route.fulfill({json:{recordId:'ANR-comparison',status:'succeeded'}})}
   if(path==='/api/sequences/oligo-placement/ANR-comparison')return route.fulfill({json:{recordId:'ANR-comparison',studyId,alignmentRunId:alignmentId,status:executions?'succeeded':'queued',review,comparison:executions?comparison:null}})
   if(request.method()!=='GET')return route.fulfill({json:{}})
   return route.continue()
  })
  await page.goto(`/ingestion/dna/${studyId}?alignment=${alignmentId}`)
  await expect(page.getByLabel('Aligned sequences',{exact:true})).toContainText('AACGTAGCAAT')
  if(mobile)await page.getByRole('button',{name:'Show panel',exact:true}).click()
  const composer=page.getByRole('textbox',{name:'Message',exact:true});await composer.fill('Keep these reference columns fixed.')
  if(mobile)await page.getByRole('button',{name:'Hide panel',exact:true}).click()
  await page.getByLabel('Compare Lab probe',{exact:true}).check();await page.getByLabel('Role for Lab probe',{exact:true}).selectOption('probe')
  await page.getByRole('button',{name:'Review comparison',exact:true}).click()
  const approve=page.getByRole('button',{name:'Accept and compare',exact:true});await expect(approve).toBeEnabled();await approve.scrollIntoViewIfNeeded();await expect(approve).toBeInViewport({ratio:1})
  expect(accepted).toBe(0);expect(executions).toBe(0);expect(compiledIntent.alignmentRef.id).toBe(alignmentId);expect(compiledIntent.oligos[0].role).toBe('probe')
  await approve.click();await expect(page.getByText('Preferred orientation:')).toContainText('Reverse complement')
  await expect(page.getByLabel('Aligned sequences',{exact:true})).toContainText('AACGTAGCAAT');await expect(page.getByLabel('Lab probe Reverse complement overlay',{exact:true})).toHaveText('AACG-------')
  expect(executions).toBe(1);expect(accepted).toBe(1);expect(new URL(page.url()).searchParams.get('alignment')).toBe(alignmentId)
  await page.getByText('Placements, mismatches and coordinates',{exact:true}).click();await expect(page.getByText('Mismatch positions in the original oligo: 4.',{exact:true})).toBeVisible()
  if(mobile)await page.getByRole('button',{name:'Show panel',exact:true}).click();await expect(composer).toHaveValue('Keep these reference columns fixed.')
  const before=writes;await page.reload();await expect(page.getByLabel('Lab probe Reverse complement overlay',{exact:true})).toHaveText('AACG-------');expect(writes).toBe(before)
  if(mobile)await page.getByRole('button',{name:'Show panel',exact:true}).click()
  await expect(page.getByRole('log',{name:'Conversation'})).toContainText('The reference alignment will stay fixed')
  await expect(page.getByRole('textbox',{name:'Message',exact:true})).toBeInViewport({ratio:1});await expect(page.getByRole('button',{name:'Send',exact:true})).toBeInViewport({ratio:1})
  await page.screenshot({path:test.info().outputPath('oligo-comparison-chat.png')});await context.close()
 })
}
