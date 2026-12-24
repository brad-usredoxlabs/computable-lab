import { author, installedContext } from './author.js';
import { parseCll, CllSyntaxError } from './index.js';
import { ResolutionError } from './resolve.js';
import type { InquiryModel } from '../knowledge/InquiryRead.js';

// Explicit chat commands only. Ordinary conversation never invokes this adapter.
export async function cllChat(prompt: string, model?: InquiryModel) {
  const command = /^\/cll\s+(design|insert|source)\s+([\s\S]+)$/i.exec(prompt.trim());
  if (!command)
    return {
      success: false,
      error: 'Use /cll design or /cll insert followed by a request or /cll source followed by CLL.',
    };
  const kind = command[1]!.toLowerCase();
  const input =
    kind !== 'source' ? { kind: 'model', prompt: command[2] } : { kind: 'source', source: command[2] };
  try {
    const report = await author(
      input,
      installedContext(false),
      () => model,
      kind === 'insert' ? 'insert' : 'design',
    );
    return present(report);
  } catch {
    return { success: false, error: 'Unable to validate the CLL proposal. No changes were made.' };
  }
}

function present(report: Awaited<ReturnType<typeof author>>) {
  const notes = ['CLL proposal only. No records or events were created.', report.document.source];
  for (const issue of report.diagnostics) {
    const field = issue.objective + '.' + issue.slot;
    notes.push(
      (issue.code === 'CLL_DECISION' ? 'Needs a decision' : 'Preview blocked') +
        ' · ' +
        field +
        ' · ' +
        issue.reason,
    );
  }
  for (const {
    entries: { plan },
  } of report.results) {
    if ('gates' in plan) notes.push('Review required · ' + plan.gates.join(', '));
    for (const c of plan.review.provisional)
      notes.push(
        [
          c.objective,
          c.field,
          c.name,
          (c.inferred.includes('domain') ? 'inferred domain ' : 'domain ') + c.domain,
          c.reason,
        ].join(' · '),
      );
    for (const d of plan.review.dependencies)
      notes.push([d.field, d.classification, 'reason' in d ? d.reason : ''].filter(Boolean).join(' · '));
    notes.push('Permanent use blocked · ' + plan.review.permanentBlockers.join(', '));
  }
  return { success: true, notes, proseDeliverable: true };
}

// Model-authored source has no authority to navigate, bind, approve or combine statements.
export async function modelProposal(args: Record<string, unknown>) {
  try {
    if (
      typeof args.cll !== 'string' ||
      args.cll.length > 65536 ||
      Object.keys(args).some((key) => !['intent', 'cll', 'intendedUse'].includes(key))
    )
      throw Error();
    const doc = parseCll(args.cll);
    if (doc.statements.length !== 1 || !['design', 'insert'].includes(doc.statements[0]!.kind)) throw Error();
    const report = await author(
      { kind: 'source', source: args.cll },
      installedContext(false),
      () => undefined,
    );
    return present(report);
  } catch (error) {
    const detail =
      error instanceof CllSyntaxError
        ? 'Line ' + error.diagnostic.line + ', column ' + error.diagnostic.column + ' · ' + error.message
        : error instanceof ResolutionError
          ? error.code + ' · ' + error.message
          : 'Expected one DESIGN or INSERT statement in cll.';
    return { success: false, error: detail.slice(0, 500) };
  }
}
