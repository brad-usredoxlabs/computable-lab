import { readFileSync } from 'node:fs';
import { expect, it, vi } from 'vitest';
import { cllChat } from './chat.js';

it('keeps speculative discussion outside the adapter and restricts model proposals to the requested operation', async () => {
  const complete = vi.fn();
  const ai = { model: 'qwen', client: { complete } };
  const proposal = (source: string) =>
    complete.mockResolvedValueOnce({ choices: [{ message: { content: JSON.stringify({ source }) } }] });
  await cllChat('What if we studied conditioned medium?', ai);
  expect(complete).not.toHaveBeenCalled();
  const source = readFileSync(new URL('../../../examples/cll/screening.cll', import.meta.url), 'utf8');
  proposal(source.slice(source.indexOf('DESIGN'), source.indexOf('EXPLAIN')));
  const report = await cllChat('/cll design draft screening', ai);
  expect(report.success).toBe(true);
  expect(report.cllDesign).toMatchObject({
    version: 1,
    applied: false,
    statement: { kind: 'design', name: 'screening' },
  });
  expect(report.cllDesign?.decisions.map((d) => d.field)).toEqual(
    expect.arrayContaining(['source_column', 'target', 'replicates']),
  );
  expect(report.cllDesign?.diagnostics.some((d) => d.slot === 'direction')).toBe(false);
  expect(report.notes?.join(' ')).toContain('screening · medium.label · RPMI');
  expect(report.notes?.join(' ')).toContain('symbolic-requirement');
  expect(complete.mock.calls[0][0].tools).toBeUndefined();
  const insert = 'INSERT INTO material(name,domain) VALUES ("RPMI","media") AS medium;';
  expect(await cllChat('/cll source ' + insert, ai)).not.toHaveProperty('cllDesign');
  proposal(insert);
  expect((await cllChat('/cll design register RPMI', ai)).success).toBe(false);
  expect((await cllChat('/cll source ' + insert, ai)).notes?.join(' ')).toContain('biologist-approval');
  proposal(insert);
  expect((await cllChat('/cll insert register RPMI', ai)).notes?.join(' ')).toContain('biologist-approval');
  proposal('DESIGN check USING read;');
  expect((await cllChat('/cll insert register RPMI', ai)).success).toBe(false);
  expect(complete).toHaveBeenCalledTimes(4);
});

it('asks only actionable decisions, including implicit preview requirements, with stable revision IDs', async () => {
  const src = readFileSync(new URL('../../../examples/cll/screening.cll', import.meta.url), 'utf8');
  const command = '/cll source ' + src.slice(src.indexOf('DESIGN'), src.indexOf('EXPLAIN'));
  const draft = await cllChat(command);
  const requests = draft.clarificationRequests!;
  expect(requests.map((q) => q.cllDecision?.field).sort()).toEqual([
    'factor',
    'milestone',
    'points',
    'replicates',
    'source_column',
    'target',
    'volumeUl',
  ]);
  expect(new Set(requests.map((q) => q.id)).size).toBe(requests.length);
  expect(
    requests.every((q) => q.origin === 'harness' && q.cllDecision?.revision === draft.cllDesign?.revision),
  ).toBe(true);
  expect((await cllChat(command)).clarificationRequests).toEqual(requests);
  const revised = await cllChat(command.replace('DESIGN screening', 'DESIGN changed'));
  expect(revised.clarificationRequests?.[0]?.id).not.toBe(requests[0]?.id);
  expect(
    await cllChat('/cll source DESIGN sample USING read(labware=@assay_plate, mode="alpha");'),
  ).not.toHaveProperty('clarificationRequests');
});

it('binds design card answers deterministically and preserves blockers and original constraints', async () => {
  const { modelProposal, reviseDesign } = await import('./chat.js');
  const src = readFileSync(new URL('../../../examples/cll/screening.cll', import.meta.url), 'utf8');
  const original = src.slice(src.indexOf('DESIGN'), src.indexOf('EXPLAIN')).trim();
  const draft = await modelProposal({ cll: original });
  const values: Record<string, string> = {
    factor: '1:10',
    points: '8',
    volumeUl: '100 µL',
    replicates: '1',
    source_column: '1',
    target: 'assay',
    milestone: 'review',
  };
  const answers = draft.clarificationRequests!.map((q) => ({
    requestId: q.id,
    value: values[q.cllDecision!.field]!,
  }));
  const result = await reviseDesign(draft.cllDesign!, answers.reverse());
  expect(result.cllDesign?.source.startsWith(original)).toBe(true);
  expect(result.cllDesign?.bindings).toHaveLength(7);
  expect(result.cllDesign?.source).toContain('BIND screening.factor = 10;');
  expect(result.cllDesign?.source).toContain('BIND screening.volumeUl = 100[uL];');
  expect(result.cllDesign?.diagnostics.some((d) => d.code === 'CLL_STATE_UNVERIFIED')).toBe(true);
  expect(result.cllDesign?.review.readiness.simulation).toBe(false);
  expect(result.clarificationRequests).toBeUndefined();
  expect(result.cllDesign?.revision).toBe(
    (await reviseDesign(draft.cllDesign!, answers.reverse())).cllDesign?.revision,
  );
  expect((await modelProposal({ cll: result.cllDesign!.source })).success).toBe(false);
});

it('keeps invalid answers open, isolates siblings and rejects stale or injected answers', async () => {
  const { modelProposal, reviseDesign } = await import('./chat.js');
  const draft = await modelProposal({
    cll: 'DESIGN sample USING serial_dilution WITH factor=?scale, points=?count;',
  });
  const answer = (field: string, value: string) => ({
    requestId: draft.clarificationRequests!.find((q) => q.cllDecision!.field === field)!.id,
    value,
  });
  const result = await reviseDesign(draft.cllDesign!, [
    answer('count', '3'),
    answer('scale', '1"10'),
    answer('volumeUl', '3; OPEN plate_layout;'),
  ]);
  expect(result.cllDesign?.bindings.map((b) => b.slot)).toEqual(['count']);
  expect(result.cllDesign?.source).not.toContain('OPEN');
  expect(result.clarificationRequests?.find((q) => q.cllDecision?.field === 'scale')?.prompt).toContain(
    'greater than one',
  );
  await expect(reviseDesign(result.cllDesign!, [answer('scale', '4')])).rejects.toThrow(/current/);
});
