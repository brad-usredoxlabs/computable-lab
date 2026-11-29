import React,{useState} from 'react'
import {createRoot} from 'react-dom/client'
import {GcSampleCollection,type GcSampleInput} from '../../src/run/gc/GcSampleCollection'
import {CreationFieldsProvider} from '../../src/collections/CreationFieldsContext'
import '../../src/run/gc/GcReviewPage.css'
import '../../src/run/gc/GcAnalysisPage.css'
function Intake(){
 const [fields,setFields]=useState<Record<string,unknown>>({'analysis.collectionDeviceId':'source','analysis.collectionBrowsePath':'machine'}),[draft,setDraft]=useState<GcSampleInput[]>([]),[title,setTitle]=useState('November samples'),[review,setReview]=useState<unknown>(null)
 return <CreationFieldsProvider values={fields} change={async(key,value)=>setFields(current=>({...current,[key]:value}))}><main className="gc-workflow gc-analysis"><GcSampleCollection runId="RUN-fixture" standardRef={{id:'GCSTD-frozen'}} collections={[]} sources={[{measurementId:'MSR-saved',label:'Previously attached sample',runs:[{analysisRunId:'ANR-saved',status:'succeeded'},{analysisRunId:'ANR-failed',status:'failed'}]}]} collectionRef={null} draft={draft} title={title} selectedSampleId="" disabled={false} runnableRunIds={[]} onSelect={()=>{}} onDraft={setDraft} onTitle={setTitle} onPrepare={()=>{throw new Error('Unexpected preparation')}} onReview={async value=>setReview(value)} onRun={async()=>{throw new Error('Unexpected execution')}}/><output data-testid="draft">{JSON.stringify(draft)}</output><output data-testid="review">{JSON.stringify(review)}</output></main></CreationFieldsProvider>
}
createRoot(document.getElementById('root')!).render(<Intake/> )
