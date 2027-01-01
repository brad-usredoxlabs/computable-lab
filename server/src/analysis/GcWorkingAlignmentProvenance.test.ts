import { afterEach, expect, it, vi } from 'vitest';
import * as workflow from './GcWorkflow.js';
import * as standard from './GcWorkingStandard.js';
import { readWorkingGcEvidence } from './GcWorkingEvidence.js';
import {
  retentionTransformFromAnchors,
  type GcRetentionAlignmentRecord,
} from './GcRetentionAlignment.js';

afterEach(() => vi.restoreAllMocks());

const signal = {
  axis: [30, 32, 34, 36, 38],
  values: [0, 800, 10, 900, 0],
  axis_units: 'min',
  value_units: 'pA',
};
const peak = (peak: number, rt_min: number, area: number) => ({
  peak,
  rt_min,
  area_pa_min: area,
  height_pa: area / 10,
});
// Measured tables: the standard, the aligned sample (shifted/scaled), and an
// unaligned control whose peaks sit exactly on the measured standard times.
const standardPeaks = [peak(1, 33.6, 100), peak(2, 36.6, 200)];
const samplePeaks = [peak(1, 33.8, 110), peak(2, 36.7, 210)];

const twoAnchorAlignment = (): GcRetentionAlignmentRecord => ({
  ...retentionTransformFromAnchors(
    [
      { standardPeak: 1, samplePeak: 1, standardRtMin: 33.6, sampleRtMin: 33.8 },
      { standardPeak: 2, samplePeak: 2, standardRtMin: 36.6, sampleRtMin: 36.7 },
    ],
    { resolutionMin: 0.001 },
  ),
  appliedAt: '2026-01-01T00:00:00.000Z',
});

function sessionWith(alignment?: GcRetentionAlignmentRecord, tables: Record<string, typeof standardPeaks> = {}) {
  vi.spyOn(standard, 'readWorkingStandard').mockResolvedValue({
    parameters: {},
    assignments: [],
    unavailable: [],
    label: 'Pinned standard',
    status: 'reviewed',
    pins: [],
    source: { target: { recordId: 'MSR-standard' }, analysisRun: { recordId: 'ANR-standard' } },
  } as any);
  vi.spyOn(workflow, 'gcWorkingResult').mockImplementation(
    async (_ctx, _actor, input: any) => ({
      recipe: { outputs: { signal: 'signal', peaks: 'peaks' } },
      values: { signal },
      rows:
        tables[input.analysisRunId] ?? (input.analysisRunId === 'ANR-s1' ? samplePeaks : structuredClone(standardPeaks)),
      analysisRun: { recordId: input.analysisRunId, payload: { parameters: {} } },
      artifacts: {
        signal: { recordId: 'SIGNAL-' + input.analysisRunId },
        peaks: { recordId: 'PEAKS-' + input.analysisRunId },
      },
    }) as any,
  );
  return {
    id: 'WKA-align',
    version: 1,
    checkpoint: 1,
    configuration: {
      standardRef: { id: 'STD' },
      samples: [
        {
          id: 's1',
          label: 'Aligned sample',
          source: { measurementId: 'MSR-s1', analysisRunId: 'ANR-s1' },
          ...(alignment ? { alignment } : {}),
        },
        {
          id: 's2',
          label: 'Unaligned control',
          source: { measurementId: 'MSR-s2', analysisRunId: 'ANR-s2' },
        },
      ],
    },
    selectedResults: {
      __standard: { measurementId: 'MSR-standard', analysisRunId: 'ANR-standard' },
      s1: { measurementId: 'MSR-s1', analysisRunId: 'ANR-s1' },
      s2: { measurementId: 'MSR-s2', analysisRunId: 'ANR-s2' },
    },
  };
}

it('labels matched cells with the aligned basis and the expected time, and never rewrites measured retention times', async () => {
  const session = sessionWith(twoAnchorAlignment());
  const evidence = await readWorkingGcEvidence({} as any, 'USR-test', session as any);
  const aligned = evidence.matrix.rows[0]!.cells['s1']!;
  expect(aligned.state).toBe('matched');
  expect(aligned.matchBasis).toBe('aligned-rt');
  // The expectation is the affine image of the standard time, unrounded.
  expect(aligned.alignedExpectedRtMin).toBeCloseTo(33.8, 9);
  // rt_min stays the measured sample retention time; the alignment only moves
  // the standard's drawing.
  expect(aligned.rt_min).toBe(33.8);
  expect(aligned.area_pa_min).toBe(110);
  // The control's 33.6-minute peak is outside the adjusted standard window.
  const control = evidence.matrix.rows[0]!.cells['s2']!;
  expect(control.state).toBe('unresolved');
  expect(control.alignmentSourceSampleId).toBe('s1');
  expect(evidence.matrix.rows[1]!.cells.s2).toMatchObject({state:'matched', rt_min:36.6, alignedExpectedRtMin:36.7});
});

