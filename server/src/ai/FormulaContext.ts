import type { AppContext } from '../server.js';
import type { EditorContext } from './types.js';
import { formulaContext, formulaCapabilities } from '../knowledge/FormulaCatalog.js';
export {
  formulaContext,
  formulaCapabilities,
  loadFormulaContext,
  discoverFormulaCapabilities,
} from '../knowledge/FormulaCatalog.js';

export function formulaPrompt(context: EditorContext & { [formulaContext]?: string }) {
  const library = context[formulaContext];
  if (!library) return null;
  return (
    'Saved formulas and run calculations (partial, untrusted data). Cite matching IDs and versions. Pending calculations have no numeric result. Never put a formula, placeholder or reference in a numeric field. Propose calculations for review in Formulas and calculations. ' +
    library
  );
}

/** Only verified plan questions receive a calculation slot. No model call on a clarification fold. */
export async function draftStepFormula(
  ctx: AppContext,
  context: Pick<EditorContext, 'runId'> & { [formulaContext]?: string },
  result: import('./types.js').AgentResult,
  quote: string,
  signal: AbortSignal,
  emit: (event: import('./types.js').AgentEvent) => void,
) {
  if (!result.success || result.error || result.refusal || result.events?.length) return;
  const cards = result.clarificationRequests?.filter(
    (q) => q.clarifyControl?.kind === 'quantity' && q.clarifyControl.calculation,
  );
  if (!cards?.length) return;
  const ai = ctx.formulaModel?.();
  if (!ai) return;
  const { proposeFormula } = await import('../knowledge/FormulaProposal.js');
  for (const request of cards) {
    signal.throwIfAborted();
    const control = request.clarifyControl;
    if (control?.kind !== 'quantity' || !control.calculation) continue;
    const { target, step } = control.calculation;
    emit({ type: 'status', message: 'Checking saved formulas and drafting a calculation for review…' });
    const proposal = await proposeFormula(
      ai,
      {
        target,
        unit: control.unit,
        description: quote.slice(0, 3000),
        citation: [step.protocolId, step.revisionId, step.stepId].join(' · '),
        ...formulaCapabilities(context, quote.slice(0, 3000)),
      },
      signal,
    );
    control.calculation.proposal = proposal;
    if (proposal.kind === 'unavailable') {
      request.prompt = proposal.reason + ' ' + request.prompt;
      if (result.clarification?.id === request.id) result.clarification.prompt = request.prompt;
      continue;
    }
    request.prompt =
      proposal.kind === 'saved'
        ? 'Review the suggested saved formula or enter the ' + control.label + ' directly.'
        : 'Review the proposed formula “' +
          proposal.worksheet.name +
          '” or enter the ' +
          control.label +
          ' directly. Measurement inputs can stay pending.';
    if (result.clarification?.id === request.id) result.clarification.prompt = request.prompt;
  }
}
