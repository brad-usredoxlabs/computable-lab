/** Disposable synthetic preview for the GC sample-acquisition summary (M4).
 * Never loads live configuration or actual laboratory evidence: every number
 * below is generated in this file, and window.fetch is stubbed so the page
 * performs no backend writes (the spec asserts that). */
import React from 'react';
import { createRoot } from 'react-dom/client';
import { FrozenAnalysisValues } from '../../src/run/gc/working/GcAnalysisSaveReview';
import { computeGcSampleSummary } from '../../../server/src/analysis/GcSampleSummary';
import '../../src/run/gc/GcAnalysisPage.css';
import '../../src/run/gc/working/GcWorkingAnalyzer.css';

const pin = (id: string) => ({ id, revisionRef: { id: 'REV-' + id } });
const metric = {
  id: 'area_pa_min',
  label: 'Integrated area',
  unit: 'pA·min',
  definition: 'Measured integrated peak area from the sample acquisition.',
};
const metricNames = ['area_pa_min', 'selected_area_percent', 'rt_min', 'height_pa'] as const;
const cell = (values: Partial<Record<(typeof metricNames)[number], number | null>>, state = 'matched') =>
  Object.fromEntries(metricNames.map((m) => [m, values[m] ?? null])) as Record<string, number | null> & { state: string };

// EGG1..EGG3 are synthetic sample acquisitions; the standard column carries a
// value that must NEVER contribute to any summary number.
const columns = [
  { id: 'standard-reference', label: 'Reference standard', role: 'standard-reference', denominator: null, diagnostic: '' },
  { id: 'EGG1', label: 'EGG1', role: 'sample', denominator: 1000, diagnostic: '' },
  { id: 'EGG2', label: 'EGG2', role: 'sample', denominator: null, diagnostic: 'Selected area denominator unavailable.' },
  { id: 'EGG3', label: 'EGG3', role: 'sample', denominator: 800, diagnostic: '' },
];
const rows = [
  {
    standardPeak: 1,
    label: 'EGG marker 1',
    compoundRef: { id: 'CMP-EGG-1' },
    cells: {
      'standard-reference': { ...cell({ area_pa_min: 999, selected_area_percent: 999, rt_min: 1.01, height_pa: 999 }), state: 'matched', peak: 1 },
      EGG1: { ...cell({ area_pa_min: 20, selected_area_percent: 2, rt_min: 1.0, height_pa: 8 }), state: 'matched', peak: 1 },
      EGG2: { ...cell({ area_pa_min: 10, selected_area_percent: 2.5, rt_min: 1.0, height_pa: 9 }), state: 'matched', peak: 1 },
      EGG3: { ...cell({ area_pa_min: 15, selected_area_percent: 1.9, rt_min: 1.0, height_pa: 7 }), state: 'matched', peak: 1 },
    },
  },
  {
    standardPeak: 2,
    label: 'EGG marker 2',
    cells: {
      'standard-reference': { ...cell({ area_pa_min: null }), state: 'unresolved', peak: null },
      EGG1: { ...cell({ area_pa_min: 40 }), state: 'matched', peak: 2 },
      // EGG2 unresolved: explicit unknown, never zero.
      EGG2: { ...cell({ area_pa_min: null }), state: 'unresolved', peak: null, diagnostic: 'No peak matched in this acquisition.' },
      EGG3: { ...cell({ area_pa_min: 400 }), state: 'matched', peak: 2 },
    },
  },
  {
    standardPeak: 3,
    label: 'EGG marker 3 (single acquisition)',
    cells: {
      'standard-reference': { ...cell({ area_pa_min: 77 }), state: 'matched', peak: 3 },
      EGG1: { ...cell({ area_pa_min: 60 }), state: 'matched', peak: 3 },
      EGG2: { ...cell({ area_pa_min: null }), state: 'awaiting-integration', peak: null },
      EGG3: { ...cell({ area_pa_min: null }), state: 'excluded', peak: 3, diagnostic: 'Excluded by the scientist.' },
    },
  },
];

