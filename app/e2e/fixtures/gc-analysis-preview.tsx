/** Self-contained preview of the redesigned GC Analysis saved-state boards.
 *  Does not require a backend; it stubs the few endpoints the boards read. */
import React from 'react'
import {createRoot} from 'react-dom/client'
import {BrowserRouter} from 'react-router-dom'
import {GcAnalysisHistoryBoards} from '../../src/run/gc/GcAnalysisHistory'
import '../../src/run/gc/GcAnalysisPage.css'

const pin = (id: string) => ({id, revisionRef: {id: 'REV-' + id}})
const standard = pin('GCSTD-SAVED')
const collection = pin('GCCOL-SAVED')
const comparison = pin('GCCMP-SAVED')
const samples = ['First', 'Second', 'Third'].map((label, i) => ({
  id: 'sample-' + i,
  label,
  state: 'ready' as const,
  measurementRef: pin('MSR-' + i),
  integrationRef: pin('ANR-' + i),
  available: true,
  attempts: [{analysisRunId: 'ANR-' + i, status: 'succeeded' as const}],
}))
const matches = samples.map(s => ({sampleId: s.id, standardPeak: 1, samplePeak: 1}))
const inspection = {
  collectionRef: collection,
  evidenceHash: 'saved',
  matrixDiagnostic: '',
  selectedPeaks: [1],
  matches,
  compounds: [{standardPeak: 1, label: 'C6:0 caproate', rtMin: 1, rtWindowMin: 0.1, supported: true, diagnostic: ''}],
  samples: samples.map(s => ({
    ...s,
    diagnostic: '',
    rows: [{peak: 1, rt_min: 1, area_pa_min: 20}],
  })),
  policy: {
    defaultMetric: 'selected_area_percent',
    interpretation: 'Selected areas in each sample; unknown values are not zeros.',
    metrics: [
      {id: 'selected_area_percent', label: 'Selected areas', unit: '%', definition: 'Compound area / selected areas in the same sample × 100.'},
      {id: 'area_pa_min', label: 'Area', unit: 'pA·min', definition: 'Measured area.'},
    ],
  },
  saved: {ref: comparison, title: 'Saved matches', notes: 'Reviewed selected areas', selectedPeaks: [1], matches},
  matrix: {
    columns: samples.map(s => ({id: s.id, label: s.label, role: 'sample', denominator: 20, diagnostic: ''})),
    rows: [{
      standardPeak: 1,
      label: 'C6:0 caproate',
      cells: Object.fromEntries(samples.map(s => [s.id, {peak: 1, state: 'matched', diagnostic: '', selected_area_percent: 100, area_pa_min: 20}])),
    }],
  },
}

const originalFetch = window.fetch
window.fetch = async (input: RequestInfo | URL, init?: RequestInit) => {
  const url = typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url
  const path = new URL(url, window.location.origin).pathname
  const json = (body: unknown) => new Response(JSON.stringify(body), {status: 200, headers: {'content-type': 'application/json'}})
  if (path.startsWith('/api/journey/') || path.startsWith('/journey/views/')) {
    return json({
      id: 'stage4',
      title: 'Saved GC Analysis',
      definitionId: 'gc-analysis',
      definitionVersion: 1,
      status: 'completed',
      lanes: [{
        id: 'main',
        label: 'GC Analysis',
        steps: ['select', 'integrate-compare', 'publish'].map((id, i) => ({
          id,
          label: ['Select standard and samples', 'Integrate and compare', 'Publish and export'][i],
          description: ['Select standard and samples', 'Integrate and compare', 'Publish and export'][i],
          board: 'gc-analysis-' + id,
          status: 'completed',
          completion: 'saved',
          freshness: 'current',
          execution: 'idle',
          canOpen: true,
          sources: [],
        })),
      }],
    })
  }
  if (path.endsWith('/gc-analysis')) {
    return json({
      annotatedStandards: [{recordId: standard.id, ref: standard, available: true, payload: {title: 'Original standard version'}}],
      sampleCollections: [{recordId: collection.id, ref: collection, payload: {title: 'Three saved samples', annotatedStandardRef: standard, samples}}],
      reports: [{ref: pin('GCRPT-SAVED'), title: 'Accepted report', available: true, metric: {label: 'Selected areas', unit: '%'}}],
    })
  }
  if (path.endsWith('/gc-comparison/inspect')) return json(inspection)
  if (path.includes('/records/REV-')) {
    const id = path.split('/').at(-1)!
    const snapshot = id === 'REV-GCSTD-SAVED'
      ? {kind: 'gc-annotated-standard', title: 'Original standard version', assignments: [{label: 'C6:0 caproate', expected_rt_min: 1, rt_window_min: 0.1, assignment_state: 'verified', provenance: {source_peak_label: '1'}}]}
      : {kind: 'analysis-run', id: id.slice(4), status: 'succeeded', parameters: {peak_width_s: 9}, outputManifest: {}, engineProvenance: {engineRecordId: 'ENG-PINNED'}}
    return json({record: {recordId: id, payload: {kind: 'record-revision', snapshot}}})
  }
  return originalFetch(input, init)
}

const action = {
  actionId: 'ACTION-SAVED',
  adapterId: 'gc-analysis',
  status: 'consumed' as const,
  input: {runId: 'RUN-TEST'},
  workingValues: {fields: {
    'analysis.annotatedStandardRef': standard,
    'analysis.collectionRef': collection,
    'analysis.matrixRef': comparison,
  }},
}

createRoot(document.getElementById('root')!).render(
  <BrowserRouter>
    <GcAnalysisHistoryBoards runId="RUN-TEST" taskId="TASK-SAVED" action={action} conversationId="CNV-SAVED" revision={1}/>
  </BrowserRouter>,
)
