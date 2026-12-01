import { afterEach, expect, it, vi } from 'vitest';
import * as workflow from './GcWorkflow.js';
import * as standard from './GcWorkingStandard.js';
import * as preview from '../api/handlers/GcPreviewHandlers.js';
import { readWorkingGcEvidence, workingIntegrationOffRegions } from './GcWorkingEvidence.js';

afterEach(() => vi.restoreAllMocks());
const off = (start: number, end: number) => ({timed_events: [{at_min: start, integration: 'off'}, {at_min: end, integration: 'on'}]});

it('projects repeated, zero-width and open-ended events without inventing a solvent region', () => {
  expect(workingIntegrationOffRegions({})).toEqual([]);
  expect(workingIntegrationOffRegions({timed_events: [
    {at_min: 1, integration: 'on'},
    {at_min: 2, integration: 'off'},
    {at_min: 3, integration: 'off', peak_width_s: 15},
    {at_min: 4, integration: 'on'},
    {at_min: 5, integration: 'off'},
    {at_min: 5, integration: 'on'},
    {at_min: 9, integration: 'off'},
  ]})).toEqual([{startMin: 2, endMin: 4}, {startMin: 9, endMin: null}]);
});

it('carries pinned standard and producing integration exclusions, and inherited settings for raw samples, without changing evidence', async () => {
  const standardParameters = off(2, 4), sampleParameters = off(1, 2);
  const signal = {axis: [0, 1, 2, 3, 4, 5], values: [0, 500, 10, 1000, 20, 0], axis_units: 'min', value_units: 'pA'};
  vi.spyOn(standard, 'readWorkingStandard').mockResolvedValue({
    parameters: standardParameters, assignments: [], unavailable: [], label: 'Pinned standard', status: 'reviewed', pins: [],
    source: {target: {recordId: 'MSR-standard'}, analysisRun: {recordId: 'ANR-standard'}},
  } as any);
  const results = vi.spyOn(workflow, 'gcWorkingResult').mockImplementation(async (_ctx, _actor, input) => ({
    recipe: {outputs: {signal: 'signal', peaks: 'peaks'}}, values: {signal}, rows: [],
    analysisRun: {recordId: input.analysisRunId, payload: {parameters: input.analysisRunId === 'ANR-standard' ? standardParameters : sampleParameters}},
    artifacts: {signal: {recordId: 'SIGNAL-' + input.analysisRunId}, peaks: {recordId: 'PEAKS-' + input.analysisRunId}},
  }) as any);
  vi.spyOn(preview, 'readGcAcquisitionTrace').mockResolvedValue({timeMin: signal.axis, signalPa: signal.values, t0Min: 0, tEndMin: 5, nPoints: 6} as any);
  const session = {
    id: 'WKA-view', version: 1, checkpoint: 1,
    configuration: {standardRef: {id: 'STD'}, samples: [
      {id: 'integrated', label: 'Previous integration', source: {measurementId: 'MSR-sample'}, parameters: off(3, 4)},
      {id: 'raw', label: 'Raw sample', source: {folder: {deviceId: 'source', directoryKey: 'RAW.D'}}, parameters: standardParameters},
    ]}, selectedResults: {}, previousResults: {integrated: {measurementId: 'MSR-sample', analysisRunId: 'ANR-sample'}},
  };
  const original = structuredClone(session);
  const evidence = await readWorkingGcEvidence({} as any, 'USR-test', session as any);
  expect(evidence.traces.map(trace => trace.integrationOffRegions)).toEqual([
    [{startMin: 2, endMin: 4}], [{startMin: 1, endMin: 2}], [{startMin: 2, endMin: 4}],
  ]);
  expect(evidence.traces.every(trace => trace.signalPa.includes(1000))).toBe(true);
  expect(evidence.traces[1]?.raw).toBeUndefined();
  expect(evidence.traces[2]?.raw).toBe(true);
  expect(results).toHaveBeenCalledTimes(2);
  expect(session).toEqual(original);
});