// Saved reports store cells in the frozen shape {value, state, peak, diagnostic};
// the working matrix above is metric-keyed. Convert for the oracle payload.
const savedCell = (c: Record<string, unknown>) => ({
  value: typeof c[metric.id] === 'number' ? (c[metric.id] as number) : null,
  state: String(c.state ?? 'unmatched'),
  peak: typeof c.peak === 'number' ? (c.peak as number) : null,
  diagnostic: String(c.diagnostic ?? ''),
});
const savedRows = rows.map((row) => ({
  standardPeak: row.standardPeak,
  label: row.label,
  ...(row.compoundRef ? { compoundRef: row.compoundRef } : {}),
  cells: Object.fromEntries(columns.map((column) => [column.id, savedCell(row.cells[column.id] as Record<string, unknown>) ])),
}));

const report = {
  kind: 'gc-analysis-report',
  id: 'GCRPT-SUMMARY-QA',
  schemaVersion: 1,
  title: 'GC sample summary QA',
  summary: 'Synthetic preview report for RUN-GC-SUMMARY-QA.',
  createdAt: '2026-12-05T00:00:00.000Z',
  createdBy: 'sci-qa',
  runRef: { id: 'RUN-GC-SUMMARY-QA', revisionRef: { id: 'REV-RUN' } },
  review: { draftId: 'DRAFT-QA', revision: 1 },
  comparisonRef: pin('GCCMP-QA'),
  collectionRef: pin('GCCOL-QA'),
  evidenceHash: 'preview-evidence-hash',
  metric,
  includeStandard: false,
  completeness: 'partial',
  unresolvedCells: 4,
  interpretation: 'Preview interpretation.',
  notes: 'Synthetic data only.',
  columns,
  rows: savedRows,
} as any;

const review = {
  matrix: { columns, rows },
  metric,
  includeStandard: false,
  policy: { signatureRequirements: [] },
  samples: [],
  issues: [],
  unresolvedCells: 4,
  interpretation: 'Preview interpretation.',
  configuration: { samples: [] },
  standard: { source: { label: 'Reference standard' }, status: 'provisional' },
  notes: '',
  unavailable: {},
  decisionHash: 'preview-decision-hash',
  workingVersion: 1,
  decisionRef: pin('ADCS-QA'),
} as any;

// Record any write-shaped fetch so the spec can prove the preview performed
// none (no integration jobs, no acquisition writes).
const writes: string[] = [];
const originalFetch = window.fetch;
(window as any).__summaryWrites = writes;
window.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
  const method = (init?.method ?? 'GET').toUpperCase();
  const url = typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url;
  if (method !== 'GET' && method !== 'HEAD') writes.push(method + ' ' + url);
  return originalFetch(input as any, init);
}) as typeof window.fetch;

const summary = computeGcSampleSummary({ columns: columns as any, rows: savedRows as any, metric });
// The Markdown export itself is computed in the spec (node) from the same
// oracle payload; rendering it here would pull server-only modules into the
// browser bundle.

function App() {
  return (
    <main style={{ padding: '1rem', maxWidth: 1100 }}>
      <h1>GC sample summary preview — RUN-GC-SUMMARY-QA</h1>
      <p>Synthetic EGG1/EGG2/EGG3 acquisitions with a reference standard that never contributes. No backend writes are performed.</p>
      <section aria-label="Saved analysis review" data-testid="saved-analysis">
        <h2>Saved analysis (frozen values)</h2>
        <FrozenAnalysisValues review={review} />
      </section>
      <script
        type="application/json"
        id="summary-oracle"
        dangerouslySetInnerHTML={{ __html: JSON.stringify({ report, summary, pin: pin('GCRPT-SUMMARY-QA') }) }}
      />
    </main>
  );
}

createRoot(document.getElementById('root')!).render(<App />);
