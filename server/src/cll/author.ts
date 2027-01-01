import { readFileSync } from 'node:fs';
import Ajv from 'ajv/dist/2020.js';
import { parse } from 'yaml';
import { jobMessages } from '../ai/universalPrompt.js';
import type { InquiryModel } from '../knowledge/InquiryRead.js';
import * as parser from './index.js';
import * as resolver from './resolve.js';
import { describeWrite, sourceTools } from './source.js';

const tools = sourceTools(parser, resolver);
type Context = resolver.ResolutionContext;
type Row = Record<string, unknown>;
type Sources = Parameters<typeof tools.resolutionContext>[1];

export class AuthorError extends Error {
  status: number;
  constructor(message: string, status = 400) {
    super(message);
    this.status = status;
  }
}

// Only the installed public language catalog and explicitly synthetic bindings.
// Request bodies cannot supply a registry, grant, alias map, or filesystem path.
export function installedContext(fixture: boolean) {
  const ajv = new Ajv({ strict: false });
  const load = (file: string) =>
    parse(readFileSync(new URL('../../../schema/' + file, import.meta.url), 'utf8'));
  function checked<T>(name: string): T {
    const data = load(name + '.yaml');
    if (!ajv.validate(load(name + '.schema.yaml'), data)) throw Error('Invalid CLL publication');
    return data as T;
  }
  return tools.resolutionContext(
    { fixture },
    {
      manifest: checked<Sources['manifest']>('language/catalog'),
      vocabulary: checked<Sources['vocabulary']>('scientist-intent/scientist-intent-vocabulary'),
    },
  );
}

export function catalog(context: Context) {
  return [...context.operations].map(([name, c]) => ({
    name,
    required: c.required,
    fields: Object.fromEntries([...c.args, ...c.constraints]),
    parameters: Object.fromEntries(c.parameters ?? []),
    layoutProjection: c.layout ?? null,
  }));
}

export function creationCatalog(context: Context) {
  return [...(context.creations ?? [])].map(([name, c]) => describeWrite(name, c));
}
function object(value: unknown): Row {
  if (!value || typeof value !== 'object' || Array.isArray(value))
    throw new AuthorError('Expected a CLL authoring object.');
  return value as Row;
}
function only(row: Row, keys: string[]) {
  if (Object.keys(row).some((k) => !keys.includes(k))) throw new AuthorError('Unsupported authoring field.');
}
function text(value: unknown) {
  if (typeof value !== 'string' || !value.trim() || Buffer.byteLength(value) > 65536)
    throw new AuthorError('Supply nonempty text up to 64 KiB.');
  return value;
}
function name(value: unknown) {
  if (!/^[A-Za-z_][A-Za-z_0-9]*$/.test(text(value))) throw new AuthorError('Expected a CLL identifier.');
  return value as string;
}
// Parse a field independently so it cannot inject another argument or statement.
function expression(value: unknown) {
  const raw = text(value).trim();
  const doc = parser.parseCll('BIND draft.input = ' + raw + ';');
  if (doc.statements.length !== 1 || doc.comments.length)
    throw new AuthorError('Expected one CLL expression.');
  return raw;
}
function formSource(row: Row) {
  const fields = Object.entries(object(row.fields)).map(([key, v]) => name(key) + ' = ' + expression(v));
  const requirements = row.requirements ?? [];
  if (!Array.isArray(requirements)) throw new AuthorError('Expected a list of requirements.');
  const clauses = requirements.map((r) => {
    const req = object(r);
    only(req, ['each', 'collection', 'predicate', 'at']);
    const each =
      req.each !== undefined || req.collection !== undefined
        ? 'EACH ' + name(req.each) + ' IN ' + expression(req.collection) + ' '
        : '';
    return (
      '\n    REQUIRE ' +
      each +
      'SATISFIES ' +
      expression(req.predicate) +
      (req.at !== undefined ? ' AT ' + expression(req.at) : '')
    );
  });
  return (
    'DESIGN ' +
    name(row.name) +
    ' USING ' +
    name(row.operation) +
    (fields.length ? ' WITH ' + fields.join(', ') : '') +
    clauses.join('') +
    ';'
  );
}

function insertSource(row: Row) {
  const entries = Object.entries(object(row.fields));
  const returning = row.returning ?? [];
  if (!Array.isArray(returning) || !entries.length || typeof row.provisional !== 'boolean')
    throw new AuthorError('Supply fields and an insert mode.');
  return (
    'INSERT ' +
    (row.provisional ? 'PROVISIONAL ' : '') +
    'INTO ' +
    name(row.target) +
    ' (' +
    entries.map(([k]) => name(k)).join(', ') +
    ')\nVALUES (' +
    entries.map(([, v]) => expression(v)).join(', ') +
    ')' +
    (row.name !== undefined ? ' AS ' + name(row.name) : '') +
    (returning.length ? ' RETURNING ' + returning.map(name).join(', ') : '') +
    ';'
  );
}

