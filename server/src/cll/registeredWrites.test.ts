import { it, expect, afterEach, vi } from 'vitest';
import { randomUUID } from 'node:crypto';
import { recordHarness } from '../contracts/recordHarness.js';
import { resolvePiSelection } from '../agent-runtime/PiSelection.js';
import { InsertReviewService } from '../agent-runtime/InsertReviewService.js';
import { author, installedContext } from './author.js';
const actor = 'USR-CONTRACT';
let h: Awaited<ReturnType<typeof recordHarness>>;
afterEach(async () => {
  vi.restoreAllMocks();
  await h?.close();
});
const context = installedContext(false);
async function setup() {
  h = await recordHarness();
  const service = new InsertReviewService(h.ctx, actor, async () => actor);
  async function review(source: string, attested = false) {
    const report = await author({ kind: 'source', source }, context, () => undefined);
    return service.prepare({
      source,
      revision: report.document.revision,
      attested,
      requestKey: randomUUID(),
    });
  }
  const save = async (r: Awaited<ReturnType<typeof review>>) => {
    const result = await service.decide({ ...r.review, decision: 'approve' });
    expect(result).toMatchObject({ status: 'committed', recordId: r.writes[0]!.recordId });
    return r.writes[0]!.recordId;
  };
  return { service, review, save };
}
it('reviews project, experiment and run links and guards updates by revision and permission', async () => {
  const { service, review, save } = await setup();
  const p = await save(
    await review('INSERT INTO project(title) VALUES ("Test project") RETURNING recordId;'),
  );
  expect(await resolvePiSelection(h.ctx, actor, {kind:'study',recordId:p})).toMatchObject({ label:'Test project' });
  const source =
    'INSERT INTO experiment(title,studyId,scientificQuestion) VALUES ("Trial","' +
    p +
    '","Is this repeatable?");';
  const e = await review(source);
  expect(e.dependencies).toHaveProperty(p);
  const id = e.writes[0]!.recordId;
  expect(await h.ctx.store.get(id)).toBeFalsy();
  const acl = vi.spyOn(h.ctx.authorizationService, 'canAccess').mockResolvedValue(false);
  await expect(service.decide({ ...e.review, decision: 'approve' })).rejects.toThrow();
  acl.mockRestore();
  await save(e);
  const child = 'INSERT INTO run(title,experimentId) VALUES ("One",?parent) AS child;';
  const pending = await author({ kind: 'source', source: child }, context, () => undefined);
  expect(pending.diagnostics).toMatchObject([{ code: 'CLL_DECISION', slot: 'parent' }]);
  const bound = await author(
    {
      kind: 'bind',
      source: child,
      revision: pending.document.revision,
      objective: 'child',
      slot: 'parent',
      value: JSON.stringify(id),
    },
    context,
    () => undefined,
  );
  const run = await review(bound.document.source);
  expect(run.writes[0]?.payload).toMatchObject({ status: 'planned', experimentId: id, studyId: p });
  expect(run.dependencies).toHaveProperty(p);
  const runId = await save(run);
  for (const [type, record] of [
    ['project', p],
    ['run', runId],
  ]) {
    const { revision } = await service.history({ source: `SHOW HISTORY OF @"${record}";` });
    await save(
      await review(
        `UPDATE ${type} @"${record}" EXPECT REVISION "${revision}" SET title = "Edited" RETURNING title;`,
      ),
    );
    expect((await h.ctx.store.get(record!))?.payload).toMatchObject({ title: 'Edited' });
  }
  const history = await service.history({ source: 'SHOW HISTORY OF @"' + id + '";' });
  const edit =
    'UPDATE experiment @"' + id + '" EXPECT REVISION "' + history.revision + '" SET title = "Revised";';
  await save(await review(edit));
  expect((await h.ctx.store.get(id))?.payload).toMatchObject({
    title: 'Revised',
    studyId: p,
    scientificQuestion: 'Is this repeatable?',
  });
  await expect(review(edit)).rejects.toThrow();
  await expect(review(source.replace(p, 'STU-missing'))).rejects.toThrow();
  await expect(review(edit.replace('title', 'studyId'))).rejects.toThrow();
  await expect(review(edit.replace('title', 'createdBy'))).rejects.toThrow();
}, 90000);
it('round trips public writable declarations through the shared review path', async () => {
  const { service, review, save } = await setup();
  const material = await save(await review('INSERT INTO material(name,domain) VALUES ("Fixture","media");'));
  const samples: Record<string, Record<string, string>> = {
    claim: { statement: 'Test claim', paperStatement: 'true' },
    assertion: { statement: 'Review draft', scope: 'global' },
    measurement: { title: 'Test', assayType: 'other' },
    labware: { name: 'Test', labwareType: 'other' },
    material_instance: { name: 'Test', material_ref: material },
    aliquot: { name: 'Test' },
    material_lot: { lot_number: 'Fixture', material_ref: material },
    vendor_product: { name: 'Test', vendor: 'Test', catalog_number: '123', material_ref: material },
    protocol: {
      title: 'Draft',
      steps: JSON.stringify([
        {
          stepId: 'a',
          label: 'Example',
          ordinal: 1,
          kind: 'other',
          intent: { semanticVerb: { canonical: 'prepare' } },
        },
      ]),
    },
  };
  expect([...context.creations!.keys()].sort()).toEqual(
    [...Object.keys(samples), 'evidence', 'study', 'experiment', 'run', 'equipment', 'material'].sort(),
  );
  const errors: string[] = [];
  for (const [type, fields] of Object.entries(samples)) {
    const contract = context.creations!.get(type);
    try {
      const src =
        'INSERT INTO ' +
        type +
        '(' +
        Object.keys(fields).join(',') +
        ') VALUES (' +
        Object.values(fields)
          .map((x) => JSON.stringify(x))
          .join(',') +
        ');';
      const id = await save(await review(src, contract!.physical));
      if (type === 'material_instance') samples.aliquot!.parent_material_instance_ref = id;
      const { revision } = await service.history({ source: 'SHOW HISTORY OF @"' + id + '";' });
      await save(
        await review(
          'UPDATE ' +
            type +
            ' @"' +
            id +
            '" EXPECT REVISION "' +
            revision +
            '" SET ' +
            Object.keys(fields)[0] +
            ' = "Updated";',
        ),
      );
    } catch (err) {
      errors.push(type + ': ' + String(err));
    }
  }
  expect(errors).toEqual([]);
}, 150000);
it('rejects incorrect claim constants and malformed nested protocol steps before review', async () => {
  const check = (source: string) => author({ kind: 'source', source }, context, () => undefined);
  await expect(check('INSERT INTO claim(statement,paperStatement) VALUES ("test","{}");')).rejects.toThrow(
    /must equal true/,
  );
  await expect(check('INSERT INTO protocol(title,steps) VALUES ("test","[{}]");')).rejects.toThrow(/steps/);
  await expect(
    check('INSERT INTO claim(statement,paperStatement) VALUES ("test",?flag) AS x; BIND x.flag = "false";'),
  ).rejects.toThrow(/must equal true/);
});
