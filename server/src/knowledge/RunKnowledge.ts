import { z } from 'zod';
import type { AppContext } from '../server.js';
import type { SourcePin } from '../provenance/types.js';
import { contentHash, object } from '../revisions/RecordRevisionService.js';
import { SourceUnavailable } from '../retrieval/types.js';
import { invalid, KnowledgeRecords, recordId } from './KnowledgeRecords.js';
import { assessPrediction } from './AssertionOutcomeComputer.js';

const text = z.string().trim().min(1).max(500);
export const predictionRequest = z
  .object({
    run: text,
    mechanism: text,
    assertion: text,
    observation: text,
    edgeId: text.optional(),
    expected: z.enum(['above', 'below', 'equal']),
    threshold: z.number().finite().nonnegative(),
    readout: text,
    intervention: text,
    comparator: text,
    timepoint: text,
    specimen: text,
    requestId: text,
  })
  .strict();
const annotations = z
  .object({
    definition: text,
    experiment: text,
    row: z.number().int().nonnegative(),
    rowUnit: z.enum(['comparison', 'biological-unit']),
    biologicalUnitId: text.optional(),
    biologicalGroup: text.optional(),
    interventionGroup: text,
    comparatorGroup: text,
    timepoint: text,
    specimen: text,
    qc: z.enum(['passed', 'failed', 'unknown']),
    measuredAt: z.string().datetime({ offset: true }),
    uncertainty: text,
    significance: text,
  })
  .strict();
export const resultRequest = z
  .object({ run: text, measurement: text, details: annotations.optional(), prediction: text.optional() })
  .strict();
interface Details extends Omit<z.infer<typeof annotations>, 'definition' | 'experiment'> {
  definition: SourcePin;
  experiment: SourcePin;
}
type Ref = { id: string; type?: string };
const refId = (ref: unknown) => String(object(ref).id ?? '');

export class RunKnowledge {
  private records: KnowledgeRecords;
  constructor(
    private ctx: AppContext,
    private actor: string,
  ) {
    this.records = new KnowledgeRecords(ctx, actor);
  }
  async freeze(input: z.infer<typeof predictionRequest>) {
    const r = this.records;
    const receipt = await r.decision('freeze-run-prediction', input, async () => {
      const run = await r.capture(await r.current('run', input.run, 'write'));
      const mechanism = await r.head('mechanism-model', input.mechanism),
        model = await r.resolve(mechanism);
      const assertion = await r.head('assertion', input.assertion),
        a = await r.resolve(assertion);
      if (a.status === 'retracted' || model.status === 'retracted')
        invalid('Choose an active mechanism and assertion.');
      const claim = await r.head('claim', refId(a.claim_ref));
      if ((await r.resolve(claim)).status === 'retracted') invalid('Choose an active endpoint claim.');
      let reference: SourcePin | undefined, evidence: SourcePin | undefined;
      for (const link of (a.evidence_refs ?? []) as Ref[]) {
        const pin = await r.head('evidence', link.id),
          e = await r.resolve(pin);
        const sources = e.sources as { type: string; ref: SourcePin }[];
        if (
          e.status === 'retracted' ||
          !(e.supports as Ref[] | undefined)?.some((x) => x.id === assertion.id) ||
          !sources.some((s) => s.type === 'publication' && s.ref.type === 'paper-source')
        )
          continue;
        reference = sources.find(
          (s) => s.type === 'result' && s.ref.id === input.observation && s.ref.type === 'paper-observation',
        )?.ref;
        if (reference) {
          evidence = pin;
          break;
        }
      }
      if (!evidence || !reference) invalid('Choose an observation cited by this paper assertion.');
      const prior = await r.resolve(reference),
        definition = prior.measurement as SourcePin;
      if (prior.unit !== 'fold' || !definition)
        invalid('A comparison prediction requires a fold-change observation.');
      const measure = await r.resolve(definition, 'measurement-definition');
      if (contentHash(object(a.outcome).target) !== contentHash(measure.target))
        invalid('The observation must measure the selected assertion outcome.');
      const edges = model.edges as { id: string; claim_ref: Ref }[];
      const edge = input.edgeId ? edges.filter((e) => e.id === input.edgeId) : [];
      if (input.edgeId && (edge.length !== 1 || edge[0]!.claim_ref.id !== claim.id))
        invalid('Choose the edge backed by the selected paper claim.');
      if (input.intervention === input.comparator)
        invalid('Choose distinct intervention and comparator groups.');
      const { requestId, edgeId, ...fields } = input;
      const id = recordId('PRED', this.actor, run.id, requestId);
      const pin = await r.save('run-prediction', id, {
        expected: fields.expected,
        threshold: fields.threshold,
        readout: fields.readout,
        intervention: fields.intervention,
        comparator: fields.comparator,
        timepoint: fields.timepoint,
        specimen: fields.specimen,
        run,
        mechanism,
        assertion,
        claim,
        evidence,
        referenceObservation: reference,
        definition,
        target: edgeId ? 'edge' : 'mechanism',
        ...(edgeId ? { edgeId, edgeClaim: claim } : {}),
        frozenAt: new Date().toISOString(),
      });
      return pin;
    });
    await r.resolve(receipt);
    return receipt;
  }