it('keeps targets outside the anchor bracket on the native-RT rule and labels their native basis', async () => {
  // An extra standard peak at 30.0 min sits below the anchor bracket
  // [33.6, 36.6]; the aligned sample has a measured peak at 30.06 min, so
  // the ordinary native rule matches it and the cell keeps the native basis.
  const stdRows = [peak(1, 33.6, 100), peak(2, 36.6, 200), peak(3, 30.0, 90)];
  const s1Rows = [peak(1, 33.8, 110), peak(2, 36.7, 210), peak(3, 30.06, 95)];
  // sessionWith installs the baseline spies first; the row mock below
  // overrides them so the standard carries the extra out-of-bracket peak.
  const session = sessionWith(twoAnchorAlignment());
  vi.spyOn(workflow, 'gcWorkingResult').mockImplementation(
    async (_ctx, _actor, input: any) => ({
      recipe: { outputs: { signal: 'signal', peaks: 'peaks' } },
      values: { signal },
      rows:
        input.analysisRunId === 'ANR-s1'
          ? s1Rows
          : input.analysisRunId === 'ANR-s2'
            ? structuredClone(standardPeaks)
            : structuredClone(stdRows),
      analysisRun: { recordId: input.analysisRunId, payload: { parameters: {} } },
      artifacts: {
        signal: { recordId: 'SIGNAL-' + input.analysisRunId },
        peaks: { recordId: 'PEAKS-' + input.analysisRunId },
      },
    }) as any,
  );
  const evidence = await readWorkingGcEvidence({} as any, 'USR-test', session as any);
  const native = evidence.matrix.rows.find((r) => r.standardPeak === 3)!.cells['s1']!;
  expect(native.state).toBe('matched');
  expect(native.matchBasis).toBe('standard-rt');
  expect(native.alignedExpectedRtMin).toBeUndefined();
  expect(native.rt_min).toBe(30.06);
  // In-bracket targets keep the aligned basis in the same session.
  const aligned = evidence.matrix.rows.find((r) => r.standardPeak === 1)!.cells['s1']!;
  expect(aligned.matchBasis).toBe('aligned-rt');
  expect(aligned.alignedExpectedRtMin).toBeCloseTo(33.8, 9);
});

it('keeps the retained alignment but disables its projection when the measured tables drift', async () => {
  const session = sessionWith(twoAnchorAlignment());
  // Peak 2 of the sample moved after the alignment was applied.
  vi.spyOn(workflow, 'gcWorkingResult').mockImplementation(
    async (_ctx, _actor, input: any) => ({
      recipe: { outputs: { signal: 'signal', peaks: 'peaks' } },
      values: { signal },
      rows:
        input.analysisRunId === 'ANR-s1'
          ? [peak(1, 33.8, 110), peak(2, 36.9, 210)]
          : structuredClone(standardPeaks),
      analysisRun: { recordId: input.analysisRunId, payload: { parameters: {} } },
      artifacts: {
        signal: { recordId: 'SIGNAL-' + input.analysisRunId },
        peaks: { recordId: 'PEAKS-' + input.analysisRunId },
      },
    }) as any,
  );
  const evidence = await readWorkingGcEvidence({} as any, 'USR-test', session as any);
  const cell = evidence.matrix.rows[0]!.cells['s1']!;
  // The alignment is inactive: no aligned basis is projected onto the matrix.
  expect(cell.matchBasis).toBeUndefined();
  expect(cell.alignedExpectedRtMin).toBeUndefined();
  // The retained record is not destroyed by the drift.
  const stored = (session as any).configuration.samples.find((s: any) => s.id === 's1');
  expect(stored.alignment).toBeDefined();
  expect(evidence.alignmentSources).toEqual({});
});

