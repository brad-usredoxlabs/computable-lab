import { it, expect, vi, afterEach } from 'vitest';
import { readFileSync } from 'node:fs';
import { createResolveSpine } from '../resolve/ResolveSpine.js';
import * as pipeline from '../compiler/scientistIntent/compileScientistIntent.js';
import { compilePreview, checkPreview, diffPreviews, type PreviewHost } from './bridge.js';
import { resolutionContext, resolveSource } from '../../scripts/cll-resolution.mjs';

const context = resolutionContext({ fixture: true });
const host: PreviewHost = {
  compilerRevision: 'fixture-1',
  current: async () => true,
  deps: {
    spine: createResolveSpine({}),
    searchLabwareByHint: async (hint) => [{ recordId: hint, title: hint }],
  },
};
const reader = 'DESIGN sample USING read(labware=@assay_plate, mode="alpha");';
const pattern =
  'DESIGN sample USING serial_dilution ON @assay_plate WITH factor=2, points=3, replicates=1, volumeUl=50 [uL];';
const preview = (source: string, h = host) => compilePreview(resolveSource(source, context), 'sample', h);
const original = pipeline.compileScientistIntent;
afterEach(() => vi.restoreAllMocks());

it('retains the whole screening objective and bars every unsupported constraint before compilation', async () => {
  const source = readFileSync(new URL('../../../examples/cll/screening.cll', import.meta.url), 'utf8');
  const compile = vi.spyOn(pipeline, 'compileScientistIntent');
  const r = await compilePreview(resolveSource(source, context), 'screening', host);
  expect(compile).not.toHaveBeenCalled();
  expect(r.complete).toBe(false);
  expect(r).not.toHaveProperty('artifact');
  const fields = r.plan.blockers.map((i) => i.field);
  expect(fields).toEqual(
    expect.arrayContaining([
      'direction',
      'environment',
      'instrument',
      'operator',
      'source',
      'medium',
      'requirement.0',
      'milestone',
      'factor',
      'points',
      'source_column',
      'target',
    ]),
  );
  expect(fields.filter((f) => f === 'target')).toHaveLength(1);
  expect(r.plan.steps[0]!.inputs).toHaveLength(8);
  expect(r.plan.action).toBeNull();
});
it('uses the real pipeline and traces the resolved binding and every generated child', async () => {
  const r = await preview(
    pattern.replace('@assay_plate', '?destination') + ' BIND sample.destination=@assay_plate;',
  );
  if (!r.complete) throw new Error(r.code);
  expect(r.artifact.events).toHaveLength(6);
  expect(r.applied).toBe(false);
  expect(r.reviewRequired).toBe(true);
  expect(r.artifact.trace.map((t) => t.eventId)).toEqual(r.artifact.events.map((e) => e.eventId));
  for (const t of r.artifact.trace) {
    expect(t.obligations).toEqual(r.plan.obligations.map((o) => o.id));
    expect(t.obligations).toContain('sample.answer.destination');
  }
  expect(await checkPreview(r.artifact, r.artifact.revision, host)).toBe('current');
});
it.each([
  ['empty', 'CLL_EMPTY_PREVIEW'],
  ['lost', 'CLL_FIELD_LOSS'],
  ['duplicate', 'CLL_INVALID_GRAPH'],
  ['gap', 'CLL_COMPILER_BLOCKED'],
  ['truncated', 'CLL_FIELD_LOSS'],
  ['disconnected', 'CLL_FIELD_LOSS'],
  ['wrong-plate', 'CLL_REFERENCE_MISMATCH'],
])('bars a nominally successful compiler result with %s output', async (mode, code) => {
  vi.spyOn(pipeline, 'compileScientistIntent').mockImplementationOnce(async (...args) => {
    const result = await original(...args);
    const { events, resolvedLabwares } = result.terminalArtifacts;
    if (mode === 'empty') events.length = 0;
    if (mode === 'lost') delete events[1]!.details.volumeUl;
    if (mode === 'duplicate') events[1]!.eventId = events[0]!.eventId;
    if (mode === 'gap') result.outcome = 'gap';
    if (mode === 'truncated') events.pop();
    if (mode === 'disconnected') events[1]!.details.well = 'Z99';
    if (mode === 'wrong-plate') resolvedLabwares![0]!.recordId = 'other';
    return result;
  });
  const r = await preview(pattern);
  expect(r).toMatchObject({ complete: false, applied: false, code });
  expect(r).not.toHaveProperty('artifact');
});
it('stops stale delivery both before and after the compiler', async () => {
  const spy = vi.spyOn(pipeline, 'compileScientistIntent');
  const current = vi.fn().mockResolvedValue(false);
  expect(await preview(reader, { ...host, current })).toMatchObject({ code: 'CLL_STALE' });
  expect(spy).not.toHaveBeenCalled();
  current.mockResolvedValueOnce(true);
  expect(await preview(reader, { ...host, current })).toMatchObject({ code: 'CLL_STALE' });
  expect(spy).toHaveBeenCalledTimes(1);
});
it('distinguishes regenerated content from transient IDs and detects overrides', async () => {
  const first = await preview(reader),
    again = await preview(reader),
    changed = await preview(reader.replace('alpha', 'beta'));
  if (!first.complete || !again.complete || !changed.complete) throw new Error('expected complete preview');
  const a = first.artifact,
    b = changed.artifact;
  expect(diffPreviews(a, again.artifact)).toEqual({ conflict: false, inputs: [], changed: [] });
  expect(diffPreviews(a, b)).toEqual({ conflict: false, inputs: ['mode'], changed: [0] });
  expect(await checkPreview(a, a.revision, { ...host, compilerRevision: 'updated' })).toBe('CLL_STALE');
  const expected = a.revision;
  a.events[0]!.details.mode = 'edited';
  expect(await checkPreview(a, expected, host)).toBe('CLL_OVERRIDE_CONFLICT');
  expect(diffPreviews(a, b)).toEqual({ conflict: true });
});

it('keeps insert plans out of graph reads and event compilation', async () => {
  const { readGraphCll } = await import('./graphRead.js');
  const { parseCll } = await import('./index.js');
  const execute = vi.fn();
  const insert = 'INSERT INTO material(name,domain) VALUES ("Label","media") AS sample;';
  const compile = vi.spyOn(pipeline, 'compileScientistIntent');
  const result = await preview(insert);
  expect(result.complete).toBe(false);
  expect(compile).not.toHaveBeenCalled();
  await expect(
    readGraphCll(
      parseCll('SELECT x.name FROM material AS x; ' + insert),
      {
        project: 'fixture',
        tables: [{ name: 'material', kind: 'material', fields: { name: 'text' } }],
        relations: [],
        units: {},
      },
      execute,
    ),
  ).rejects.toMatchObject({ code: 'CLL_UNSUPPORTED' });
  expect(execute).not.toHaveBeenCalled();
});