  async recordResult(input: z.infer<typeof resultRequest>) {
    const r = this.records;
    // A corrected measurement gets its own reviewed decision and keeps the previous result.
    const source = await r.current('measurement', input.measurement);
    const version = contentHash(source.payload);
    const receipt = await r.decision('review-run-result', { input, version }, async () => {
      const runRecord = await r.current('run', input.run, 'write'),
        run = object(runRecord.payload);
      const measurement = await r.current('measurement', input.measurement);
      const m = object(measurement.payload);
      if (
        contentHash(m) !== version ||
        (m.sourceRunRef
          ? refId(m.sourceRunRef) !== input.run
          : !run.methodEventGraphId || refId(m.eventGraphRef) !== run.methodEventGraphId)
      )
        invalid('Choose a current measurement from this run.');
      let d = m.comparisonResult as Details | undefined;
      if (d && input.details)
        invalid('The imported measurement already contains reviewed comparison metadata.');
      if (!d && input.details) {
        const { definition, experiment, ...fields } = input.details;
        d = {
          ...fields,
          definition: await r.head('measurement-definition', definition),
          experiment: await r.head('source-experiment', experiment),
        };
      }
      if (!d) invalid('Review the measurement row, conditions and QC before saving.');
      const def = await r.resolve(d.definition, 'measurement-definition'),
        experiment = await r.resolve(d.experiment, 'source-experiment');
      const groups = object(experiment.groups);
      if (experiment.specimen && d.specimen !== experiment.specimen)
        invalid('The specimen differs from the source experiment.');
      if (
        d.interventionGroup === d.comparatorGroup ||
        !groups[d.interventionGroup] ||
        !groups[d.comparatorGroup]
      )
        invalid('The source experiment must document both groups.');
      if (
        d.rowUnit === 'biological-unit' &&
        (!d.biologicalUnitId ||
          !d.biologicalGroup ||
          ![d.interventionGroup, d.comparatorGroup].includes(d.biologicalGroup))
      )
        invalid('Identify the independent biological unit and its group.');
      const row = object((m.data as unknown[] | undefined)?.[d.row]);
      if (typeof row.value !== 'number' || !Number.isFinite(row.value) || !row.unit || !row.metric)
        invalid('Choose a numeric measurement row with a metric and unit.');
      if (
        (d.rowUnit === 'comparison' && (row.unit !== 'fold' || row.value < 0)) ||
        (d.rowUnit === 'biological-unit' && (row.unit !== 'fraction' || row.value < 0 || row.value > 1))
      )
        invalid('The selected row has an incompatible unit or value.');
      if (!Number.isFinite(Date.parse(d.measuredAt)) || Date.parse(d.measuredAt) > Date.now())
        invalid('Check the acquisition time.');
      const measurementPin = await r.capture(measurement);
      const fields = {
        origin: 'measured',
        experiment: d.experiment,
        measurement: d.definition,
        comparison: { interventionGroup: d.interventionGroup, comparatorGroup: d.comparatorGroup },
        unit: row.unit,
        value: row.value,
        uncertainty: d.uncertainty,
        significance: d.significance,
        runResult: { run: await r.capture(runRecord), source: measurementPin, details: d },
      };
      const observation = await r.save('paper-observation', recordId('OBS', this.actor, fields), fields);
      if (!input.prediction) return { observation };
      const prediction = await r.head('run-prediction', input.prediction),
        p = await r.resolve(prediction);
      if (refId(p.run) !== input.run) invalid('The prediction belongs to another run.');
      const repo = this.ctx.repoAdapter,
        snapshot = await repo.captureSnapshot?.();
      const predictionRecord = await r.current('run-prediction', prediction.id);
      const frozen =
        predictionRecord.meta?.path && (await repo.getVerifiedCommit?.(predictionRecord.meta.path, snapshot));
      if (
        !snapshot ||
        !frozen ||
        !measurement.meta?.path ||
        !repo.getFileHeader ||
        (await repo.getFileHeader(measurement.meta.path, { ...snapshot, commit: frozen })) ||
        Date.parse(d.measuredAt) <= Date.parse(String(p.frozenAt))
      )
        invalid(
          'A prospective assessment requires a result acquired and first recorded after the prediction.',
        );
      const mismatched: string[] = [];
      const prior = await r.resolve(p.referenceObservation as SourcePin, 'paper-observation');
      if (refId(prior.experiment) === d.experiment.id) mismatched.push('independent source experiment');
      const compare = (field: string, expected: unknown, actual: unknown) => {
        if (expected !== actual) mismatched.push(field);
      };
      compare('specimen', p.specimen, d.specimen);
      compare('timepoint', p.timepoint, d.timepoint);
      compare('readout', p.readout, row.metric);
      compare('intervention', p.intervention, object(groups[d.interventionGroup]).description);
      compare('comparator', p.comparator, object(groups[d.comparatorGroup]).description);
      compare('row unit', 'comparison', d.rowUnit);
      const required = await r.resolve(p.definition as SourcePin);
      for (const field of ['basis', 'coverage', 'denominatorRule', 'aggregation', 'target', 'pool'])
        compare(field, contentHash(required[field]), contentHash(def[field]));
      const { outcome, reason } = assessPrediction(
        row.value,
        p.expected as 'above' | 'below' | 'equal',
        Number(p.threshold),
        d.qc,
        mismatched,
      );
      const evaluated = {
        prediction,
        observation,
        mechanism: p.mechanism,
        target: p.target,
        ...(p.edgeId ? { edgeId: p.edgeId } : {}),
        reviewedAt: new Date().toISOString(),
        reason,
      };
      const evidence = await r.save('evidence', recordId('EVD', prediction, observation), {
        assessment: outcome,
        [outcome === 'inconclusive' ? 'assesses' : outcome]: [prediction],
        sources: [
          { type: 'result', ref: observation },
          { type: 'result', ref: measurementPin },
          { type: 'context', ref: d.experiment },
        ],
        quality: { qc: d.qc },
        predictionAssessment: evaluated,
      });
      return { observation, evidence };
    });
    await r.resolve(receipt.observation);
    if (receipt.evidence) await r.resolve(receipt.evidence);
    return receipt;
  }
}

export async function runKnowledgeView(ctx: AppContext, actor: string, runId?: string, mechanismId?: string) {
  const view = await ctx.sourceReads?.view({ userId: actor });
  if (
    !view ||
    (!runId && !mechanismId) ||
    (runId && (!view.ids.has(runId) || view.entries.get(runId)?.kind !== 'run')) ||
    (mechanismId && (!view.ids.has(mechanismId) || view.entries.get(mechanismId)?.kind !== 'mechanism-model'))
  )
    throw new SourceUnavailable();
  const choices = (kind: string) =>
    [...view.entries.values()].filter((e) => e.kind === kind && view.ids.has(e.recordId));
  const preds = await view.records(choices('run-prediction').map((e) => e.recordId));
  const predictions = preds.filter((e) =>
    mechanismId ? refId(object(e.payload).mechanism) === mechanismId : refId(object(e.payload).run) === runId,
  );
  const ids = new Set(predictions.map((p) => p.recordId));
  const evidence = (await view.records(choices('evidence').map((e) => e.recordId))).filter((e) =>
    ids.has(refId(object(object(e.payload).predictionAssessment).prediction)),
  );
  return { predictions: predictions.map((e) => e.payload), assessments: evidence.map((e) => e.payload) };
}
