import { it, expect } from 'vitest';
import { chatRead } from './chatRead.js';
import type { ReadView } from '../security/SourceReadService.js';
const ref = (id: string) => ({ kind: 'record', id });
const term = (id: string, label: string) => ({ kind: 'ontology', id, label });
const subject = term('CHEBI:3750', 'clofibrate');
const receptor = term('TEST:1', 'PPAR alpha');
const claim = {
  kind: 'claim',
  subject,
  predicate: term('RO:0000087', 'has role'),
  object: term('CHEBI:70782', 'PPARα agonist'),
};
const data: Record<string, Record<string, unknown>> = {
  m: {
    kind: 'material',
    name: 'Clofibrate',
    ontology_links: [{ role: 'identity', ref: subject }],
    activities: [{ relation: 'agonist-of', term: receptor }],
  },
  c: claim,
  local: { ...claim, subject: ref('m'), predicate: term('CL:agonist_of', 'agonist of'), object: receptor },
  retracted: { ...claim, status: 'retracted' },
  hidden: claim,
  a: { kind: 'assertion', claim_ref: ref('c'), scope: 'global' },
  e: { kind: 'evidence', refutes: [ref('a')], sources: [{ ref: ref('hidden') }] },
  s: {
    kind: 'material-spec',
    name: 'Spec',
    material_ref: ref('m'),
    formulation: { composition: [{ component_ref: ref('m'), role: 'solute' }] },
  },
  i: { kind: 'material-instance', name: 'Instance', material_spec_ref: ref('s') },
  d: {
    kind: 'material-derivation',
    name: 'Origin',
    derivation_type: 'other',
    inputs: [ref('m')],
    outputs: [ref('i')],
  },
};
const ids = new Set(Object.keys(data).filter((k) => k !== 'hidden'));
const view = {
  ids,
  entries: new Map(Object.entries(data).map(([id, r]) => [id, { kind: r.kind }])),
  records: async (keys: string[]) =>
    keys.map((recordId) => ({ recordId, payload: data[recordId], meta: { contentSha: recordId + '-rev' } })),
} as unknown as ReadView;
const read = (q: string) =>
  chatRead(
    q,
    100,
    async () => view,
    async (sources) => {
      expect(sources.map((r) => r.recordId)).not.toContain('hidden');
    },
  );
it('discovers assertions and evidence by exact identity or reviewed role mapping', async () => {
  for (const q of ['@"m"', '@"CHEBI:3750"', '"PPARα"']) {
    const r = await read('SHOW KNOWLEDGE FOR ' + q + ';');
    expect(r.error).toBeUndefined();
    expect(r.rows).toHaveLength(3);
    expect(r.rows).toContainEqual(
      expect.objectContaining({
        recordId: 'c',
        mapping: { predicate: 'CL:agonist_of', targetKey: 'ppara' },
        assertions: [expect.objectContaining({ recordId: 'a' })],
        evidence: [expect.objectContaining({ recordId: 'e' })],
      }),
    );
    expect(JSON.stringify(r)).not.toContain('hidden');
  }
  expect((await read('SHOW PREDICATES;')).rows).toContainEqual(expect.objectContaining({ id: 'RO:0000087' }));
});
it('follows an output to its derivation, keeping missing facts explicit', async () => {
  expect(await read('SHOW LINEAGE OF @"i";')).toMatchObject({
    rows: [{ id: 'i', history: { id: 'd', history: { inputs: [{ id: 'm' }] } } }],
    hint: { gaps: expect.arrayContaining(['unknown-execution']) },
  });
  expect(await read('SHOW COMPOSITION OF @"i";')).toMatchObject({
    rows: [{ basis: 'specified', subject: { id: 's' } }],
    hint: { gaps: expect.arrayContaining(['unmeasured-composition']) },
  });
});
