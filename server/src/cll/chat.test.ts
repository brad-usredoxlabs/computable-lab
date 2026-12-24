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