async function propose(
  prompt: string,
  context: Context,
  ai: InquiryModel | undefined,
  expected?: 'design' | 'insert',
) {
  if (!ai)
    throw new AuthorError('Inference is unavailable. Source and form authoring remain available.', 503);
  let raw;
  try {
    const response = await ai.client.complete({
      model: ai.model,
      temperature: 0,
      max_tokens: 2048,
      enableThinking: false,
      response_format: { type: 'json_object' },
      messages: jobMessages(
        (expected ? 'Only ' + expected.toUpperCase() + ' is allowed. ' : '') +
          (expected ? '' : 'For an explicit edit with a known record ID and revision, use UPDATE type @"id" EXPECT REVISION "revision" SET field = "value"; Never guess a revision. ') +
          'Return only {"source":"..."} containing one CLL proposal. For explicit registration use INSERT INTO type (fields) VALUES (values); for a working concept use INSERT PROVISIONAL INTO. Otherwise use DESIGN. Syntax: DESIGN name USING operation WITH field = expression, field = expression REQUIRE EACH item IN collection SATISFIES predicate AT milestone; WITH and REQUIRE are optional. Use ?slot for missing decisions, @alias for stated references, double quotes for text. Preserve constraints and desired state. Never invent values, emit events or bind answers.',
        JSON.stringify({
          request: prompt,
          operations:
            expected === 'insert'
              ? undefined
              : catalog(context).map(({ parameters, ...operation }) => ({
                  ...operation,
                  parameters: Object.fromEntries(
                    Object.entries(parameters).filter(
                      ([, p]) => p.responsibility !== 'scientist-decision' || p.unit,
                    ),
                  ),
                })),
          insert: expected === 'design' ? undefined : creationCatalog(context),
          functions: [...context.functions].map(([id, f]) => [id, Object.fromEntries(f.args), f.result]),
          symbols: Object.fromEntries(context.symbols),
        }),
      ),
    });
    raw = response.choices[0]?.message.content;
  } catch {
    throw new AuthorError('The configured model could not produce a proposal.', 503);
  }
  try {
    const proposal = object(JSON.parse(text(raw)));
    only(proposal, ['source']);
    const source = text(proposal.source);
    const doc = parser.parseCll(source);
    if (
      doc.statements.length !== 1 ||
      !(expected ? [expected] : ['design', 'insert', 'update']).includes(doc.statements[0]!.kind)
    )
      throw new Error();
    return source;
  } catch {
    throw new AuthorError('Expected one CLL DESIGN, INSERT or UPDATE proposal from the model.', 422);
  }
}

// Strip source coordinates only for comparison. The actual plan retains its evidence.
export function normalizedPlan(plan: ReturnType<typeof resolver.planObjective>) {
  return JSON.parse(
    JSON.stringify(plan, (key, v) => {
      if (key === 'span' || key === 'sourceDigest' || key === 'semanticDigest') return undefined;
      if (
        Array.isArray(v) &&
        ['inputs', 'references', 'obligations', 'blockers', 'unresolved', 'dependencies'].includes(key)
      ) {
        const id = (x: Row) => String(x.id ?? x.field ?? x.slot ?? x);
        return [...v].sort((a, b) => (id(a) < id(b) ? -1 : id(a) > id(b) ? 1 : 0));
      }
      return v;
    }),
  ) as Row;
}

export async function author(
  input: unknown,
  context: Context,
  getModel: () => InquiryModel | undefined,
  expected?: 'design' | 'insert',
) {
  const row = object(input);
  const common = ['kind', 'profile'];
  let source: string;
  let parent: string | undefined;
  let model: string | undefined;
  switch (row.kind) {
    case 'source':
      only(row, [...common, 'source']);
      source = text(row.source);
      break;
    case 'insert':
      only(row, [...common, 'target', 'name', 'provisional', 'fields', 'returning']);
      source = text(insertSource(row));
      break;
    case 'form':
      only(row, [...common, 'operation', 'name', 'fields', 'requirements']);
      source = text(formSource(row));
      break;
    case 'model': {
      only(row, [...common, 'prompt']);
      const prompt = text(row.prompt);
      const ai = getModel();
      source = await propose(prompt, context, ai, expected);
      model = ai?.model;
      break;
    }
    case 'bind': {
      only(row, [...common, 'source', 'revision', 'objective', 'slot', 'value']);
      parent = text(row.revision);
      const answer =
        'BIND ' + name(row.objective) + '.' + name(row.slot) + ' = ' + expression(row.value) + ';';
      const edit = tools.bindSource(text(row.source), context, answer, parent);
      const conflict = edit.result.diagnostics.find((d) => d.severity === 'error');
      if (conflict) throw new AuthorError(conflict.reason, 422);
      source = text(edit.source);
      break;
    }
    default:
      throw new AuthorError('Unknown authoring mode.');
  }
  const result = tools.resolveSource(source, context);
  const results = result.objectives.map((o) => {
    const plan = resolver.planObjective(o);
    return {
      topic: 'PLAN',
      objective: o.objective,
      statement: o.statement,
      context: result.context,
      revision: result.revision,
      projectBinding: result.projectBinding,
      navigation: result.navigation,
      entries: {
        plan,
        assumptions: o.assumptions,
        bindings: o.bindings,
        normalized: normalizedPlan(plan),
        applied: false,
        complete: false,
      },
    };
  });
  const diagnostics = [
    ...result.diagnostics,
    ...results.flatMap((r) => resolver.planDiagnostics(r.entries.plan, result.revision)),
  ];
  return {
    version: '0.1',
    status: diagnostics.some((d) => d.severity === 'error') ? 'error' : 'ok',
    complete: false,
    authoring: { kind: row.kind, model, parent, semanticDigest: result.semanticDigest, applied: false },
    document: {
      source,
      sourceDigest: result.sourceDigest,
      revision: result.revision,
      context: context.revision,
      profile: row.profile,
    },
    results,
    diagnostics,
  };
}
