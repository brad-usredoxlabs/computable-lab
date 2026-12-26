import { measurementMatchesRun } from '../run-workspace/RunWorkspaceService.js';
import { checkSlot, previewSlot } from './DeferredQuantity.js';
import { discoverBindings } from './FormulaBindings.js';
import { revisionRef } from '../revisions/RecordRevisionService.js';
import type { z } from 'zod';
import type { AppContext } from '../server.js';
import { contentHash, object } from '../revisions/RecordRevisionService.js';
import { SourceUnavailable } from '../retrieval/types.js';
import { KnowledgeRecords, invalid, recordId } from './KnowledgeRecords.js';
import {
  definition,
  plannedSlot,
  validateFormula,
  quantity,
  evaluate,
  type calculateRequest,
  type publishRequest,
} from './Formula.js';

export class FormulaRecords {
  private records: KnowledgeRecords;
  constructor(
    private ctx: AppContext,
    private actor: string,
  ) {
    this.records = new KnowledgeRecords(ctx, actor);
  }

  async list(run: string, outputUnit?: string) {
    const view = await this.ctx.sourceReads?.view({ userId: this.actor });
    if (!view || !view.ids.has(run) || view.entries.get(run)?.kind !== 'run') throw new SourceUnavailable();
    const ids = [...view.entries.values()]
      .filter((e) => view.ids.has(e.recordId) && (e.kind === 'derivation-model' || e.kind === 'calculation'))
      .map((e) => e.recordId);
    const rows = (await view.records(ids)).map((r) => object(r.payload));
    const calculations = rows.filter((p) => p.kind === 'calculation' && object(p.run).id === run);
    const previews: Record<string, unknown> = {};
    for (const row of calculations) {
      if (!row.eventPlan || row.status !== 'complete') continue;
      try {
        const preview = previewSlot(plannedSlot.parse(row.eventPlan), String(row.target), row.result);
        if (preview) previews[String(row.id)] = preview;
      } catch {
        /* A retired vocabulary entry must not block access to history. */
      }
    }
    const converted: Record<string, number> = {};
    if (outputUnit) {
      for (const row of calculations) {
        const { value, unit } = object(row.result);
        if (row.status !== 'complete' || typeof value !== 'number' || typeof unit !== 'string') continue;
        try {
          converted[String(row.id)] = quantity({ value, unit }, outputUnit).value;
        } catch (error) {
          // Incompatible results remain visible in their original units.
          if ((error as { status?: number }).status !== 422) throw error;
        }
      }
    }
    return {
      formulas: rows.filter((p) => p.kind === 'derivation-model' && p.formulaFamily),
      calculations,
      converted,
      previews,
    };
  }
  async bindings(input: Pick<z.infer<typeof calculateRequest>, 'run' | 'formula' | 'step'>) {
    const f = object((await this.records.current('derivation-model', input.formula)).payload);
    if (!f.formulaFamily) invalid('Choose a saved formula.');
    const { choices, warnings } = await discoverBindings(
      this.records,
      input.run,
      definition.strip().parse(f).inputs,
      input.step,
    );
    return {
      choices: choices.map(({ field, label, key, automatic, fact }) => ({
        field,
        label,
        key,
        automatic,
        eventId: fact.eventId,
      })),
      warnings,
    };
  }

