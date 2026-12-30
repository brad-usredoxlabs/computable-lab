import { readFileSync } from 'node:fs';
import Fastify from 'fastify';
import { expect, it, vi } from 'vitest';
import { registerCllRoutes } from './cll.js';
import { recordHarness } from '../../contracts/recordHarness.js';
import type { SourceReadService } from '../../security/SourceReadService.js';
// @ts-expect-error The standalone Pi package is dependency-free JavaScript.
import { client } from '../../../../pi-lab/client.js';

// @ts-expect-error Standalone Pi extension has no TypeScript declarations.
import { queueProposals, proposals, closeProposal, proposalRows } from '../../../../pi-lab/review.js';

it('shares authorized CLL reads and native review with a standalone client', async () => {
  const f = await recordHarness(),
    app = Fastify();
  let actor: string | null = null;
  const entries = new Map([
    ['run', { recordId: 'run', title: 'Test', kind: 'run' }],
    ['graph', { recordId: 'graph', kind: 'event-graph' }],
  ]);
  const ids = new Set(['run']);
  const reads = {
    view: async ({ userId }: { userId: string }) => {
      expect(userId).toBe('USR-CONTRACT');
      return {
        entries,
        ids,
        records: async (keys: string[]) =>
          keys.map((recordId) => {
            expect(ids.has(recordId)).toBe(true);
            return {
              recordId,
              meta: { commitSha: 'rev' },
              payload:
                recordId === 'run'
                  ? { methodEventGraphId: 'graph' }
                  : { events: [], labwares: [], other: 'private' },
            };
          }),
      };
    },
  } as unknown as SourceReadService;
  registerCllRoutes(
    app,
    async () => actor,
    () => undefined,
    { ...f.ctx, sourceReads: reads },
  );
  const post = (name: string, payload: Record<string, unknown>) =>
    app.inject({ method: 'POST', url: '/cll/' + name, payload });
  try {
    const query = 'SELECT r.title FROM records AS r WHERE r.kind = "run";';
    expect((await post('query', { query })).statusCode).toBe(401);
    actor = 'USR-CONTRACT';
    const summary = await post('query', {
      query: 'SELECT r.kind, COUNT(*) FROM records AS r GROUP BY r.kind;',
      format: 'table',
    });
    expect(summary.json()).toMatchObject({ columns: ['kind', 'count'], rows: [['run', '1']] });
    expect((await post('query', { query })).json().rows[0]).toMatchObject({
      recordId: 'run',
      revision: 'rev',
      values: ['Test'],
    });
    expect((await post('query', { query, actor: 'other' })).statusCode).toBe(400);
    expect((await post('query', { query: 'SHOW TYPES; SHOW COMPONENTS;' })).statusCode).toBe(400);
    const plate = () => post('plate-source', { recordId: 'run', revision: 'rev' });
    expect((await plate()).statusCode).toBe(404);
    ids.add('graph');
    expect((await post('plate-source', { recordId: 'run', revision: 'stale' })).statusCode).toBe(404);
    expect((await plate()).json()).toEqual({
      recordId: 'run',
      revision: 'rev',
      graphId: 'graph',
      graphRevision: 'rev',
      graph: { events: [], labwares: [] },
    });
    const source = 'INSERT INTO material(name,domain) VALUES ("Test","media") AS sample RETURNING id,name;';
    const api = await app.listen({ host: '127.0.0.1', port: 0 });
    const lab = client({ api, session: 'fixture' });
    const entries: unknown[] = [];
    const pi = {
      appendEntry: (customType: string, data: unknown) => entries.push({ type: 'custom', customType, data }),
    };
    const ctx = { sessionManager: { getBranch: () => entries } };
    const queue = (source: string) => queueProposals(pi, ctx, lab, { source });
    const nine = [
      ...Array.from(
        { length: 7 },
        (_, i) => `INSERT INTO material(name,domain) VALUES ("α; fixture ${i}","media") AS mat_${i};`,
      ),
      ...Array.from(
        { length: 2 },
        (_, i) => `INSERT INTO measurement(title,assayType) VALUES ("fixture ${i}","other");`,
      ),
    ];
    const receipt = await queue(nine.join(' '));
    expect(receipt).toMatchObject({ applied: false, queued: 9 });
    expect(JSON.stringify(receipt).length).toBeLessThan(2500);
    const batch = [...proposals(ctx, lab).values()];
    expect(batch.map((p) => p.source)).toEqual(nine);
    expect(new Set(batch.map((p) => p.requestKey)).size).toBe(9);
    expect((await lab.prepare(batch[6])).canApprove).toBe(true);
    expect((await lab.prepare(batch[8])).canApprove).toBe(true);
    const fake = 'INSERT INTO experiment(title,studyId) VALUES ("Test","STU-RESOLVE-AT-REVIEW");';
    await expect(queue(nine[0] + fake)).rejects.toThrow(/Cannot resolve studyId/);
    await expect(queue(nine[0] + nine[0])).rejects.toThrow(/Duplicate proposal/);
    expect(proposalRows(ctx, lab)).toHaveLength(9);
    const pair = await queue(
      'INSERT INTO project(title) VALUES ("Linked") AS parent; INSERT INTO experiment(title,studyId) VALUES ("Example",?parent) AS child;',
    );
    const pending = proposals(ctx, lab);
    const [parent, child] = pair.receipts.map((r: { requestKey: string }) => pending.get(r.requestKey));
    expect(child.dependencies.parent).toBe(parent.requestKey);
    await expect(lab.resolveDependencies(child, pending)).rejects.toThrow(/Review dependency/);
    const linked = await lab.prepare(parent);
    const confirmed = await lab.decide(linked.review, 'approve');
    closeProposal(pi, parent, confirmed);
    const resolved = await lab.resolveDependencies(child, proposals(ctx, lab));
    const prepared = await lab.prepare(resolved);
    expect(prepared.writes[0].payload.studyId).toBe(confirmed.recordId);
    expect(await f.ctx.store.list({ kind: 'experiment' })).toHaveLength(0);
    const { report, proposal } = await lab.propose({ source });
    expect(report.diagnostics).toEqual([]);
    expect(proposal.attested).toBe(false);
    const draft = await lab.prepare(proposal);
    expect(draft.canApprove).toBe(true);
    expect(await f.ctx.store.list({ kind: 'material' })).toHaveLength(0);
    const saved = await lab.decide(draft.review, 'approve');
    expect(saved.status).toBe('committed');
    expect(await lab.decide(draft.review, 'approve')).toEqual(saved);
    const kinds = await lab.query({ query: 'SHOW WRITABLE;' });
    expect(kinds.rows[0].targets).toContain('experiment');
    const make = async (source: string) => {
      const { proposal } = await lab.propose({ source });
      const { review } = await lab.prepare(proposal);
      return lab.decide(review, 'approve');
    };
    const doc = readFileSync(
      new URL('../../../../specifications/computable-lab-language.md', import.meta.url),
      'utf8',
    );
    const example = doc.match(
      /INSERT INTO claim\(statement,subject,predicate,object,ontologySource\)[^;]*;/,
    )?.[0];
    expect(example).toBeTruthy();
    const description = await lab.query({ query: 'DESCRIBE KIND claim;' });
    expect(description.rows[0].write.jsonExamples.subject).toMatchObject({ kind: 'ontology' });
    const iri = 'http://purl.obolibrary.org/obo/';
    const term = iri + 'CHEBI_3750',
      role = iri + 'CHEBI_70782';
    const originalFetch = globalThis.fetch;
    const mock = vi.spyOn(globalThis, 'fetch').mockImplementation((input, init) =>
      String(input).startsWith('https://www.ebi.ac.uk/ols4/')
        ? Promise.resolve(
            Response.json({
              nodes: [
                { iri: term, label: 'clofibrate' },
                { iri: role, label: 'PPARalpha agonist' },
              ],
              edges: [{ source: term, target: role, uri: iri + 'RO_0000087', label: 'has role' }],
            }),
          )
        : originalFetch(input, init),
    );
    const graph = await lab
      .query({ query: 'DESCRIBE ONTOLOGY @"CHEBI:3750";' })
      .finally(() => mock.mockRestore());
    const row = graph.rows.find((r: { registeredPredicate: boolean }) => r.registeredPredicate);
    const fields = ['subject', 'predicate', 'object', 'ontologySource'];
    const values = fields.map((key) => JSON.stringify(JSON.stringify(row[key])));
    const fromGraph = await lab.propose({
      source:
        'INSERT INTO claim(statement,' +
        fields.join(',') +
        ') VALUES ("Role from graph",' +
        values.join(',') +
        ');',
    });
    expect((await lab.prepare(fromGraph.proposal)).canApprove).toBe(true);
    const savedClaim = await make(example!);
    expect((await f.ctx.store.get(savedClaim.recordId))?.payload).toMatchObject({
      subject: { id: 'CHEBI:3750' },
      predicate: { id: 'RO:0000087' },
      object: { id: 'CHEBI:70782' },
    });
    const predicates = await lab.query({ query: 'SHOW PREDICATES;' });
    expect(predicates.rows).toContainEqual(expect.objectContaining({ id: 'RO:0000087', label: 'has role' }));
    const project = await make('INSERT INTO project(title) VALUES ("Test");');
    const experiment = await make(
      'INSERT INTO experiment(title, projectId) VALUES ("Trial", "' + project.recordId + '");',
    );
    const current = await lab.query({ query: 'SHOW HISTORY OF @"' + experiment.recordId + '";' });
    expect(current.current.studyId).toBe(project.recordId);
    const edited = await make(
      'UPDATE experiment @"' +
        experiment.recordId +
        '" EXPECT REVISION "' +
        current.revision +
        '" SET title = "Edited" RETURNING title;',
    );
    expect(edited.returning.title).toBe('Edited');
  } finally {
    await app.close();
    await f.close();
  }
}, 60000);
