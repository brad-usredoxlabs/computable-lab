import { author, AuthorError, installedContext } from './author.js';
import { parseCll, CllSyntaxError } from './index.js';
import { ResolutionError } from './resolve.js';
import type { AgentClarificationRequest } from '../ai/types.js';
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

// A design is a versioned, read-only snapshot on the conversation turn.
// A design can carry its own compiler-validated BIND history, never unrelated statements.
function snapshot(report: Awaited<ReturnType<typeof author>>) {
  const { statements } = parseCll(report.document.source);
  const statement = statements[0];
  if (
    statement?.kind !== 'design' ||
    statements.slice(1).some((s) => s.kind !== 'bind' || s.declaration !== statement.name)
  )
    return;
  const review = report.results[0]!.entries.plan.review;
  // Reference failures, unsupported features and evidence checks stay in the report.
  const decisions = report.diagnostics.flatMap((d) =>
    d.code === 'CLL_DECISION' || d.code === 'CLL_PRECONDITION'
      ? [{ objective: d.objective, field: d.slot, reason: d.reason, span: d.span }]
      : [],
  );
  return {
    version: 1 as const,
    applied: false as const,
    ...report.document,
    statement,
    bindings: report.results[0]!.entries.bindings,
    decisions,
    diagnostics: report.diagnostics,
    review,
  };
}

export type CllDesign = NonNullable<ReturnType<typeof snapshot>>;

// Labels describe the decision. The compiler alone determines which fields are open.
const questions = new Map([
  ['source_column', 'Which source column should the design use?'],
  ['target', 'Which target should receive the series?'],
  ['factor', 'What dilution factor should each step use?'],
  ['points', 'How many dilution points should the series contain?'],
  ['volumeUl', 'What volume should the series use, in µL?'],
  ['replicates', 'How many replicates should the design include?'],
  ['milestone', 'At what stage must the required well state hold?'],
]);

function designQuestions(design: CllDesign): AgentClarificationRequest[] {
  const serial = design.statement.operation.name === 'serial_dilution';
  return design.decisions.map(({ field }) => {
    const label =
      field === 'volumeUl'
        ? 'volume (µL)'
        : field
            .replace(/([a-z])([A-Z])/g, '$1 $2')
            .replaceAll('_', ' ')
            .toLowerCase();
    return {
      id: 'cll-' + design.revision + '-' + field,
      cllDecision: { revision: design.revision, field },
      entityType: label,
      kind: 'parameter',
      origin: 'harness',
      menuProvider: 'choice',
      options: [],
      prompt: (serial && questions.get(field)) || 'What should the design use for ' + label + '?',
    };
  });
}

function present(report: Awaited<ReturnType<typeof author>>, errors = new Map<string, string>()) {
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
  const cllDesign = snapshot(report);
  if (!cllDesign) return { success: true, notes, proseDeliverable: true };
  const requests = designQuestions(cllDesign);
  for (const request of requests) {
    const error = errors.get(request.cllDecision!.field);
    if (error) {
      request.prompt = error + ' ' + request.prompt;
      notes.push(request.prompt);
    }
  }
  return { success: true, notes, cllDesign, ...(requests.length ? { clarificationRequests: requests } : {}) };
}

// Answers are data. Only the compiler constructs statements and identifies the
// receiving slot. No answer can introduce a new operation or a second statement.
function answerExpression(raw: string, expected: string, field: string) {
  const value = raw.trim();
  const decimal = /^\d+(?:\.\d+)?$/;
  if (!value || value.length > 4096) throw new AuthorError('Enter a nonempty answer up to 4096 characters.');
  if (expected === 'factor') {
    const n = value.replace(/^1\s*:\s*/, '');
    if (!decimal.test(n) || !Number.isFinite(Number(n)) || Number(n) <= 1)
      throw new AuthorError('Enter a factor greater than one or a ratio of the form 1:N.');
    return n;
  }
  if (expected === 'positive_integer') {
    if (!/^\d+$/.test(value) || !Number.isSafeInteger(Number(value)) || Number(value) < 1)
      throw new AuthorError('Enter a positive whole number.');
    return value;
  }
  if (expected === 'quantity' && field === 'volumeUl') {
    const match = /^(\d+(?:\.\d+)?)\s*(?:[uµμ]l|\[uL\])?$/i.exec(value);
    if (!match || !Number.isFinite(Number(match[1])) || Number(match[1]) <= 0)
      throw new AuthorError('Enter a positive volume in µL.');
    return match[1] + '[uL]';
  }
  if (expected === 'text') return JSON.stringify(value);
  if (expected === 'scalar')
    return decimal.test(value) || /^(true|false)$/i.test(value) ? value : JSON.stringify(value);
  if (value.startsWith('@')) return value;
  if (['labware', 'milestone', 'material', 'library'].includes(expected))
    return expected + '(' + JSON.stringify(value) + ')';
  return value;
}

