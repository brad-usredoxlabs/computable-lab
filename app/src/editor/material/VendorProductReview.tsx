import { useEffect, useRef, useState } from 'react'
import type { VendorExaHit } from '../../shared/api/client'
import { vendorProductApi } from '../../shared/api/vendorProductClient'
import type { ProductAccepted, ProductCompiled, ProductExtraction, ProductIntakePolicy, ProductReview } from '../../types/vendorProductIntake'
import { ProductOntologyLinks } from './ProductOntologyLinks'
import { ProductFieldChoices } from './ProductFieldChoices'
import { StoredDocumentLink } from './StoredProductDocuments'
import './VendorProductReview.css'

export function VendorProductReview({candidate,onBack,onAccepted,autoComplete=false}: {candidate:VendorExaHit;onBack:()=>void;onAccepted:(result:ProductAccepted)=>void|Promise<void>;autoComplete?:boolean}) {
  const [policy,setPolicy]=useState<ProductIntakePolicy|null>(null), [data,setData]=useState<ProductExtraction|null>(null)
  const [mappings,setMappings]=useState<ProductReview['mappings']>([]), [ontologyLinks,setOntologyLinks]=useState<ProductReview['ontologyLinks']>([])
  const [documentUrl,setDocumentUrl]=useState(''), [documentKind,setDocumentKind]=useState('product_sheet'), [upload,setUpload]=useState<File|null>(null)
  const [compiled,setCompiled]=useState<ProductCompiled|null>(null), [dirty,setDirty]=useState(true), [busy,setBusy]=useState('Finding product documents and extracting facts…'), [error,setError]=useState('')
  const [paused,setPaused]=useState(false), [completed,setCompleted]=useState(false)
  const controller=useRef<AbortController|null>(null), mounted=useRef(true)
  const initialRequest=useRef<Promise<ProductExtraction>|null>(null)
  const acceptRequest=useRef<{hash:string;promise:Promise<ProductAccepted>}|null>(null)
  const acceptedCallback=useRef(onAccepted), mayAutoComplete=useRef(autoComplete)
  acceptedCallback.current=onAccepted;mayAutoComplete.current=autoComplete&&!paused
  function displayExtraction(result:ProductExtraction){
    const extracted=result.suggestedMappings??result.candidate.facts.map(fact=>({factId:fact.id,field:fact.field,value:fact.value}))
    const missing=Object.keys(result.policy.fields).filter(key=>!result.candidate.facts.some(fact=>fact.field===key)).map(key=>({factId:`manual:${key}`,field:key,value:''}))
    const key=(link:ProductReview['ontologyLinks'][number])=>`${link.role}:${link.ref.id}`
    const previous=new Set((data?.ontologyLinks??[]).map(key)),current=new Set(ontologyLinks.map(key))
    const removed=new Set([...previous].filter(id=>!current.has(id)))
    const restored=result.ontologyLinks??[]
    const links=[...new Map([...restored.filter(link=>!removed.has(key(link))),...ontologyLinks.filter(link=>!previous.has(key(link)))].map(link=>[key(link),link])).values()]
    setData(result);setPolicy(result.policy);setMappings([...extracted,...missing]);setOntologyLinks(links);setDocumentUrl('');setUpload(null)
    setCompiled(result.compiled??null);setDirty(!result.compiled||JSON.stringify(links)!==JSON.stringify(restored))
  }
  async function save(draft:ProductCompiled){
    setBusy('Saving product and returning…');setError('')
    if(acceptRequest.current?.hash!==draft.reviewHash)acceptRequest.current={hash:draft.reviewHash,promise:vendorProductApi.accept(draft)}
    let result:ProductAccepted
    try{result=await acceptRequest.current.promise}catch(error){acceptRequest.current=null;throw error}
    if(!mounted.current)return
    await acceptedCallback.current(result)
    if(mounted.current)setCompleted(true)
  }
  useEffect(()=>{
    mounted.current=true;let current=true
    void vendorProductApi.policy().then(value=>{if(current)setPolicy(value)}).catch(()=>{/* Intake also returns the policy. */})
    if(!initialRequest.current){
      controller.current=new AbortController()
      initialRequest.current=vendorProductApi.extract({url:candidate.url,title:candidate.title},controller.current.signal)
    }
    void initialRequest.current.then(async result=>{
      if(!current||!mounted.current)return
      displayExtraction(result)
      if(mayAutoComplete.current&&result.policy.journey?.selectionAuthorizesIntake&&result.compiled?.canAccept)await save(result.compiled)
    }).catch(error=>{if(current&&mounted.current)setError(error instanceof Error?error.message:String(error))})
      .finally(()=>{if(current&&mounted.current)setBusy('')})
    return()=>{
      current=false;mounted.current=false
      // StrictMode replays setup immediately; a real departure aborts the request.
      queueMicrotask(()=>{if(!mounted.current)controller.current?.abort()})
    }
    // The parent keys this component by the selected product URL.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  },[])
  function edit(next:ProductReview['mappings']){setMappings(next);setDirty(true);setError('')}
  async function extract(){
    setBusy('Downloading documents and extracting facts…');setError('');setCompiled(null);setDirty(true)
    controller.current?.abort();const current=new AbortController();controller.current=current
    try{
      let uploadBody:{fileName:string;contentBase64:string}|undefined
      if(upload){if(policy&&upload.size>policy.source.maxBytes)throw new Error('The file exceeds the document size limit.');const content=await new Promise<string>((resolve,reject)=>{const reader=new FileReader();reader.onload=()=>resolve(String(reader.result).split(',')[1]??'');reader.onerror=reject;reader.readAsDataURL(upload)});uploadBody={fileName:upload.name,contentBase64:content}}
      const result=await vendorProductApi.extract({url:candidate.url,title:candidate.title,...(documentUrl.trim()?{documentUrl:documentUrl.trim(),documentKind}:{}),...(uploadBody?{upload:uploadBody,documentKind}:{}),...(data?{priorExtractionId:data.extractionId}:{})},current.signal)
      if(!mounted.current||current.signal.aborted)return
      displayExtraction(result)
      if(!data&&mayAutoComplete.current&&result.policy.journey?.selectionAuthorizesIntake&&result.compiled?.canAccept)await save(result.compiled)
    }catch(error){if(mounted.current&&!current.signal.aborted)setError(error instanceof Error?error.message:String(error))}
    finally{if(mounted.current&&!current.signal.aborted)setBusy('')}
  }
  async function review(){
    if(!data)return;setBusy('Compiling reviewed mappings…');setError('')
    try{const result=await vendorProductApi.compile({operation:'ingest-vendor-product',extractionId:data.extractionId,mappings,ontologyLinks},compiled??undefined);if(mounted.current){setCompiled(result);setDirty(false)}}catch(error){if(mounted.current)setError(error instanceof Error?error.message:String(error))}finally{if(mounted.current)setBusy('')}
  }
  async function accept(){
    if(!compiled||dirty||!compiled.canAccept)return;setBusy('Saving reviewed product…');setError('')
    try{await save(compiled)}catch(error){if(mounted.current)setError(error instanceof Error?error.message:String(error))}finally{if(mounted.current)setBusy('')}
  }
  return <section className="material-acquisition vendor-product-review" aria-label="Ingest vendor product">
    <div className="material-acquisition__content">
      <button type="button" disabled={busy.startsWith('Saving')} onClick={onBack}>Back to search</button>
      <h2>Ingest vendor product</h2><p>{candidate.title}</p><p><a href={candidate.url} target="_blank" rel="noreferrer">Vendor product page</a></p>
      {autoComplete&&!paused&&!data&&<button type="button" disabled={busy.startsWith('Saving')} onClick={()=>{mayAutoComplete.current=false;setPaused(true)}}>Review before returning</button>}
      <details open={Boolean(error&&!data)}><summary>Add a source manually</summary>
        <label>Document role<select disabled={!!busy} value={documentKind} onChange={event=>setDocumentKind(event.target.value)}>{[...new Set([...(policy?.source.documentRoles.filter(role=>role.target!=='material-instance').map(role=>role.kind)??[]),'product_sheet','other'])].map(kind=><option key={kind} value={kind}>{kind.replace(/_/g,' ')}</option>)}</select></label>
        <label>Document URL (PDF or HTML)<input disabled={!!busy} type="url" value={documentUrl} onChange={event=>setDocumentUrl(event.target.value)}/></label>
        <label>Upload document<input disabled={!!busy} type="file" accept=".pdf,.html,.htm,.txt" onChange={event=>setUpload(event.target.files?.[0]??null)}/></label>
        {data&&<button type="button" disabled={!!busy||(!upload&&!documentUrl.trim())} onClick={()=>void extract()}>Add source and extract again</button>}
      </details>
      {busy&&<p role="status">{busy}</p>}
      {data&&<>
        {policy&&<ProductFieldChoices data={data} policy={policy} mappings={mappings} onChange={edit} disabled={!!busy}/>}
        <section aria-label="Extraction details"><h3>Sources and extraction details</h3>
          {data.sources.map(source=><details key={`${source.id}:${source.documentKind}`}><summary>{source.title}</summary><p>{source.documentKind.replace(/_/g,' ')} · {source.mediaType} · {source.pages.length} page(s)</p>
            <StoredDocumentLink sourceId={source.id} title={source.title} fileName={`${source.documentKind}.${source.mediaType==='application/pdf'?'pdf':source.mediaType.includes('html')?'html':'txt'}`}/>
            {source.url&&<p><a href={source.url} target="_blank" rel="noreferrer">Original vendor source</a></p>}
            <p>SHA-256: <code>{source.sha256}</code></p>{source.pages.map(page=><div key={page.pageNumber}><h4>Page {page.pageNumber}</h4><pre>{page.text}</pre></div>)}
          </details>)}
          {[...data.warnings,...data.candidate.warnings].map((warning,index)=><p key={index}>{warning}</p>)}
        </section>
        <section aria-label="Suggested field mappings"><h3>Suggested field mappings</h3>
          {mappings.map((mapping,index)=>{const fact=data.candidate.facts.find(fact=>fact.id===mapping.factId),field=policy?.fields[mapping.field??fact?.field??''];return <div className="vendor-product-review__mapping" key={mapping.factId}>
            <label>{field?.label??'Excluded field'}<input disabled={!!busy} type={field?.type==='number'?'number':'text'} step="any" value={mapping.value} onChange={event=>edit(mappings.map((row,i)=>i===index?{...row,value:field?.type==='number'&&event.target.value!==''?Number(event.target.value):event.target.value}:row))}/>{field?.unit&&<span>{field.unit}</span>}</label>
            <label>Map {fact?.field??mapping.factId.replace('manual:','')} to<select disabled={!!busy} value={mapping.field??''} onChange={event=>edit(mappings.map((row,i)=>i===index?{...row,field:event.target.value||null}:row))}>
              <option value="">Do not map</option>{Object.entries(policy?.fields??{}).map(([key,field])=><option key={key} value={key}>{field.target}.{field.path}</option>)}
            </select></label>
            {fact?<details><summary>Evidence · page {fact.evidence.page}</summary><blockquote>{fact.evidence.quote}</blockquote><p>{data.sources.find(source=>source.id===fact.evidence.sourceId)?.title}</p><p>Source value: {fact.value} {fact.unit}</p>{mapping.value!==fact.value&&<p>Mapped value: {mapping.value} {field?.unit}</p>}</details>:<p>No value extracted. Enter a value only if you can supply it.</p>}
          </div>})}
        </section>
        {policy&&<ProductOntologyLinks roles={policy.ontologyRoles} links={ontologyLinks} disabled={!!busy} onChange={links=>{setOntologyLinks(links);setDirty(true)}}/>}
        {compiled&&!dirty&&<section aria-label="Compiled product review"><h3>{compiled.canAccept?'Ready to save':'Review needs attention'}</h3>{compiled.diagnostics.map((diagnostic,index)=><p key={index}>{diagnostic.message}</p>)}{compiled.result?.reusedMaterial&&<p>Links the saved material concept; its existing scientific fields are preserved.</p>}{compiled.result?.updatedProduct&&<p>Updates the saved catalog product.</p>}</section>}
      </>}
      {completed&&<p role="status">Product ingested.</p>}
      {error&&<p role="alert">{error}</p>}
    </div>
    <footer className="material-acquisition__actions" aria-label="Product confirmation"><p>{data?'Review the mappings and ontology links before saving.':'Download source documents and propose fields for review.'}</p>
      <button className="material-acquisition__confirm" type="button" disabled={!!busy||completed||(!data&&!error)} onClick={()=>void(!data?extract():dirty||!compiled?.canAccept?review():accept())}>{busy||(completed?'Product ingested':!data?'Try again':dirty?'Review mapped fields':!compiled?.canAccept?'Recheck review':'Save product and return')}</button>
    </footer>
  </section>
}
