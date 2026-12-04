import Fastify from 'fastify';
import { expect } from 'vitest';
import type { AppContext } from '../../../src/server.js';
import type { SourcePin } from '../../../src/provenance/types.js';
import { create } from '../../../src/contracts/recordHarness.js';
import { registerKnowledgeLoop } from '../../../src/api/routes/knowledge-loop.js';
import { LocalIdentityService } from '../../../src/security/LocalIdentityService.js';
import { KnowledgeRecords } from '../../../src/knowledge/KnowledgeRecords.js';
import { selectPaperText } from '../../../src/knowledge/paper/PaperEvidence.js';
import { contentHash, object, token } from '../../../src/revisions/RecordRevisionService.js';
import { createRunWorkspaceHandlers } from '../../../src/api/handlers/RunWorkspaceHandlers.js';
import { createRecordHandlers } from '../../../src/api/handlers/RecordHandlers.js';
import { createAnalysisHandlers } from '../../../src/api/handlers/AnalysisHandlers.js';
import { retrievalFixture } from '../../../src/test-support/retrievalFixture.js';
import { nativeSourceTools } from '../../../src/retrieval/SourceTools.js';
import { ActionProvenanceService } from '../../../src/provenance/ActionProvenanceService.js';
import { join } from 'node:path';

export async function experimentLoop(ctx: AppContext, root: string, reference: SourcePin) {
  const owner = 'USR-CONTRACT',
    other = 'USR-OTHER';
  ctx.localIdentityService = new LocalIdentityService(ctx.store);
  ctx.actionProvenance = new ActionProvenanceService(ctx, join(root, 'loop-history'));
  const retrieval = await retrievalFixture(ctx, root),
    app = Fastify();
  registerKnowledgeLoop(app, ctx);
  const records = createRecordHandlers(ctx.store, undefined, undefined, undefined, undefined, undefined, {
    identityService: ctx.localIdentityService,
    authorizationService: ctx.authorizationService,
  });
  app.post('/records', records.createRecord);
  app.get('/runs/:id/workspace', createRunWorkspaceHandlers(ctx).getRunWorkspace);
  const analyses = createAnalysisHandlers(ctx);
  app.get('/analysis-runs/:id', analyses.getRun);
  app.get('/analysis-runs', analyses.listRuns);
  app.get('/analysis-artifacts/:id/content', analyses.getArtifactContent);
  const call = (method: 'GET' | 'POST', url: string, body?: unknown, user = owner) =>
    app.inject({ method, url, headers: { 'x-user-id': user }, ...(body ? { payload: body as object } : {}) });
  const post = async (url: string, body: unknown) => {
    const res = await call('POST', '/knowledge/' + url, body);
    expect(res.statusCode, res.body).toBe(200);
    return res.json();
  };
  try {
    const owned = async (kind: string, fields: Record<string, unknown>) => {
      const r = await create(ctx, kind, { kind, ...fields });
      await ctx.authorizationService.ensureOwnerPolicy(r, owner, undefined, 'creator-private');
      return r;
    };
    const run = 'RUN-LOOP',
      claim = { kind: 'record', type: 'claim', id: 'CLM-SHARE' };
    await owned('run', { recordId: run, status: 'planned', title: 'Fixture comparison' });
    await owned('mechanism-model', {
      id: 'MECH-LOOP',
      title: 'Illustrative lipid response',
      nodes: [
        { id: 'exposure', kind: 'perturbation' },
        { id: 'share', kind: 'endpoint' },
      ],
      edges: [{ id: 'endpoint', subject: 'exposure', object: 'share', claim_ref: claim }],
    });
    const specimen = 'male Swiss-Webster mouse',
      intervention = 'Fixture treatment',
      comparator = 'Fixture control';
    await owned('source-experiment', {
      id: 'EXP-FIXTURE',
      title: 'Independent synthetic comparison',
      experimentalUnit: specimen,
      specimen,
      groups: { treated: { description: intervention, n: 5 }, control: { description: comparator, n: 5 } },
    });
    const criterion = {
      run,
      mechanism: 'MECH-LOOP',
      assertion: 'ASN-SHARE',
      observation: reference.id,
      expected: 'above',
      threshold: 1,
      readout: 'MUFA share fold',
      intervention,
      comparator,
      timepoint: 'day five',
      specimen,
      requestId: 'whole',
    };
    const whole = await post('predictions', criterion),
      edge = await post('predictions', { ...criterion, edgeId: 'endpoint', requestId: 'edge' });
    expect(await post('predictions', criterion)).toEqual(whole);
    const immutable = (await ctx.store.get(whole.id))!;
    expect(
      (
        await ctx.store.update({
          envelope: { ...immutable, payload: { ...object(immutable.payload), threshold: 0.5 } },
          expectedSha: token(immutable)!,
        })
      ).success,
    ).toBe(false);
    const measure = object((await ctx.store.get('MEASURE-SHARE'))!.payload);
    await owned('measurement-definition', {
      ...measure,
      id: 'MEASURE-16',
      coverage: '16 selected fatty acids',
      denominatorRule: '16 selected fatty acids',
    });
    const createMeasurement = async (id: string, value: number, unit = 'fold') => {
      const payload = {
        kind: 'measurement',
        recordId: id,
        title: 'Labeled fixture ' + id,
        assayType: 'other',
        sourceRunRef: { kind: 'record', type: 'run', id: run },
        data: [{ well: 'comparison', metric: criterion.readout, value, unit }],
      };
      const res = await call('POST', '/records', {
        schemaId: 'https://computable-lab.com/schema/computable-lab/measurement.schema.yaml',
        payload,
      });
      expect(res.statusCode, res.body).toBe(201);
    };
    const measurement = 'MSR-FIXTURE';
    await createMeasurement(measurement, 0.72);
    const details = {
      definition: 'MEASURE-SHARE',
      experiment: 'EXP-FIXTURE',
      row: 0,
      rowUnit: 'comparison',
      interventionGroup: 'treated',
      comparatorGroup: 'control',
      timepoint: criterion.timepoint,
      specimen,
      qc: 'passed',
      measuredAt: new Date().toISOString(),
      uncertainty: 'unreported',
      significance: 'unknown',
    };
    const assessment = await post('results', { run, measurement, details, prediction: whole.id });
    expect(object((await ctx.store.get(assessment.evidence.id))!.payload)).toMatchObject({
      assessment: 'refutes',
      predictionAssessment: { target: 'mechanism', prediction: whole },
    });
    const edgeAssessment = await post('results', { run, measurement, details, prediction: edge.id });
    expect(object((await ctx.store.get(edgeAssessment.evidence.id))!.payload)).toMatchObject({
      predictionAssessment: { edgeId: 'endpoint', target: 'edge' },
    });
    await createMeasurement('MSR-QC', 1.5);
    const failed = await post('results', {
      run,
      measurement: 'MSR-QC',
      details: { ...details, qc: 'failed' },
      prediction: edge.id,
    });
    expect(object((await ctx.store.get(failed.evidence.id))!.payload)).toMatchObject({
      assessment: 'inconclusive',
    });
    await createMeasurement('MSR-16', 1.7);
    const mismatch = await post('results', {
      run,
      measurement: 'MSR-16',
      details: { ...details, definition: 'MEASURE-16' },
    });
    const late = await post('predictions', { ...criterion, requestId: 'retrospective' });
    expect(
      (
        await call('POST', '/knowledge/results', {
          run,
          measurement,
          details: { ...details, measuredAt: new Date().toISOString() },
          prediction: late.id,
        })
      ).statusCode,
    ).toBe(422);
    const observations = [
      reference.id,
      assessment.observation.id,
      mismatch.observation.id,
      failed.observation.id,
    ];
    const selection = { profile: 'comparison', reference: reference.id, observations };
    const snapshot = await post('datasets', selection);
    expect(await post('datasets', selection)).toEqual(snapshot);
    const url = '/knowledge/datasets/' + snapshot.artifact.id;
    const replay = await call('GET', url);
    expect(replay.statusCode, replay.body).toBe(200);
    const table = replay.json();
    expect(table.rows.map((x: { value: number }) => x.value).sort()).toEqual([0.72, 3.1 / 1.3].sort());
    expect(new Set(table.rows.map((x: { splitKey: string }) => x.splitKey)).size).toBe(2);
    expect(table.exclusions).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ reasons: expect.arrayContaining(['coverage', 'denominatorRule']) }),
        expect.objectContaining({ reasons: expect.arrayContaining(['qc:failed']) }),
      ]),
    );
    expect(
      table.rows
        .find((row: { observation: SourcePin }) => row.observation.id === reference.id)
        .lineage.map((p: SourcePin) => p.id),
    ).toEqual(expect.arrayContaining(['OBS-MUFA', 'OBS-FA', 'PAPER-1']));
    const animal = await post('datasets', { ...selection, profile: 'individual' });
    const perAnimal = (await call('GET', '/knowledge/datasets/' + animal.artifact.id)).json();
    expect(perAnimal.rows).toEqual([]);
    expect(perAnimal.exclusions[0].reasons).toContain('rowUnit');
    await owned('measurement-definition', {
      ...measure,
      id: 'MEASURE-INDIVIDUAL',
      aggregation: 'per-animal fraction',
      aggregationLevel: 'individual',
    });
    await createMeasurement('MSR-INDIVIDUAL', 0.28, 'fraction');
    const individual = await post('results', {
      run,
      measurement: 'MSR-INDIVIDUAL',
      details: {
        ...details,
        definition: 'MEASURE-INDIVIDUAL',
        rowUnit: 'biological-unit',
        biologicalUnitId: 'animal-1',
        biologicalGroup: 'treated',
      },
    });
    const individualSnapshot = await post('datasets', {
      profile: 'individual',
      reference: reference.id,
      observations: [reference.id, individual.observation.id],
    });
    const individualTable = (
      await call('GET', '/knowledge/datasets/' + individualSnapshot.artifact.id)
    ).json();
    expect(individualTable.rows).toHaveLength(1);
    expect(individualTable.rows[0]).toMatchObject({
      value: 0.28,
      biologicalUnitId: 'animal-1',
      biologicalGroup: 'treated',
      splitKey: 'EXP-FIXTURE',
    });
    expect(individualTable.exclusions[0].observation.id).toBe(reference.id);
    // Synthetic extracted source tests the reporting conventions independently of the paper result.
    const states = [
      ['–', 'no_reported_change'],
      ['ND', 'not_detected'],
      ['NA', 'not_analyzed'],
    ] as const;
    const pages = [{ pageNumber: 1, text: states.map(([symbol]) => symbol).join('\n') }];
    const source = await owned('paper-source', {
      id: 'PAPER-SYMBOLS',
      title: 'Synthetic reporting-convention fixture',
      pdfSha256: contentHash(pages),
      extractor: 'synthetic test fixture',
      extractedText: pages,
    });
    const recordsForOwner = new KnowledgeRecords(ctx, owner);
    const sourcePin = await recordsForOwner.capture(source);
    const ref = object((await ctx.store.get(reference.id))!.payload);
    const missing = [];
    for (const [i, [symbol, state]] of states.entries()) {
      const cell = selectPaperText(pages, {
        label: 'Fixture cell',
        page: 1,
        firstLine: i + 1,
        lastLine: i + 1,
        startColumn: 0,
        endColumn: symbol.length,
      });
      const row = await owned('paper-observation', {
        id: 'OBS-SYMBOL-' + i,
        origin: 'reported',
        experiment: ref.experiment,
        measurement: ref.measurement,
        comparison: ref.comparison,
        unit: 'fold',
        uncertainty: 'unreported',
        significance: 'unknown',
        reported: { state, symbol, cell, source: sourcePin },
      });
      missing.push(row.recordId);
    }
    const missingSnapshot = await post('datasets', { ...selection, observations: missing });
    const missingTable = (await call('GET', '/knowledge/datasets/' + missingSnapshot.artifact.id)).json();
    expect(missingTable.rows).toEqual([]);
    expect(
      missingTable.exclusions.map((x: { symbol: string; state: string }) => [x.symbol, x.state]),
    ).toEqual(states);
    const exported = await call('POST', url + '/export', { requestId: 'download' });
    expect(exported.json()).toEqual(table);
    expect(exported.headers['x-export-receipt']).toBeTruthy();
    await retrieval.refresh();
    const history = (await call('GET', '/knowledge/runs/' + run + '?mechanism=MECH-LOOP')).json();
    expect(history.assessments).toHaveLength(3);
    expect((await call('GET', '/knowledge/mechanisms/MECH-LOOP')).json()).toEqual(history);
    expect((await ctx.store.get('ASN-SHARE'))!.payload).toMatchObject({ claim_ref: claim });
    const query = (await nativeSourceTools(ctx, owner, ['lab.query'], async () => {})!.execute('lab_query', {
      queryVersion: 2,
      text: 'Find observations about MUFA',
      execute: true,
    })) as any;
    expect(query.status, JSON.stringify(query)).toBe('ready');
    expect(query.result.rows.map((r: any) => r.values.observation.value.id)).toEqual(
      expect.arrayContaining(observations),
    );
    if (process.env.PAPER_BROWSER === '1') {
      const { browserLoop } = await import('./verifyExperimentBrowser.js');
      await browserLoop(
        app,
        root,
        criterion,
        reference.id,
        observations,
        () => createMeasurement('MSR-BROWSER', 0.8),
        retrieval.refresh,
      );
    }
    await createMeasurement('MSR-LATER', 1.1);
    const later = await post('results', { run, measurement: 'MSR-LATER', details });
    const next = await post('datasets', {
      ...selection,
      observations: [...observations, later.observation.id],
    });
    expect(next.run.id).not.toEqual(snapshot.run.id);
    expect((await call('GET', url)).json()).toEqual(table);
    expect((await call('GET', url, undefined, other)).statusCode).toBe(404);
    // Simulate a previously authorized collaborator and revoke only the raw measurement.
    const policies = await ctx.store.list({ kind: 'access-policy' });
    const grant = { principalType: 'user', principalId: other, role: 'viewer' };
    for (const acl of policies) {
      const p = object(acl.payload);
      if (p.ownerUserId !== owner) continue;
      expect(
        (
          await ctx.store.update({
            envelope: { ...acl, payload: { ...p, grants: [grant] } },
            expectedSha: token(acl)!,
          })
        ).success,
      ).toBe(true);
    }
    await retrieval.refresh();
    expect((await call('GET', url, undefined, other)).statusCode).toBe(200);
    const acl = (await ctx.authorizationService.findPolicyForRecord(measurement))!;
    expect(
      (
        await ctx.store.update({
          envelope: { ...acl, payload: { ...object(acl.payload), grants: [] } },
          expectedSha: token(acl)!,
        })
      ).success,
    ).toBe(true);
    await retrieval.refresh();
    for (const endpoint of [
      url,
      '/analysis-runs/' + snapshot.run.id,
      '/analysis-artifacts/' + snapshot.artifact.id + '/content',
    ])
      expect((await call('GET', endpoint, undefined, other)).statusCode, endpoint).toBe(404);
    expect((await call('POST', url + '/export', { requestId: 'after-revocation' }, other)).statusCode).toBe(
      404,
    );
    const workspace = await call('GET', '/runs/' + run + '/workspace', undefined, other);
    expect(workspace.statusCode, workspace.body).toBe(200);
    expect(workspace.json().measurements.map((x: { recordId: string }) => x.recordId)).not.toContain(
      measurement,
    );
    const view = await ctx.sourceReads!.view({ userId: other });
    expect(view.ids.has(snapshot.artifact.revisionRef.id)).toBe(false);
  } finally {
    await app.close();
    await retrieval.close();
  }
}