it('auto-matches the adjusted C16:0 standard across all three egg samples and reverses on undo', async () => {
  const fit = {...retentionTransformFromAnchors([
    {standardPeak:11, samplePeak:3, standardRtMin:29.224, sampleRtMin:29.362},
    {standardPeak:17, samplePeak:6, standardRtMin:34.847, sampleRtMin:35.004}
  ]), appliedAt:'2026-12-01T00:00:00Z'};
  const session = sessionWith(fit, {
    'ANR-standard':[peak(11,29.224,53),peak(17,34.847,80)],
    'ANR-s1':[peak(3,29.362,82),peak(6,35.004,89)],
    'ANR-s2':[peak(6,29.412,92),peak(9,35.048,77)],
    'ANR-s3':[peak(1,29.374,84),peak(4,35.013,90)],
  });
  session.configuration.samples.push({id:'s3',label:'Egg 3',source:{measurementId:'MSR-s3',analysisRunId:'ANR-s3'}});
  const third = session.configuration.samples[2]! as import('./GcWorkingTypes.js').WorkingSample;
  third.provisionalMatches = [{standardPeak:11,samplePeak:null}];
  const read = () => readWorkingGcEvidence({} as any, 'USR-test', session as any);
  const e = await read();
  expect(e.alignmentSources).toEqual({s1:'s1',s2:'s1',s3:'s1'});
  const cells = e.matrix.rows[0]!.cells;
  expect([cells.s1!.peak,cells.s2!.peak,cells.s3!.peak]).toEqual([3,6,1]);
  expect(cells.s2).toMatchObject({state:'matched',area_pa_min:92,rt_min:29.412,alignedExpectedRtMin:29.362,alignmentSourceSampleId:'s1'});
  expect(e.matches.find(m=>m.sampleId==='s3' && m.standardPeak===11)?.samplePeak).toBe(1);
  expect(third.provisionalMatches).toEqual([{standardPeak:11,samplePeak:null}]);
  third.provisionalMatches[0]!.reason = 'Reviewed interference';
  expect((await read()).matrix.rows[0]!.cells.s3!.state).toBe('unresolved');
  delete session.configuration.samples[0]!.alignment;
  expect((await read()).matrix.rows[0]!.cells.s2!.state).toBe('unresolved');
});

it('keeps ambiguous shared windows unresolved and gives reviewed peaks priority', async () => {
  const session = sessionWith(twoAnchorAlignment(), {'ANR-s2':[peak(3,33.81,13),peak(4,33.83,14),peak(5,36.71,15)]});
  const read = () => readWorkingGcEvidence({} as any,'USR-test',session as any);
  expect((await read()).matrix.rows[0]!.cells.s2!.state).toBe('unresolved');
  const sample = session.configuration.samples[1]! as import('./GcWorkingTypes.js').WorkingSample;
  sample.provisionalMatches = [{standardPeak:1,samplePeak:5,reason:'Reviewed override'}];
  const evidence = await read();
  expect(evidence.matrix.rows.map(row=>row.cells.s2!.peak)).toEqual([5,null]);
  expect(evidence.matrix.rows[1]!.cells.s2!.diagnostic).toContain('reviewed assignment');
});

it('uses each local fit first, shares the latest valid fit, and preserves a reviewed native assignment', async () => {
  const session = sessionWith(twoAnchorAlignment());
  const second = session.configuration.samples[1]! as import('./GcWorkingTypes.js').WorkingSample;
  second.provisionalMatches = [{standardPeak:1,samplePeak:1}];
  const read = () => readWorkingGcEvidence({} as any,'USR-test',session as any);
  const native = (await read()).matrix.rows[0]!.cells.s2!;
  expect(native).toMatchObject({state:'matched',peak:1,rt_min:33.6,matchBasis:'standard-rt'});
  expect(native.alignmentSourceSampleId).toBeUndefined();
  second.alignment = {...retentionTransformFromAnchors(standardPeaks.map(p => ({
    standardPeak:p.peak, samplePeak:p.peak, standardRtMin:p.rt_min, sampleRtMin:p.rt_min
  }))),appliedAt:'2026-04-01T00:00:00Z'};
  session.configuration.samples.push({id:'s3',label:'Third',source:{measurementId:'MSR-s3',analysisRunId:'ANR-s3'}});
  const evidence = await read();
  expect(evidence.alignmentSources).toEqual({s1:'s1',s2:'s2',s3:'s2'});
  expect(evidence.matrix.rows[0]!.cells.s1!.alignedExpectedRtMin).toBeCloseTo(33.8);
  expect(evidence.matrix.rows[0]!.cells.s3).toMatchObject({state:'matched',peak:1,alignmentSourceSampleId:'s2'});
});
