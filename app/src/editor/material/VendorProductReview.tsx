import {dismissJob,jobKey,pendingProductJob,productNotices,subscribeJobs} from '../../shared/api/productJobs'
import { useSyncExternalStore, useEffect, useId, useRef, useState } from 'react'
import type { VendorExaHit } from '../../shared/api/client'
import { vendorProductApi } from '../../shared/api/vendorProductClient'
import type { ProductAccepted, ProductCompiled, ProductExtraction, ProductIntakePolicy, ProductReview } from '../../types/vendorProductIntake'
import { ProductOntologyLinks } from './ProductOntologyLinks'
import { ProductFieldChoices } from './ProductFieldChoices'
import { StoredDocumentLink } from './StoredProductDocuments'
import './VendorProductReview.css'
import {useAgentTask} from '../../agent/AgentTaskProvider'
import {agentTaskApi} from '../../shared/api/agentTaskClient'
import {TaskSurfaceContext} from '../../agent/TaskSurfaceContext'
import {retainProductMappings} from '../../../../server/src/vendor-products/ProductMappings'

export function VendorProductReview({candidate,onBack,onAccepted,autoComplete=false,returnToConversation=true}: {candidate:VendorExaHit;onBack:()=>void;onAccepted:(result:ProductAccepted)=>void|Promise<void>;autoComplete?:boolean;returnToConversation?:boolean}) {
  const task=useAgentTask(),interaction=task?.interaction
  const taskLink=interaction?{conversationId:interaction.conversationId,taskId:interaction.taskId,actionId:interaction.actionId}:undefined
  const target={url:candidate.url,...(taskLink?{task:taskLink}:{})}
  const progress=useSyncExternalStore(subscribeJobs,productNotices).find(n=>n.key===jobKey(target))
  const owner=task?.view?.state.tasks.find(t=>t.taskId===interaction?.taskId)
  const action=owner?.actions.find(a=>a.actionId===interaction?.actionId)
  const next=task?.view?.projection.nextAfterIntake
  const canMove=Boolean(next&&action&&interaction?.workingValues.vendorCandidate&&!action.intakeDeferred)
  const advancing=useRef(false)
  const pendingPaste=interaction?.workingValues.pastedSource as {text?:string;url?:string}|null|undefined
  const [policy,setPolicy]=useState<ProductIntakePolicy|null>(null), [data,setData]=useState<ProductExtraction|null>(null)
  const [mappings,setMappings]=useState<ProductReview['mappings']>([]), [ontologyLinks,setOntologyLinks]=useState<ProductReview['ontologyLinks']>([])
  const [documentUrl,setDocumentUrl]=useState(''), [documentKind,setDocumentKind]=useState('product_sheet'), [upload,setUpload]=useState<File|null>(null)
  const [pasteOpen,setPasteOpen]=useState(Boolean(pendingPaste)),[pastedText,setPastedText]=useState(pendingPaste?.text??''),[pastedUrl,setPastedUrl]=useState(pendingPaste?.url??candidate.url),[pastedKind,setPastedKind]=useState(String(interaction?.workingValues.pastedDocumentKind??'specification_sheet'))
  const [compiled,setCompiled]=useState<ProductCompiled|null>(null), [dirty,setDirty]=useState(true), [busy,setBusy]=useState('Finding product documents and extracting facts…'), [error,setError]=useState('')
  const [paused,setPaused]=useState(Boolean(interaction?.workingValues.paused||pendingPaste)), [completed,setCompleted]=useState(false)
  const editGeneration=useRef(0),persistedGeneration=useRef(0)
  const controller=useRef<AbortController|null>(null), mounted=useRef(true)
  const requestGeneration=useRef(0)
  const pasteWrite=useRef<Promise<void>>(Promise.resolve())
  const pastedTextId=useId()
  const initialRequest=useRef<Promise<ProductExtraction>|null>(null)
  const acceptRequest=useRef<{hash:string;promise:Promise<ProductAccepted>}|null>(null)
  const acceptedCallback=useRef(onAccepted), mayAutoComplete=useRef(autoComplete)
  acceptedCallback.current=onAccepted;mayAutoComplete.current=autoComplete&&!paused&&!action?.intakeDeferred&&!canMove
  function moveOn(){
    if(!task||!action||!canMove||advancing.current)return
    advancing.current=true
    void task.compose('defer',action.actionId).catch(cause=>{
      if(mounted.current)setError((cause as Error).message)
    })
  }
  // Only leave once the server acknowledges the job. Restored reviews,
  // edits and manually supplied sources stay open for the user.
  useEffect(()=>{
    if(progress&&!progress.done&&canMove&&!paused&&!data&&!requestGeneration.current&&!action?.review)moveOn()
  },[progress,canMove,paused,data,action?.review])
  function displayExtraction(result:ProductExtraction,preserveReviewedFields=false){
    const suggested=result.suggestedMappings??result.candidate.facts.map(fact=>({factId:fact.id,field:fact.field,value:fact.value}))
    const proposed=preserveReviewedFields&&data?retainProductMappings(suggested,mappings,data.candidate.facts):suggested
    const unique=new Map<string,(typeof proposed)[number]>()
    for(const mapping of proposed){const prior=unique.get(mapping.factId);if(!prior||(prior.value===''&&mapping.value!==''))unique.set(mapping.factId,mapping)}
    const seen=new Set(unique.keys()),extracted=[...unique.values()]
    const repaired=extracted.length!==proposed.length||JSON.stringify(proposed)!==JSON.stringify(suggested)
    const missing=Object.keys(result.policy.fields).filter(key=>!result.candidate.facts.some(fact=>fact.field===key)&&!seen.has(`manual:${key}`)).map(key=>({factId:`manual:${key}`,field:key,value:''}))
    const key=(link:ProductReview['ontologyLinks'][number])=>`${link.role}:${link.ref.id}`
    const previous=new Set((data?.ontologyLinks??[]).map(key)),current=new Set(ontologyLinks.map(key))
    const removed=new Set([...previous].filter(id=>!current.has(id)))
    const restored=result.ontologyLinks??[]
    const links=[...new Map([...restored.filter(link=>!removed.has(key(link))),...ontologyLinks.filter(link=>!previous.has(key(link)))].map(link=>[key(link),link])).values()]
    setData(result);setPolicy(result.policy);setMappings([...extracted,...missing]);setOntologyLinks(links);setDocumentUrl('');setUpload(null)
    setCompiled(result.compiled??null);setDirty(Boolean(result.dirty)||!result.compiled||repaired||JSON.stringify(links)!==JSON.stringify(restored))
    return repaired
  }
  async function save(draft:ProductCompiled){
    setBusy('Saving product and returning…');setError('')
    if(taskLink){await task!.saveReview(draft);if(mounted.current)setCompleted(true);return}
    if(acceptRequest.current?.hash!==draft.reviewHash)acceptRequest.current={hash:draft.reviewHash,promise:vendorProductApi.accept(draft)}
    let result:ProductAccepted
    try{result=await acceptRequest.current.promise}catch(error){acceptRequest.current=null;throw error}
    if(!mounted.current)return
    await acceptedCallback.current(result)
    if(mounted.current)setCompleted(true)
  }
  useEffect(()=>{
    mounted.current=true;let current=true
    const generation=requestGeneration.current
    void vendorProductApi.policy().then(value=>{if(current)setPolicy(value)}).catch(()=>{/* Intake also returns the policy. */})
    if(pendingPaste&&!pendingProductJob(target)){setBusy('');return()=>{current=false;mounted.current=false}}
    if(!initialRequest.current){
      controller.current=new AbortController()
      const signal=controller.current.signal
      const extract=()=>vendorProductApi.extract({...target,title:candidate.title,...(candidate.snippet?{snippet:candidate.snippet}:{})},signal)
      // A linked draft outlives the transient job that produced it.
      const restore=async()=>{
        if(!taskLink)return extract()
        const pending=pendingProductJob(target)
        if(pending&&!(action?.intakeDeferred&&action.review))return extract()
        const saved=await agentTaskApi.review(taskLink.conversationId)
        if(!saved)return extract()
        if(pending&&pendingProductJob(target)===pending){
          sessionStorage.removeItem(jobKey(target))
          dismissJob(jobKey(target))
        }
        return saved
      }
      initialRequest.current=restore()
    }
    void initialRequest.current.then(async result=>{
      if(!current||!mounted.current||generation!==requestGeneration.current)return
      if(taskLink)await task!.refresh()
      if(!current||!mounted.current||generation!==requestGeneration.current)return
      const repaired=displayExtraction(result)
      if(!repaired&&!result.dirty&&!result.requiresReview&&mayAutoComplete.current&&result.policy.journey?.selectionAuthorizesIntake&&result.compiled?.canAccept)await save(result.compiled)
    }).catch(error=>{if(current&&mounted.current&&generation===requestGeneration.current)setError(error instanceof Error?error.message:String(error))})
      .finally(()=>{if(current&&mounted.current&&generation===requestGeneration.current)setBusy('')})
    return()=>{
      current=false;mounted.current=false
      // StrictMode replays setup immediately; a real departure aborts the request.
      queueMicrotask(()=>{if(!mounted.current)controller.current?.abort()})
    }
    // The parent keys this component by the selected product URL.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  },[])
  const observedRevision=useRef(-1)
  useEffect(()=>{
    const revision=task?.view?.state.revision
    if(!taskLink||!data||busy||pasteOpen||revision===undefined||revision===observedRevision.current||editGeneration.current!==persistedGeneration.current)return
    observedRevision.current=revision
    const generation=editGeneration.current
    let active=true
    agentTaskApi.review(taskLink.conversationId).then(restored=>{if(active&&restored&&mounted.current&&generation===editGeneration.current)displayExtraction(restored)}).catch(()=>{})
    return()=>{active=false}
    // Reconcile actual remote edits; unchanged focus reads keep this form mounted.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  },[task?.view?.state.revision,data?.extractionId,busy,pasteOpen])
  function markEdited(){task?.beginEdit();editGeneration.current++}
  function persistFields(nextMappings:ProductReview['mappings'],nextLinks:ProductReview['ontologyLinks']){
    if(!taskLink||!data)return
    const generation=editGeneration.current
    void task!.update({extractionId:data.extractionId,mappings:nextMappings,ontologyLinks:nextLinks,paused}).then(()=>{persistedGeneration.current=generation}).catch(()=>{})
  }
  function edit(next:ProductReview['mappings']){markEdited();setMappings(next);setDirty(true);setError('');persistFields(next,ontologyLinks)}
  function openPaste(){
    requestGeneration.current++;controller.current?.abort();mayAutoComplete.current=false
    setPaused(true);setPasteOpen(true);setBusy('');setError('');setDirty(true);setCompiled(null)
    persistPaste({text:pastedText,url:pastedUrl,documentKind:pastedKind})
  }
  function persistPaste(value:{text:string;url:string;documentKind:string}){
    markEdited()
    if(taskLink){pasteWrite.current=task!.update({paused:true,pastedSource:{text:value.text,url:value.url},pastedDocumentKind:value.documentKind});void pasteWrite.current.catch(error=>setError(error instanceof Error?error.message:String(error)))}
  }
  async function extract(usePaste=false){
    if(usePaste&&!pastedText.trim())return
    const generation=++requestGeneration.current
    setBusy(usePaste?'Extracting pasted specifications…':'Downloading documents and extracting facts…');setError('');setCompiled(null);setDirty(true)
    controller.current?.abort();const current=new AbortController();controller.current=current
    try{
      if(taskLink&&usePaste)await pasteWrite.current
      if(taskLink&&data)await task!.update({extractionId:data.extractionId,mappings,ontologyLinks,paused})
      let uploadBody:{fileName:string;contentBase64:string}|undefined
      if(upload&&!usePaste){if(policy&&upload.size>policy.source.maxBytes)throw new Error('The file exceeds the document size limit.');const content=await new Promise<string>((resolve,reject)=>{const reader=new FileReader();reader.onload=()=>resolve(String(reader.result).split(',')[1]??'');reader.onerror=reject;reader.readAsDataURL(upload)});uploadBody={fileName:upload.name,contentBase64:content}}
      if(usePaste&&policy&&new Blob([pastedText]).size>policy.source.maxBytes)throw new Error('Pasted source exceeds the configured size limit.')
      const priorId=data?.extractionId??interaction?.workingValues.extractionId
      const result=await vendorProductApi.extract({url:candidate.url,title:candidate.title,...(candidate.snippet?{snippet:candidate.snippet}:{}),...(taskLink?{task:taskLink}:{}),...(usePaste?{pastedSource:{text:pastedText,...(pastedUrl.trim()?{url:pastedUrl.trim()}:{})},documentKind:pastedKind}:{...(documentUrl.trim()?{documentUrl:documentUrl.trim(),documentKind}:{}),...(uploadBody?{upload:uploadBody,documentKind}:{})}),...(typeof priorId==='string'?{priorExtractionId:priorId}:{})},current.signal)
      if(!mounted.current||current.signal.aborted||generation!==requestGeneration.current)return
      if(taskLink)await task!.refresh()
      if(!mounted.current||current.signal.aborted||generation!==requestGeneration.current)return
      const repaired=displayExtraction(result,true)
      if(usePaste)setPasteOpen(false)
      if(!data&&!repaired&&!result.dirty&&!result.requiresReview&&mayAutoComplete.current&&result.policy.journey?.selectionAuthorizesIntake&&result.compiled?.canAccept)await save(result.compiled)
    }catch(error){if(mounted.current&&!current.signal.aborted&&generation===requestGeneration.current)setError(error instanceof Error?error.message:String(error))}
    finally{if(mounted.current&&!current.signal.aborted&&generation===requestGeneration.current)setBusy('')}
  }
  async function review(){
    if(!data)return;setBusy('Compiling reviewed mappings…');setError('')
    try{const result=await vendorProductApi.compile({operation:'ingest-vendor-product',extractionId:data.extractionId,mappings,ontologyLinks},compiled??undefined);if(taskLink)await task!.update({extractionId:data.extractionId,mappings,ontologyLinks},result);persistedGeneration.current=editGeneration.current;if(mounted.current){setCompiled(result);setDirty(false)}}catch(error){if(mounted.current)setError(error instanceof Error?error.message:String(error))}finally{if(mounted.current)setBusy('')}
  }
  async function accept(){
    if(!compiled||dirty||!compiled.canAccept)return;setBusy('Saving reviewed product…');setError('')
    try{await save(compiled)}catch(error){if(mounted.current)setError(error instanceof Error?error.message:String(error))}finally{if(mounted.current)setBusy('')}
  }
  const blocking = !dirty && compiled && !compiled.canAccept ? compiled.diagnostics[0]?.message : undefined
  const requiredIndex = mappings.findIndex(row => row.field && policy?.fields[row.field]?.required &&
    policy.fields[row.field]?.target === 'material' && !String(row.value).trim() &&
    !mappings.some(other => other.field === row.field && String(other.value).trim()))
  const missing = requiredIndex >= 0 ? mappings[requiredIndex] : undefined
  const requiredInput = useRef<HTMLInputElement>(null)
  const suggestedName = missing?.field === 'material_name' ? String(interaction?.workingValues.query ?? '').trim() : ''
  const productName = mappings.find(row=>row.field==='product_name' && String(row.value).trim())?.value
  const materialName = mappings.find(row=>row.field==='material_name' && String(row.value).trim())?.value
  const materialOnly=compiled?.result?.intakeKind==='material'
  const savedEntity=materialOnly?'material':'product'
  return <section className="material-acquisition vendor-product-review" aria-label="Review recovered material" data-journey-board="material-acquisition" tabIndex={-1}>
    <TaskSurfaceContext summary={`Review ${candidate.title}`} fields={{productUrl:candidate.url,extractionId:data?.extractionId,mappings,ontologyLinks,diagnostics:compiled?.diagnostics}}/>
    <div className="material-acquisition__content">
      <button type="button" disabled={busy.startsWith('Saving')} onClick={onBack}>Back to search</button>
      {canMove&&<p><button className="material-acquisition__confirm" type="button" onClick={()=>{advancing.current=false;moveOn()}}>Review later and continue to {next}</button></p>}
      {action?.intakeDeferred&&<p role="status">You’re back at the product review. Check the draft before saving to finish this step.</p>}
      <h2>Review recovered material</h2><p>{candidate.title}</p><p><a href={candidate.url} target="_blank" rel="noreferrer">Source page</a></p>
      <p>If downloads are blocked or the specifications are in a page table, paste the copied text.</p>
      <button type="button" disabled={completed||busy.startsWith('Saving')||busy.startsWith('Extracting pasted')} onClick={openPaste}>Paste specifications</button>
      {pasteOpen&&<section className="vendor-product-review__paste" aria-label="Paste vendor specifications">
        <label htmlFor={pastedTextId}>Pasted specifications</label><textarea id={pastedTextId} rows={8} disabled={!!busy} value={pastedText} onChange={event=>{setPastedText(event.target.value);persistPaste({text:event.target.value,url:pastedUrl,documentKind:pastedKind})}} placeholder="Paste the vendor table or page text here."/>
        <label>Copied from URL<input type="url" disabled={!!busy} value={pastedUrl} onChange={event=>{setPastedUrl(event.target.value);persistPaste({text:pastedText,url:event.target.value,documentKind:pastedKind})}}/></label>
        <label>Pasted document role<select disabled={!!busy} value={pastedKind} onChange={event=>{setPastedKind(event.target.value);persistPaste({text:pastedText,url:pastedUrl,documentKind:event.target.value})}}>{[...new Set(['specification_sheet',...(policy?.source.documentRoles.filter(role=>role.target!=='material-instance').map(role=>role.kind)??[]),'product_sheet','other'])].map(kind=><option key={kind} value={kind}>{kind.replace(/_/g,' ')}</option>)}</select></label>
        <p>The exact text and copied-from URL are kept as a user-supplied source. Review the proposed fields before saving.</p>
        <button type="button" disabled={!!busy||!pastedText.trim()} onClick={()=>void extract(true)}>Extract pasted specifications</button>
      </section>}
      {autoComplete&&!paused&&!data&&<button type="button" disabled={busy.startsWith('Saving')} onClick={()=>{mayAutoComplete.current=false;setPaused(true);if(taskLink)void task!.update({paused:true}).catch(()=>{})}}>Review before returning</button>}
      <details open={Boolean(error&&!data)}><summary>Add a source manually</summary>
        <label>Document role<select disabled={!!busy} value={documentKind} onChange={event=>setDocumentKind(event.target.value)}>{[...new Set([...(policy?.source.documentRoles.filter(role=>role.target!=='material-instance').map(role=>role.kind)??[]),'product_sheet','other'])].map(kind=><option key={kind} value={kind}>{kind.replace(/_/g,' ')}</option>)}</select></label>
        <label>Document URL (PDF or HTML)<input disabled={!!busy} type="url" value={documentUrl} onChange={event=>setDocumentUrl(event.target.value)}/></label>
        <label>Upload document<input disabled={!!busy} type="file" accept=".pdf,.html,.htm,.txt" onChange={event=>setUpload(event.target.files?.[0]??null)}/></label>
        {data&&<button type="button" disabled={!!busy||(!upload&&!documentUrl.trim())} onClick={()=>void extract()}>Add source and extract again</button>}
      </details>
      {busy&&<p role="status">{progress?.message??busy}</p>}
      {busy&&taskLink&&!busy.startsWith('Saving')&&<p>Intake continues in the background. You can leave this page and return to the journey for review.</p>}
      {data&&<>
        {data.requiresReview&&<p>Check the proposed fields and source warnings before saving.</p>}
        {materialOnly&&<p role="status">The material concept can be saved with the recovered facts. Vendor and catalog number are needed only to create a linked product. All scraped details and source evidence are retained.</p>}
        <p>The material name identifies the reagent in your lab. The vendor product name identifies the specific catalog item.</p>
        {productName && <p>Vendor product: <strong>{productName}</strong></p>}
        {materialName && <p>Lab material: <strong>{materialName}</strong></p>}
        {policy&&<ProductFieldChoices data={data} policy={policy} mappings={mappings} onChange={edit} disabled={!!busy}/>}
        <section aria-label="Extraction details"><h3>Sources and extraction details</h3>
          {data.sources.map(source=><details key={`${source.id}:${source.documentKind}`}><summary>{source.title}</summary><p>{source.documentKind.replace(/_/g,' ')} · {source.mediaType} · {source.pages.length} page(s)</p>
            {source.engine==='paste'&&<p>User-pasted text{source.providedBy?` · supplied by ${source.providedBy}`:''}. The copied-from URL was not downloaded or verified.</p>}
            {source.retrievalMethod==='exa-contents'&&<p>Page text retrieved through Exa. This stored source is extracted text, rather than the original HTML or PDF.</p>}
            {source.retrievalMethod==='search-result'&&<p>Saved title and description of the selected search result. Product details cited here come from that result; this source is separate from downloaded vendor documents.</p>}
            <StoredDocumentLink sourceId={source.id} title={source.title} fileName={`${source.documentKind}.${source.mediaType==='application/pdf'?'pdf':source.mediaType.includes('html')?'html':'txt'}`}/>
            {source.url&&<p><a href={source.url} target="_blank" rel="noreferrer">{source.engine==='paste'?'Copied from URL':'Original vendor source'}</a></p>}
            <p>SHA-256: <code>{source.sha256}</code></p>{source.pages.map(page=><div key={page.pageNumber}><h4>Page {page.pageNumber}</h4><pre>{page.text}</pre></div>)}
          </details>)}
          {[...data.warnings,...data.candidate.warnings].map((warning,index)=><p key={index}>{warning}</p>)}
        </section>
        <section aria-label="Suggested field mappings"><h3>Suggested field mappings</h3>
          {mappings.map((mapping,index)=>{const fact=data.candidate.facts.find(fact=>fact.id===mapping.factId),field=policy?.fields[mapping.field??fact?.field??''];return <div className="vendor-product-review__mapping" key={mapping.factId}>
            <label>{field?.label??'Excluded field'}<input ref={index===requiredIndex?requiredInput:undefined} required={index===requiredIndex} disabled={!!busy} type={field?.type==='number'?'number':'text'} step="any" value={mapping.value} onChange={event=>edit(mappings.map((row,i)=>i===index?{...row,value:field?.type==='number'&&event.target.value!==''?Number(event.target.value):event.target.value}:row))}/>{field?.unit&&<span>{field.unit}</span>}</label>
            <label>Map {fact?.field??mapping.factId.replace('manual:','')} to<select disabled={!!busy} value={mapping.field??''} onChange={event=>edit(mappings.map((row,i)=>i===index?{...row,field:event.target.value||null}:row))}>
              <option value="">Do not map</option>{Object.entries(policy?.fields??{}).map(([key,field])=><option key={key} value={key}>{field.target}.{field.path}</option>)}
            </select></label>
            {fact?<details><summary>Evidence · page {fact.evidence.page}</summary><blockquote>{fact.evidence.quote}</blockquote><p>{data.sources.find(source=>source.id===fact.evidence.sourceId)?.title}</p><p>Source value: {fact.value} {fact.unit}</p>{mapping.value!==fact.value&&<p>Mapped value: {mapping.value} {field?.unit}</p>}</details>:<p>{index===requiredIndex?'Required before saving.':mapping.value===''?'No value extracted. Leave unknown, or add it if available.':'Retained product detail. Review it before saving.'}</p>}
          </div>})}
        </section>
        {policy&&<ProductOntologyLinks roles={policy.ontologyRoles} links={ontologyLinks} disabled={!!busy} onChange={links=>{markEdited();setOntologyLinks(links);setDirty(true);persistFields(mappings,links)}}/>}
        {compiled&&!dirty&&<section aria-label="Compiled product review"><h3>{compiled.canAccept?'Ready to save':'Review needs attention'}</h3>{compiled.diagnostics.slice(blocking && !missing ? 1 : 0).map((diagnostic,index)=><p key={index}>{diagnostic.message}</p>)}{compiled.result?.reusedMaterial&&<p>Links the saved material concept; its existing scientific fields are preserved.</p>}{compiled.result?.updatedProduct&&<p>Updates the saved catalog product.</p>}</section>}
      </>}
      {completed&&<p role="status">{materialOnly?'Material saved.':'Product ingested.'}</p>}
      {error&&<p role="alert">{error}</p>}
    </div>
    <footer className="material-acquisition__actions" aria-label="Product confirmation">
      {missing?.field ? <>
        <p role="status">{missing.field==='material_name' ? 'Enter a lab material name. The vendor product name stays separate.' : policy?.fields[missing.field]?.label+' is required.'}</p>
        {suggestedName && <button type="button" disabled={!!busy} onClick={()=>edit(mappings.map(row=>row===missing?{...row,value:suggestedName}:row))}>Use “{suggestedName}”</button>}
        <button type="button" disabled={!!busy} onClick={()=>requiredInput.current?.focus()}>Enter {policy?.fields[missing.field]?.label}</button>
      </> : <><p role="status">{blocking ?? (data?'Review the mappings and ontology links before saving.':'Download source documents and propose fields for review.')}</p>
      <button className="material-acquisition__confirm" type="button" disabled={!!busy||completed||(!data&&!error)} onClick={()=>void(!data?extract():dirty||!compiled?.canAccept?review():accept())}>{busy||(completed?(materialOnly?'Material saved':'Product ingested'):!data?'Try again':dirty?'Review mapped fields':!compiled?.canAccept?'Recheck review':taskLink?`Save ${savedEntity} and continue`:returnToConversation?`Save ${savedEntity} and return`:`Save ${savedEntity}`)}</button></>}
    </footer>
  </section>
}
