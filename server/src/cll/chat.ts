import { author, installedContext } from './author.js';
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
    const notes = ['CLL proposal only. No records or events were created.', report.document.source];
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
  } catch {
    return { success: false, error: 'Unable to validate the CLL proposal. No changes were made.' };
  }
}
