import {GcAnalysisHistory} from './GcAnalysisHistory'
import {NativeJourneyMap} from '../../journeys/NativeJourneyMap'
import {GcAnalysisReports,type GcReportSummary} from './GcAnalysisReports'
import {GcComparisonMatrix,type MatrixDraft,type SavedComparison} from './GcComparisonMatrix'
import {useCallback,useEffect,useMemo,useState} from 'react'
import {useParams,useSearchParams} from 'react-router-dom'
import {AppShell} from '../../shared/shell'
import {WorkspaceTabStrip} from '../../shared/shell/WorkspaceTabStrip'
import {useOptionalOpenTabs} from '../../shared/shell/OpenTabsContext'
import {request} from '../../shared/api/client'
import {useAgentTask} from '../../agent/AgentTaskProvider'
import {useSurfaceChat} from '../../agent/useSurfaceChat'
import {HarnessChatPane} from '../../agent/HarnessChatPane'
import {useWorkstateProposalFlow} from '../../shared/ai/useWorkstateProposalFlow'
import {WorkstateProposalCard} from '../../event-editor/right-pane/ai/WorkstateProposalCard'
import {CreationFieldsProvider} from '../../collections/CreationFieldsContext'
import {useCreationField} from '../../collections/useCreationField'
import {type GcRunView} from './GcReviewPage'
import {GcIntegrationReview} from './GcIntegrationReview'
import './GcReviewPage.css'
import {useTaskDecision} from '../../journeys/useTaskDecision'
import {useGcNativeReview} from './useGcNativeReview'
import {GcSampleCollection,type GcCollectionView,type GcSampleInput,type GcSampleSource} from './GcSampleCollection'
import {GcBatchIntegration} from './GcBatchIntegration'
import {GcAnnotatedStandardPicker,type AnnotatedStandardOption} from './GcAnnotatedStandardPicker'
import './GcAnalysisPage.css'
type RecordView={recordId:string;payload:Record<string,any>}
type View={run:RecordView;measurements:RecordView[];jobs:RecordView[];reports?:GcReportSummary[];comparisons?:SavedComparison[];annotatedStandards?:AnnotatedStandardOption[];sampleCollections?:GcCollectionView[];sampleSources?:GcSampleSource[];policy:Record<string,any>}
const obj=(v:unknown):Record<string,any>=>v&&typeof v==='object'&&!Array.isArray(v)?v as Record<string,any>:{}
export function GcAnalysisLegacyPage(){
 const task=useAgentTask(),{runId=''}=useParams(),[params]=useSearchParams(),active=task?.view?.state.tasks.find(t=>t.taskId===task.view?.state.activeTaskId),action=active?.actions.find(a=>a.actionId===active.currentActionId),owned=action?.adapterId==='gc-analysis'&&action.input.runId===runId
 if(params.has('agentConversation')&&!owned){
  const requested=params.get('agentTask'),actionId=params.get('agentAction')??(requested===task?.view?.projection.taskId?task?.view?.projection.componentSourceActionId:undefined),saved=task?.view?.state.tasks.filter(t=>!requested||t.taskId===requested).flatMap(t=>t.actions.filter(a=>a.adapterId==='gc-analysis'&&a.input.runId===runId&&(!actionId||a.actionId===actionId)).map(a=>({taskId:t.taskId,action:a}))).at(-1)
  if(saved)return <GcAnalysisHistory key={saved.action.actionId} runId={runId} {...saved}/>
  return <AppShell brand="GC Analysis" layout="workspace" journeyMap={false} topbarTabs={<WorkspaceTabStrip/>} rightPaneHasChat rightPane={<HarnessChatPane/>} leftPane={<p role="status">Restoring sample analysis…</p>}/>
 }
 return <GcAnalysisContent key={owned?action.actionId:runId} runId={runId} owned={owned}/>
}
function GcAnalysisContent({runId,owned}:{runId:string;owned:boolean}){
 const task=useAgentTask(),tabs=useOptionalOpenTabs(),interaction=owned?task?.interaction:undefined,fields=obj(interaction?.workingValues.fields),execution=obj(interaction?.workingValues.execution),last=obj(interaction?.workingValues.lastAccepted),[view,setView]=useState<View|null>(null),[sources,setSources]=useState<GcRunView|null>(null),[error,setError]=useState('')
 const commit=useTaskDecision('gc-review')
 const changed=String(obj(last.review).draftId??'')+':'+String(execution.phase??'')
 const refresh=useCallback(async()=>{try{const [next,source]=await Promise.all([request<View>(`/runs/${encodeURIComponent(runId)}/gc-analysis`),request<GcRunView>(`/runs/${encodeURIComponent(runId)}/gc-review`)]);setView(next);setSources(source);setError('')}catch(cause){setError((cause as Error).message)}},[runId])
 const flow=useWorkstateProposalFlow({...(owned&&task?{transport:task.draftTransport}:{}),onAccepted:refresh})
 useGcNativeReview(flow,interaction?.review,setError,owned)
 useEffect(()=>{void refresh()},[refresh,changed])
 useEffect(()=>{if(view)tabs?.openTab({id:'gc-analysis:'+runId,kind:'gc-analysis',runId,title:'GC analysis · '+String(view.run.payload.title??runId)},true)},[view?.run.recordId,tabs?.openTab,runId])
 const review=async(intent:Record<string,unknown>)=>{if(!owned)throw new Error('Start this analysis in the conversation.');setError('');await flow.proposeWorkstate('gc-review',intent)}
 const session=useSurfaceChat({endpoint:task?.view?.state.binding.endpoint??'event-editor',scope:task?.view?.state.binding.scope??runId,aiContext:{surface:'analysis',summary:'Prepare GC samples against an annotated standard',surfaceContext:{runId,gcAnalysis:{fields,execution,review:interaction?.review,measurements:view?.measurements.map(r=>({id:r.recordId,title:r.payload.title,runId:obj(r.payload.sourceRunRef).id})),jobs:view?.jobs.map(r=>({id:r.recordId,status:r.payload.status}))}}},onGcReviewProposal:async(intent,deliveryId)=>{if(deliveryId&&obj(interaction?.workingValues.proposalReviews)[deliveryId])return;await review({...intent,...(deliveryId?{proposalDeliveryId:deliveryId}:{})})}},2)
 const change=async(key:string,value:unknown)=>{if(!task)return;if((obj(obj(interaction?.workingValues.pendingCompile).intent).operation==='finish-gc-comparison'&&['analysis.matrixMetric','analysis.matrixShowStandard'].includes(key))||!['analysis.matrixMetric','analysis.matrixShowStandard','analysis.compareOpen','analysis.sourceEditor','comparison.selected','comparison.hidden','comparison.conversions'].includes(key))flow.invalidateWorkstate();task.beginEdit();await task.update(values=>({fields:{...obj(values.fields),[key]:value}}))}
 const execute=async(id:string,operation='execute-gc-analysis')=>{try{await task?.saveInput({operation,analysisRunId:id});void refresh()}catch(cause){setError((cause as Error).message)}}
 const disabled=!!task?.loading||flow.card?.phase==='compiling'||flow.card?.phase==='saving'||flow.card?.phase==='incomplete'||interaction?.status==='saving'||execution.phase==='running'
 return <CreationFieldsProvider values={fields} change={change}><AppShell brand="GC Analysis" layout="workspace" journeyMap={false} topbarTabs={<WorkspaceTabStrip/>} rightPaneHasChat rightPane={<HarnessChatPane/>} leftPane={<main className="gc-workflow gc-analysis" data-testid="gc-analysis-page">
  <header><h1>GC Analysis</h1><p>{String(view?.run.payload.title??runId)}</p>{owned&&<button type="button" onClick={()=>task?.defer()}>Return to conversation</button>}</header>
  {owned&&last.operation==='save-gc-sample-collection'&&<p role="status" data-testid="gc-collection-save-receipt">Saved collection <strong>{String(obj(last.result).collectionTitle??'')}</strong> with {Array.isArray(obj(last.result).sampleInputs)?obj(last.result).sampleInputs.length:0} samples. Ready to prepare sample integrations.</p>}
  {owned&&task?.view&&<NativeJourneyMap definition="gc-analysis" context={{runId,conversationId:task.view.state.conversationId,taskId:task.view.state.activeTaskId??undefined,actionId:interaction?.actionId}} revision={task.view.state.revision}/>}
  {(error||task?.error)&&<p role="alert">{error||task?.error}</p>}
  {!owned?<><p>Collect samples and review their integration settings in one conversation.</p><button type="button" disabled={session.chat.isStreaming||session.chat.isThreadLoading} onClick={()=>session.chat.sendPrompt('Open GC Analysis for this run to collect saved integrations and original GC folders against my reviewed annotated standard.')}>Start GC Analysis in conversation</button></>:view&&sources&&<GcAnalysisForm runId={runId} view={view} disabled={disabled} changed={changed} actionId={interaction!.actionId} review={review} commit={commit} execute={execute} refresh={refresh}/>}
  {view&&<GcAnalysisReports runId={runId} reports={view.reports??[]}/>}
  {execution.phase==='running'&&<p role="status">Analysis is running. Reopening this page checks saved status without starting it again.</p>}{execution.error&&<p role="alert">{String(execution.error)}</p>}
  {flow.card&&<WorkstateProposalCard {...flow.card} onAccept={()=>void flow.acceptWorkstate()} onReject={()=>flow.rejectWorkstate()}/>}
  <footer>{flow.card?.phase==='saving'?<span role="status">Saving reviewed GC changes…</span>:flow.card&&(flow.card.phase==='review'||flow.card.phase==='incomplete')?<><button type="button" onClick={()=>void flow.acceptWorkstate()}>{flow.card.phase==='incomplete'?'Retry GC save':'Accept GC review'}</button>{flow.card.phase==='review'&&<button type="button" onClick={()=>flow.rejectWorkstate()}>Reject GC review</button>}</>:<span>Review before saving. Run starts only with its explicit action.</span>}</footer>
 </main>}/></CreationFieldsProvider>
}
function GcAnalysisForm({runId,view,disabled,changed,actionId,review,commit,execute,refresh}:{runId:string;view:View;disabled:boolean;changed:string;actionId:string;review:(intent:Record<string,unknown>)=>Promise<void>;commit:(intent:Record<string,unknown>)=>Promise<Record<string,unknown>>;execute:(id:string,operation?:string)=>Promise<void>;refresh:()=>Promise<void>}){
 const collectionTask=useAgentTask()
 const [collectionRef,setCollectionRef]=useCreationField<Record<string,any>|null>('analysis','collectionRef',null),[collectionDraft,setCollectionDraft]=useCreationField<GcSampleInput[]>('analysis','collectionDraft',[]),[collectionTitle,setCollectionTitle]=useCreationField('analysis','collectionTitle','GC sample collection'),[collectionSampleId,setCollectionSampleId]=useCreationField('analysis','collectionSampleId','')
 const [reportTitle,setReportTitle]=useCreationField('analysis','reportTitle','GC Analysis report'),[reportNotes,setReportNotes]=useCreationField('analysis','reportNotes','')
 const [matrixRef,setMatrixRef]=useCreationField<Record<string,any>|null>('analysis','matrixRef',null),[matrixDraft,setMatrixDraft]=useCreationField<MatrixDraft|null>('analysis','matrixDraft',null),[matrixMetric,setMatrixMetric]=useCreationField('analysis','matrixMetric','selected_area_percent'),[matrixShowStandard,setMatrixShowStandard]=useCreationField('analysis','matrixShowStandard',false)
 const [annotatedRef,setAnnotatedRef]=useCreationField<Record<string,any>|null>('analysis','annotatedStandardRef',null)
 const [collectionStandard,setCollectionStandard]=useCreationField<Record<string,any>|null>('analysis','collectionStandardRef',null)
 const editorController=useMemo(()=>({actionId,changed,review,commit,execute:async(id:string)=>{await execute(id,'execute-integration')}}),[actionId,changed,review,commit,execute,refresh])
 const collectionPanel=<GcSampleCollection runId={runId} standardRef={collectionStandard??annotatedRef} collections={view.sampleCollections??[]} sources={view.sampleSources??[]} collectionRef={collectionRef} draft={collectionDraft} title={collectionTitle} selectedSampleId={collectionSampleId} disabled={disabled} runnableRunIds={(collectionTask?.interaction?.workingValues.receipts as Array<{operation?:string;result?:{analysisRunId?:string}}>??[]).filter(r=>r.operation==='integrate-gc'&&r.result?.analysisRunId).map(r=>r.result!.analysisRunId!)} onSelect={setCollectionRef} onDraft={setCollectionDraft} onTitle={setCollectionTitle} onPrepare={setCollectionSampleId} onReview={review} onRun={id=>execute(id,'execute-integration')}/>
 const selectedCollection=view.sampleCollections?.find(c=>c.recordId===collectionRef?.id)
 const selectedSample=selectedCollection?.payload.samples.find(s=>s.id===collectionSampleId)
 const selectedMeasurementId=selectedSample?.measurementRef.id??''
 if(collectionRef&&selectedCollection)return <><section data-journey-board="gc-analysis-select" tabIndex={-1}>
   <GcAnnotatedStandardPicker standards={view.annotatedStandards??[]} selectedId={String(annotatedRef?.id??'')} selectedRef={annotatedRef} disabled onSelect={()=>{}}/>
   <details><summary>Change standard for the next collection revision</summary><p>The saved collection and comparisons retain their original standard. Review and save a collection revision to apply this choice.</p><GcAnnotatedStandardPicker standards={view.annotatedStandards??[]} selectedId={String((collectionStandard??annotatedRef)?.id??'')} selectedRef={collectionStandard??annotatedRef} disabled={disabled} onSelect={selected=>setCollectionStandard(selected?.ref??null)}/></details>
   {collectionPanel}
  </section>
  <section data-journey-board="gc-analysis-integrate-compare" tabIndex={-1}>
   <h2>Integrate and compare</h2>
   <GcBatchIntegration collection={selectedCollection} draft={collectionDraft} disabled={disabled} controller={editorController} onUpdated={()=>void refresh()} onDraft={setCollectionDraft} onPrepareSample={setCollectionSampleId}/>
   {collectionSampleId&&selectedMeasurementId&&<fieldset disabled={disabled} className="gc-analysis__advanced-preparation"><legend>Advanced settings for {selectedSample?.label}</legend><p>Starting settings come from its saved integration, or from the annotated standard with manual peak splits cleared. Review them for this sample before running.</p><GcIntegrationReview samplePreparation key={selectedMeasurementId} measurementId={selectedMeasurementId} fieldScope="sampleGc" onClose={()=>setCollectionSampleId('')} onUpdated={()=>void refresh()} controller={editorController}/></fieldset>}
   <GcComparisonMatrix reportTitle={reportTitle} reportNotes={reportNotes} onReportTitle={setReportTitle} onReportNotes={setReportNotes} key={collectionRef.id+':'+String(matrixRef?.id??'new')} runId={runId} collectionRef={collectionRef} comparisonRef={matrixRef} comparisons={view.comparisons??[]} draft={matrixDraft} metric={matrixMetric} showStandard={matrixShowStandard} disabled={disabled} onDraft={setMatrixDraft} onSelect={setMatrixRef} onMetric={setMatrixMetric} onShowStandard={setMatrixShowStandard} onReview={review}/>
  </section>
 </>
 return <><section data-journey-board="gc-analysis-select" tabIndex={-1}>
   <GcAnnotatedStandardPicker standards={view.annotatedStandards??[]} selectedId={String(annotatedRef?.id??'')} selectedRef={annotatedRef} disabled={disabled} onSelect={selected=>setAnnotatedRef(selected?.ref??null)}/>
   {collectionPanel}
  </section>
 </>
}