export async function reviseDesign(
  prior: CllDesign,
  answers: readonly { requestId: string; value: string }[],
) {
  const context = installedContext(false);
  const compile = (input: unknown) => author(input, context, () => undefined);
  let report = await compile({ kind: 'source', source: prior.source });
  const design = snapshot(report);
  if (!design) throw new AuthorError('The original design is unavailable.');
  const errors = new Map<string, string>();
  if (design.revision !== prior.revision) {
    for (const d of design.decisions)
      errors.set(d.field, 'The compiler context changed. Please confirm again.');
    return present(report, errors);
  }
  const requests = designQuestions(design);
  const values = new Map(answers.map((a) => [a.requestId, a.value]));
  if (values.size !== answers.length || answers.some((a) => !requests.some((q) => q.id === a.requestId)))
    throw new AuthorError('Only current, distinct design decisions can be answered.');
  const op = context.operations.get(design.statement.operation.name)!;
  for (const request of requests) {
    const raw = values.get(request.id);
    if (raw === undefined) continue;
    const slot = request.cllDecision!.field;
    const issue = report.diagnostics.find((d) => d.slot === slot && d.code === 'CLL_DECISION');
    const expected =
      issue && 'expected' in issue && typeof issue.expected === 'string' ? issue.expected : op.args.get(slot);
    const field =
      [...design.statement.options, ...design.statement.operation.args].find(
        (a) => a.value.kind === 'unknown' && a.value.value === slot,
      )?.name ?? slot;
    try {
      const value = answerExpression(raw, expected ?? '', field);
      report = await compile({
        kind: 'bind',
        source: report.document.source,
        revision: report.document.revision,
        objective: design.statement.name,
        slot,
        value,
      });
    } catch (error) {
      if (
        !(error instanceof AuthorError || error instanceof ResolutionError || error instanceof CllSyntaxError)
      )
        throw error;
      errors.set(slot, error instanceof AuthorError ? error.message : 'That value could not be verified.');
    }
  }
  return present(report, errors);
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

export function designContract() {
  const context = installedContext(false);
  const operations = Object.fromEntries(
    [...context.operations].map(([id, op]) => [id, Object.fromEntries([...op.args, ...op.constraints])]),
  );
  return [
    'The deck is already open. For a combined navigation and design request, only submit the design. For a scientific design call agent_intent with intent cll_proposal and cll containing one DESIGN statement. The compiler reports missing decisions. Use ?name for unknowns. Keep stated constraints. Never invent a plate, amount or binding.',
    'DESIGN name USING operation FROM expression ON expression WITH field = expression, field = expression REQUIRE EACH item IN collection SATISFIES predicate AT milestone; End the statement with a semicolon. Omit unused clauses. For a column from a library use FROM column_of(library("name"), ?source_column). Use a bare identifier for the design name, as in DESIGN screening USING operation ON ?target WITH instrument = pipette(channels = ?channels); Double quote text literals only. A required state is a predicate, not an instruction to create it.',
    'Example of a per-position constraint: REQUIRE EACH well IN wells(?target) SATISFIES cell_count(well, "cell label") = ?count AT ?milestone',
    JSON.stringify({
      operations,
      functions: Object.fromEntries(
        [...context.functions].map(([id, f]) => [id, { args: Object.fromEntries(f.args), result: f.result }]),
      ),
      symbols: Object.fromEntries(context.symbols),
    }),
  ].join('\n');
}
