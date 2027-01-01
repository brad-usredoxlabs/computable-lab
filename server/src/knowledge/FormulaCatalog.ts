import { measurementMatchesRun } from '../run-workspace/RunWorkspaceService.js';
import { formulaUnitSymbols } from './Formula.js';
import type { AppContext } from '../server.js';
import { FormulaRecords } from './FormulaRecords.js';
import { contentHash, token, object } from '../revisions/RecordRevisionService.js';
import { KnowledgeRecords } from './KnowledgeRecords.js';
import { readRunSources } from './FormulaBindings.js';
import { stepFacts } from '../compiler/math/scientificSources.js';

export const formulaContext = Symbol('formulaContext');
export async function loadFormulaContext(
  ctx: AppContext,
  actor: string,
  context: { runId?: string } & { [formulaContext]?: string },
  sources: { recordId: string; revision: string }[],
) {
  if (!context.runId || !ctx.sourceReads) return;
  const { formulas, calculations } = await new FormulaRecords(ctx, actor).list(context.runId);
  const superseded = new Set(calculations.map((c) => object(c.previous).id));
  const library = [];
  let budget = 6000;
  for (const p of [
    ...calculations.filter((c) => !superseded.has(c.id)),
    ...formulas.sort((a, b) => Number(b.version) - Number(a.version)),
  ]) {
    const entry =
      p.kind === 'calculation'
        ? {
            id: p.id,
            model: object(p.model).id,
            target: p.target,
            step: p.step,
            status: p.status,
            result: p.result,
          }
        : {
            id: p.id,
            name: p.name,
            version: p.version,
            inputs: p.inputs,
            output: p.output,
            steps: p.steps,
            assumptions: p.assumptions,
          };
    const size = JSON.stringify(entry).length;
    if (size > budget) continue;
    const recordId = String(p.id);
    const record = await ctx.store.get(recordId);
    const revision = record && token(record);
    if (
      !record ||
      contentHash(record.payload) !== contentHash(p) ||
      !revision ||
      sources.some((s) => s.recordId === recordId && s.revision !== revision)
    )
      continue;
    if (!sources.some((s) => s.recordId === recordId)) sources.push({ recordId, revision });
    library.push(entry);
    budget -= size;
    if (library.length >= 12) break;
  }
  const state = await readRunSources(new KnowledgeRecords(ctx, actor), context.runId).catch(() => undefined);
  if (state?.record) {
    const graphId = state.record.recordId;
    const revision = token(state.record);
    if (revision && !sources.some((s) => s.recordId === graphId && s.revision !== revision)) {
      const available = state.facts.filter((f) => f.automatic || f.kind === 'expected').slice(0, 16);
      const summary = { kind: 'state', available, warnings: state.warnings };
      if (available.length && JSON.stringify(summary).length <= 4000) {
        if (!sources.some((s) => s.recordId === graphId)) sources.push({ recordId: graphId, revision });
        library.push(summary);
      }
    }
  }
  // Discover authorized metrics without copying observations into a draft.
  if (state) {
    const view = await ctx.sourceReads.view({ userId: actor });
    const ids = [...view.entries.values()]
      .filter((e) => e.kind === 'measurement' && view.ids.has(e.recordId))
      .map((e) => e.recordId);
    const graphId = typeof state.graphId === 'string' ? state.graphId : undefined;
    let remaining = 8;
    for (let offset = 0; offset < ids.length && remaining && budget > 0; offset += 100) {
      for (const record of await view.records(ids.slice(offset, offset + 100))) {
        const data = object(record.payload);
        if (!measurementMatchesRun(data, context.runId, graphId) || !Array.isArray(data.data)) continue;
        const revision = token(record);
        const recordId = record.recordId;
        if (!revision || sources.some((s) => s.recordId === recordId && s.revision !== revision)) continue;
        const metrics = new Set<string>();
        for (const item of data.data) {
          const { metric, unit } = object(item);
          if (typeof metric === 'string' && typeof unit === 'string') metrics.add(metric + ' (' + unit + ')');
          if (metrics.size >= 8) break;
        }
        if (!metrics.size) continue;
        const entry = { kind: 'measurement', id: recordId, metrics: [...metrics] };
        const size = JSON.stringify(entry).length;
        if (size > budget) continue;
        if (!sources.some((s) => s.recordId === recordId)) sources.push({ recordId, revision });
        library.push(entry);
        budget -= size;
        if (!--remaining) break;
      }
    }
  }
  if (library.length) context[formulaContext] = JSON.stringify(library);
}
/** One bounded, authorized catalog for automatic, pinned and free-text drafts. */
export function formulaCapabilities(context: { [formulaContext]?: string }, description: string) {
  const catalog = JSON.parse(context[formulaContext] ?? '[]') as Array<{
    id: string;
    output?: { unit: string };
  }>;
  return {
    units: formulaUnitSymbols,
    library: catalog.filter((row): row is { id: string; output: { unit: string } } => !!row.output?.unit),
    sources: catalog.filter((row) => !row.output),
    quantities: stepFacts(description).map(({ label, unit, value }) => ({ label, unit, value })),
  };
}

export async function discoverFormulaCapabilities(
  ctx: AppContext,
  actor: string,
  runId: string,
  description: string,
) {
  const context: { runId: string; [formulaContext]?: string } = { runId };
  await loadFormulaContext(ctx, actor, context, []);
  return formulaCapabilities(context, description);
}
