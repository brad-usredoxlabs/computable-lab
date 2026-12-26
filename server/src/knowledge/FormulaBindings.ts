import type { z } from 'zod';
import { contentHash, object } from '../revisions/RecordRevisionService.js';
import { displayResult } from '../compiler/derive/quantityPolicy.js';
import { graphFacts, stepFacts, type Fact } from '../compiler/math/scientificSources.js';
export { graphFacts, stepFacts } from '../compiler/math/scientificSources.js';
const rows = (v: unknown) => (Array.isArray(v) ? v.map(object) : []);

import { quantity, type calculateRequest, type Formula } from './Formula.js';
import { invalid, type KnowledgeRecords } from './KnowledgeRecords.js';

type Step = NonNullable<z.infer<typeof calculateRequest>['step']>;
export function choicesFor(fields: Formula['inputs'], facts: Fact[], hash: string) {
  const choices = fields.flatMap((field) =>
    facts.flatMap((fact) => {
      if (fact.parameter && fact.parameter !== field.name) return [];
      try {
        const converted = fact.unit
          ? quantity({ value: fact.value ?? 1, unit: fact.unit }, field.unit).value
          : undefined;
        const label =
          fact.kind === 'expected'
            ? 'Await ' + fact.label + (fact.unit ? ' (' + fact.unit + ')' : ' (unit unconfirmed)')
            : (fact.kind === 'well' ? 'Run · ' : 'Protocol · ') +
              fact.label +
              ' → ' +
              displayResult(converted!) +
              ' ' +
              field.unit;
        return [
          {
            field: field.name,
            fact,
            label,
            key: contentHash([hash, field, fact]),
            automatic: fact.automatic,
          },
        ];
      } catch (error) {
        if ((error as { status?: number }).status !== 422) throw error;
        return [];
      }
    }),
  );
  const fieldCount = new Map<string, number>(),
    factCount = new Map<Fact, number>();
  for (const c of choices) {
    if (c.fact.unit) fieldCount.set(c.field, (fieldCount.get(c.field) ?? 0) + 1);
    factCount.set(c.fact, (factCount.get(c.fact) ?? 0) + 1);
  }
  for (const c of choices)
    c.automatic = c.automatic && fieldCount.get(c.field) === 1 && factCount.get(c.fact) === 1;
  return choices;
}

export async function readRunSources(r: KnowledgeRecords, runId: string, step?: Step) {
  const run = object((await r.current('run', runId)).payload);
  const graphId = run.executedEventGraphId ?? run.methodEventGraphId;
  const record = typeof graphId === 'string' ? await r.current('event-graph', graphId) : undefined;
  const graph = object(record?.payload);
  const { facts, warnings } = graphFacts(graph, step);
  return { record, graphId, graphHash: contentHash(graph), facts, warnings };
}

export async function discoverBindings(
  r: KnowledgeRecords,
  runId: string,
  fields: Formula['inputs'],
  step?: Step,
) {
  const { graphId, graphHash, facts, warnings } = await readRunSources(r, runId, step);
  if (step) {
    const { readRunProtocolView } = await import('../protocol/RunProtocolView.js');
    const view = await readRunProtocolView(r.ctx, r.actor, runId, step.protocolId);
    if (
      view.revisionRef?.id !== step.revisionId ||
      !rows(object(view.protocol.payload).steps).some((s) => s.stepId === step.stepId)
    )
      invalid('Select a pinned protocol step.');
    for (const p of rows(object(view.protocol.payload).parameters)) {
      if (typeof p.name !== 'string' || typeof p.default !== 'number' || typeof p.unit !== 'string') continue;
      const label = p.name + ' default · ' + p.default + ' ' + p.unit;
      facts.push({
        kind: 'protocol',
        parameter: p.name,
        label,

        unit: p.unit,
        value: p.default,
        automatic: true,
      });
    }
    const { pinnedFormulaSource } = await import('../ai/protocolEquipment.js');
    const quote = await pinnedFormulaSource(r.ctx, r.actor, runId, step);
    if (quote) facts.push(...stepFacts(quote));
  }
  const choices = choicesFor(fields, facts, contentHash([runId, graphId, graphHash, step]));
  return { choices, warnings, graphId, graphHash };
}
