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
  expect(report.cllDesign).toMatchObject({ version:1, applied:false, statement:{kind:'design',name:'screening'} });
  expect(report.cllDesign?.decisions.map(d=>d.field)).toEqual(expect.arrayContaining(['source_column','target','replicates']));
  expect(report.cllDesign?.diagnostics.some(d=>d.slot==='direction')).toBe(true);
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
  expect(requests.map(q=>q.cllDecision?.field).sort()).toEqual(
    ['factor','milestone','points','replicates','source_column','target','volumeUl']);
  expect(new Set(requests.map(q=>q.id)).size).toBe(requests.length);
  expect(requests.every(q=>q.origin==='harness' && q.cllDecision?.revision===draft.cllDesign?.revision)).toBe(true);
  expect((await cllChat(command)).clarificationRequests).toEqual(requests);
  const revised = await cllChat(command.replace('DESIGN screening','DESIGN changed'));
  expect(revised.clarificationRequests?.[0]?.id).not.toBe(requests[0]?.id);
  expect(await cllChat('/cll source DESIGN sample USING read(labware=@assay_plate, mode="alpha");')).not.toHaveProperty('clarificationRequests');
});