  async publish(input: z.infer<typeof publishRequest>) {
    const r = this.records;
    validateFormula(input.formula);
    const receipt = await r.decision('publish-formula', input, async () => {
      const previous = input.previous ? await r.head('derivation-model', input.previous) : undefined;
      const prior = previous ? await r.resolve(previous) : undefined;
      if (prior && !prior.formulaFamily) invalid('Choose a saved formula.');
      const formulaFamily = prior?.formulaFamily ?? recordId('DM', this.actor, input.formula);
      const version = prior ? Number(prior.version) + 1 : 1;
      const fields = { ...input.formula, formulaFamily, version, ...(previous ? { previous } : {}) };
      return r.save('derivation-model', formulaFamily + '-v' + version, fields);
    });
    await r.resolve(receipt);
    return receipt;
  }
  async calculate(input: z.infer<typeof calculateRequest>) {
    const r = this.records;
    const sources = await Promise.all(
      Object.values(input.inputs).map(async (b) =>
        b.kind === 'measurement' ? contentHash((await r.current('measurement', b.id)).payload) : null,
      ),
    );
    const receipt = await r.decision('save-calculation', { input, sources }, async () => {
      const run = await r.head('run', input.run);
      const header = await r.resolve(run);
      const graph = header.executedEventGraphId ?? header.methodEventGraphId;
      if (input.step) {
        const { readRunProtocolView } = await import('../protocol/RunProtocolView.js');
        const view = await readRunProtocolView(this.ctx, this.actor, input.run, input.step.protocolId);
        const steps = object(view.protocol.payload).steps;
        if (
          view.revisionRef?.id !== input.step.revisionId ||
          !Array.isArray(steps) ||
          !steps.some((s) => object(s).stepId === input.step?.stepId)
        )
          invalid('Select a step from the pinned protocol.');
      }
      const model = await r.head('derivation-model', input.formula);
      const saved = await r.resolve(model);
      if (!saved.formulaFamily) invalid('Choose a saved formula.');
      const f = definition.strip().parse(saved);
      validateFormula(f);
      const previous = input.previous ? await r.head('calculation', input.previous) : undefined;
      const prior = previous ? await r.resolve(previous) : undefined;
      if (prior && contentHash(prior.step ?? null) !== contentHash(input.step ?? null))
        invalid('Use the original protocol step.');
      if (
        prior &&
        (prior.status !== 'pending' ||
          object(prior.run).id !== run.id ||
          object(prior.model).contentHash !== model.contentHash ||
          prior.target !== input.target)
      )
        invalid('Choose a pending calculation for this run, target and formula.');
      if (
        prior?.eventPlan &&
        input.eventPlan &&
        contentHash(prior.eventPlan) !== contentHash(input.eventPlan)
      )
        invalid('Use the original planned action.');
      const eventPlan = prior?.eventPlan ? plannedSlot.parse(prior.eventPlan) : input.eventPlan;
      if (eventPlan) {
        if (!input.step) invalid('Choose the pinned step for this planned action.');
        checkSlot(eventPlan, input.target, f.output.unit);
      }
      const inputs: Record<string, unknown> = {};
      const values: Record<string, ReturnType<typeof quantity>> = {};
      if (Object.keys(input.inputs).length !== f.inputs.length)
        invalid('Supply exactly the declared inputs.');
      const context = Object.values(input.inputs).some((b) => b.kind === 'context')
        ? await discoverBindings(r, input.run, f.inputs, input.step)
        : undefined;
      let pending = false;
      for (const field of f.inputs) {
        const b = input.inputs[field.name];
        if (!b) invalid('Missing ' + field.name);
        const old = object(object(prior?.inputs)[field.name]);
        if (old.kind === 'expected') {
          await r.resolve(old.source as import('../provenance/types.js').SourcePin);
          if (b.kind === 'parameter') {
            inputs[field.name] = old;
            pending = true;
            continue;
          }
          if (b.kind !== 'measurement') invalid('Select a measurement from the planned read.');
        } else if (old.kind && old.kind !== 'parameter') {
          if (old.source) await r.resolve(old.source as import('../provenance/types.js').SourcePin);
          inputs[field.name] = old;
          values[field.name] = quantity({ value: Number(old.value), unit: String(old.unit) }, field.unit);
          continue;
        }
        if (b.kind === 'context') {
          const fact = context?.choices.find((c) => c.field === field.name && c.key === b.key)?.fact;
          if (!fact) invalid('The input source changed. Refresh and review the calculation.');
          let source;
          if (fact.kind === 'protocol') {
            if (!input.step) invalid('Missing protocol step.');
            const ref = revisionRef(input.step.revisionId);
            const revision = await r.revisions.read(ref, input.step.protocolId);
            source = {
              kind: 'record' as const,
              type: 'protocol',
              id: input.step.protocolId,
              revisionRef: ref,
              contentHash: revision.payload.contentHash,
            };
            await r.resolve(source);
          } else {
            if (typeof graph !== 'string' || context?.graphId !== graph) invalid('Missing run graph.');
            source = await r.head('event-graph', graph);
            if (source.contentHash !== context.graphHash) invalid('The run changed. Review the input again.');
          }
          const { automatic: _, value, unit, ...origin } = fact;
          if (fact.kind === 'expected') {
            inputs[field.name] = { ...origin, source, unit: field.unit };
            pending = true;
          } else {
            if (value === undefined || !unit) invalid('Missing source quantity.');
            const q = quantity({ value, unit }, field.unit);
            inputs[field.name] = { ...origin, source, unit: field.unit, value: q.value };
            values[field.name] = q;
          }
          continue;
        }
        if (b.kind === 'parameter') {
          inputs[field.name] = { ...b, unit: field.unit };
          pending = true;
          continue;
        }
        let source;
        let raw;
        if (b.kind === 'literal') raw = b;
        else {
          source = await r.head(b.kind, b.id);
          const p = await r.resolve(source);
          if (b.kind === 'measurement') {
            if (!sources.includes(contentHash(p))) invalid('Measurement changed. Review its current values.');
            if (!measurementMatchesRun(p, run.id, typeof graph === 'string' ? graph : undefined))
              invalid('Measurement belongs to another run.');
            if (
              old.kind === 'expected' &&
              (p.readEventRef !== old.eventId ||
                object(old.source).id !== graph ||
                (p.eventGraphRef && object(p.eventGraphRef).id !== graph))
            )
              invalid('Measurement does not match the planned read.');
            raw = object((p.data as unknown[])?.[b.row]);
            if (
              b.reviewed &&
              (raw.value !== b.reviewed.value ||
                raw.unit !== b.reviewed.unit ||
                raw.well !== b.reviewed.well ||
                raw.metric !== b.reviewed.metric ||
                (p.readEventRef ?? '') !== b.reviewed.eventId)
            )
              invalid('Measurement changed. Review its current values.');
          } else {
            if (object(p.run).id !== run.id || p.status !== 'complete')
              invalid('Choose a completed calculation from this run.');
            raw = object(p.result);
          }
        }
        if (typeof raw.value !== 'number' || typeof raw.unit !== 'string')
          invalid('Expected a numeric quantity with a unit.');
        const q = quantity({ value: raw.value, unit: raw.unit }, field.unit);
        inputs[field.name] = {
          kind: b.kind,
          value: q.value,
          unit: field.unit,
          ...(source ? { source } : {}),
          ...(b.kind === 'measurement' ? { row: b.row } : {}),
        };
        values[field.name] = q;
      }
      const step = prior?.step ?? input.step;
      const fields = {
        model,
        run,
        ...(step ? { step } : {}),
        target: input.target,
        ...(eventPlan ? { eventPlan } : {}),
        inputs,
        ...(previous ? { previous } : {}),
        ...(pending ? { status: 'pending' } : { status: 'complete', result: evaluate(f, values) }),
      };
      return r.save('calculation', recordId('CALC', this.actor, fields), fields);
    });
    return r.resolve(receipt);
  }
}
