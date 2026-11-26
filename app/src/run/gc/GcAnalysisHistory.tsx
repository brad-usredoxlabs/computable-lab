import {useEffect,useState} from 'react'
import {useAgentTask} from '../../agent/AgentTaskProvider'
import {useSurfaceChat} from '../../agent/useSurfaceChat'
import {HarnessChatPane} from '../../agent/HarnessChatPane'
import {AppShell} from '../../shared/shell'
import {WorkspaceTabStrip} from '../../shared/shell/WorkspaceTabStrip'
import {request} from '../../shared/api/client'
import {NativeJourneyMap} from '../../journeys/NativeJourneyMap'
import {GcSavedStandardDetails} from './GcSavedStandardDetails'
import {GcSavedIntegrationDetails} from './GcSavedIntegrationDetails'
import {GcComparisonMatrix} from './GcComparisonMatrix'
import {GcAnalysisReports,type GcReportSummary} from './GcAnalysisReports'
import type {GcCollectionView} from './GcSampleCollection'
import type {AnnotatedStandardOption} from './GcAnnotatedStandardPicker'
import type {TaskAction} from '../../types/agentTask'

/** Historical boards read the action's exact selected versions. No editing
 * owner is mounted and viewing a board cannot resume or execute the task. */
type HistoryProps={runId:string;taskId:string;action:TaskAction}
export function GcAnalysisHistory(props:HistoryProps){
 const controller=useAgentTask()
 useSurfaceChat({endpoint:controller?.view?.state.binding.endpoint??'event-editor',scope:controller?.view?.state.binding.scope??props.runId,aiContext:{surface:'analysis',summary:'Saved GC Analysis inspection',surfaceContext:{runId:props.runId}}},2)
 return <AppShell brand="GC Analysis" layout="workspace" journeyMap={false} topbarTabs={<WorkspaceTabStrip/>} rightPaneHasChat rightPane={<HarnessChatPane/>} leftPane={<GcAnalysisHistoryBoards {...props} conversationId={controller?.view?.state.conversationId} revision={controller?.view?.state.revision} onReturn={controller?.view?.state.activeTaskId?()=>void controller.returnToCurrent():undefined}/>}/>
}
export function GcAnalysisHistoryBoards({runId,taskId,action,conversationId,revision,onReturn}:HistoryProps&{conversationId?:string;revision?:number;onReturn?:()=>void}){
 const fields=(action.workingValues.fields??{}) as Record<string,any>,[view,setView]=useState<{sampleCollections:GcCollectionView[];reports:GcReportSummary[];annotatedStandards:AnnotatedStandardOption[]}|null>(null),[error,setError]=useState(''),[metric,setMetric]=useState(fields['analysis.matrixMetric']??'selected_area_percent'),[showStandard,setShowStandard]=useState(fields['analysis.matrixShowStandard']===true),[sampleId,setSampleId]=useState('')
 useEffect(()=>{let current=true;void request<{sampleCollections:GcCollectionView[];reports:GcReportSummary[];annotatedStandards:AnnotatedStandardOption[]}>(`/runs/${encodeURIComponent(runId)}/gc-analysis`).then(value=>{if(current)setView(value)}).catch(cause=>{if(current)setError((cause as Error).message)});return()=>{current=false}},[runId,action.actionId])
 const standard=fields['analysis.annotatedStandardRef'],collectionRef=fields['analysis.collectionRef'],comparisonRef=fields['analysis.matrixRef'],collection=view?.sampleCollections.find(c=>c.ref.id===collectionRef?.id&&JSON.stringify(c.ref.revisionRef)===JSON.stringify(collectionRef?.revisionRef)),sample=collection?.payload.samples.find(m=>m.id===sampleId)??collection?.payload.samples[0]
 const readableStandard=view?.annotatedStandards.find(s=>s.ref.id===standard?.id&&JSON.stringify(s.ref.revisionRef)===JSON.stringify(standard?.revisionRef))
 const noWrite=()=>{throw new Error('Saved analysis inspection cannot change scientific decisions.')}
 return <main className="gc-workflow gc-analysis" data-testid="gc-analysis-history"><h1>Saved GC Analysis</h1><p>Inspect the retained standard, collection, matches and report. Current work remains with its original owner.</p>{error&&<p role="alert">{error}</p>}
  {conversationId&&<NativeJourneyMap definition="gc-analysis" context={{conversationId,taskId,actionId:action.actionId,runId}} revision={revision}/>}
  {onReturn&&<button type="button" onClick={onReturn}>Return to current work</button>}
  <section data-journey-board="gc-analysis-standard" tabIndex={-1}><h2>Selected standard version</h2><p>{standard?.id} · {standard?.revisionRef?.id}</p>{readableStandard?.available&&standard?.revisionRef?.id?<GcSavedStandardDetails revisionId={standard.revisionRef.id}/>:<p role={view?'alert':'status'}>{view?(readableStandard?.diagnostic??'The selected standard or its source evidence is unavailable.'):'Checking saved standard access…'}</p>}</section>
  <section data-journey-board="gc-analysis-collection" tabIndex={-1}><h2>Saved sample collection</h2><p>{collectionRef?.id} · {collectionRef?.revisionRef?.id}</p>{collection?<><p>{collection.payload.title}</p><ul>{collection.payload.samples.map(m=><li key={m.id}>{m.label} · {m.state} · {m.measurementRef.id}{m.diagnostic&&<p role="alert">{m.diagnostic}</p>}</li>)}</ul></>:<p>{view?'The selected collection is unavailable.':'Reading saved collection…'}</p>}</section>
  <section data-journey-board="gc-analysis-integrate" tabIndex={-1}><h2>Selected integration evidence</h2><label>Inspect sample<select aria-label="Inspect saved GC sample" value={sample?.id??''} onChange={e=>setSampleId(e.target.value)}>{collection?.payload.samples.map(m=><option key={m.id} value={m.id}>{m.label}</option>)}</select></label>{sample?.available?<GcSavedIntegrationDetails reference={sample.integrationRef}/>:<p role={sample?'alert':'status'}>{sample?.diagnostic??'Selected integration evidence is unavailable.'}</p>}{sample?.attempts.map(a=><p key={a.analysisRunId}>Attempt {a.analysisRunId}: {a.status}{a.analysisRunId===sample.integrationRef?.id?' · selected':' · not selected'}</p>)}</section>
  {collectionRef&&comparisonRef?<GcComparisonMatrix readOnly runId={runId} collectionRef={collectionRef} comparisonRef={comparisonRef} comparisons={[]} draft={null} metric={metric} showStandard={showStandard} disabled={false} onDraft={noWrite} onSelect={noWrite} onMetric={setMetric} onShowStandard={setShowStandard} onReview={async()=>noWrite()}/>:<><section data-journey-board="gc-analysis-matches" tabIndex={-1}><h2>Peak matches</h2><p>No accepted comparison is selected.</p></section><section data-journey-board="gc-analysis-comparison" tabIndex={-1}><h2>Comparison</h2><p>No accepted matrix is selected.</p></section></>}
  <GcAnalysisReports runId={runId} reports={(view?.reports??[]).filter(r=>!action.boundResult?.references.report||r.ref.id===action.boundResult.references.report.recordId)}/>
 </main>
}
