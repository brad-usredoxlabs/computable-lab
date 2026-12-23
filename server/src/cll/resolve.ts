// No parsing, record access or dispatch here. All bindings come from a scoped host.
import type { Argument, Document, Expression, Reference, Span, Statement } from './ast.js';

type Design = Extract<Statement, { kind: 'design' }>;
type Contract = { args: Map<string, string>; required: string[]; constraints: Map<string, string> };
export interface ResolutionContext {
  revision: string;
  operations: Map<string, Contract>;
  functions: Map<string, { args: Map<string, string>; result: string }>;
  symbols: Map<string, string>;
  elements: Map<string, string>;
  references: Map<string, { id: string; revision: string; type: string }>;
  aliases: Map<string, string>;
  project?: string;
}
export class ResolutionError extends Error {
  code: string;
  span: Span;
  constructor(code: string, message: string, span: Span) {
    super(message);
    this.code = code;
    this.span = span;
  }
}
function invalid(at: { span: Span }, reason: string, code = 'CLL_SEMANTIC'): never {
  throw new ResolutionError(code, reason, at.span);
}
function unavailable(at: { span: Span }): never {
  return invalid(at, 'No accessible resolution binding.', 'CLL_UNAVAILABLE');
}
type Slot = { name: string; expected: string; origin: 'authored' | 'contract'; uses: Span[] };
type Binding = { slot: string; value: Expression; statement: number; revision: number; span: Span };
type Issue = {
  code: string;
  slot: string;
  expected: string;
  span: Span;
  reason: string;
  severity: 'error' | 'decision';
  blocks: 'plan';
  next: string;
};
type Fact = {
  requirement?: Design['requirements'][number];
  field: string;
  value: Expression;
  type: string;
  basis: 'statement' | 'answer';
  role: 'constraint' | 'required';
  span: Span;
};

function argumentsByName(args: Argument[], fields: Map<string, string>) {
  const names = [...fields.keys()];
  const result = new Map<string, Expression>();
  for (const [i, arg] of args.entries()) {
    const name = arg.name ?? names[i];
    if (!name || !fields.has(name)) invalid(arg, 'Unrecognized argument.');
    if (result.has(name)) invalid(arg, 'Duplicate argument ' + name, 'CLL_DUPLICATE');
    result.set(name, arg.value);
  }
  return result;
}
function compatible(expected: string, actual: string) {
  return (
    expected === actual ||
    (expected === 'scalar' && ['boolean', 'decimal', 'text'].includes(actual)) ||
    (expected === 'quantity' && actual === 'decimal') ||
    (expected === 'reference' && actual === 'labware')
  );
}
function objective(design: Design, statement: number, context: ResolutionContext) {
  const contract = context.operations.get(design.operation.name) ?? unavailable(design.operation);
  let inspectionCost = 0;
  let authoredBytes = design.span.end - design.span.start;
  const slots = new Map<string, Slot>();
  const bindings = new Map<string, Binding>();
  const facts: Fact[] = [];
  const conflicts: Issue[] = [];
  const references: { reference: Reference; id: string; revision: string; type: string }[] = [];
  const missing: Issue[] = [];
  const local = new Map<string, string>();
  let answering = false;
  function issue(at: { span: Span }, slot: string, expected: string, reason: string, code = 'CLL_TYPE') {
    conflicts.push({
      code,
      slot,
      expected,
      reason,
      span: at.span,
      severity: 'error',
      blocks: 'plan',
      next: 'Correct the declaration or binding.',
    });
  }
  function slot(name: string, expected: string, span: Span, origin: Slot['origin']) {
    const prev = slots.get(name);
    if (prev) {
      if (prev.expected !== expected)
        issue({ span }, name, expected, 'Incompatible uses of a shared decision.');
      prev.uses.push(span);
    } else slots.set(name, { name, expected, uses: [span], origin });
  }
  function expression(e: Expression, expected: string, field: string): string {
    let actual: string;
    switch (e.kind) {
      case 'group':
        return expression(e.value, expected, field);
      case 'unknown':
        if (answering) invalid(e, 'An answer must supply a value.');
        if (!expected) invalid(e, 'Unknown requires a typed context.');
        slot(e.value, expected, e.span, 'authored');
        return expected;
      case 'reference': {
        const id = e.form === 'alias' ? context.aliases.get(e.value) : e.value;
        const ref = id ? context.references.get(id) : undefined;
        if (!ref) {
          if (answering || id || context.project) unavailable(e);
          missing.push({
            code: 'CLL_REFERENCE',
            slot: field,
            expected,
            span: e.span,
            severity: 'decision',
            reason: 'External reference needs authorized context.',
            blocks: 'plan',
            next: 'Supply an authorized reference.',
          });
          return expected;
        }
        references.push({ reference: e, ...ref });
        actual = ref.type;
        if (expected === 'reference') return actual;
        break;
      }
      case 'name':
        actual = local.get(e.value) ?? context.symbols.get(e.value) ?? unavailable(e);
        break;
      case 'string':
        actual = 'text';
        break;
      case 'boolean':
        actual = 'boolean';
        break;
      case 'decimal':
        actual = 'decimal';
        if (expected === 'positive_integer' && /^[0-9]+$/.test(e.value) && /[1-9]/.test(e.value))
          actual = expected;
        if (expected === 'factor') {
          const [integer, fraction = ''] = e.value.split('.');
          const whole = integer!.replace(/^0+/, '');
          if (whole.length > 1 || whole > '1' || (whole === '1' && /[1-9]/.test(fraction))) actual = expected;
        }
        break;
      case 'quantity':
        actual = 'quantity';
        break;
      case 'call': {
        const signature = context.functions.get(e.name) ?? unavailable(e);
        const args = argumentsByName(e.args, signature.args);
        for (const [key, type] of signature.args) {
          const value = args.get(key) ?? invalid(e, 'Missing function argument ' + key);
          expression(value, type, field + '.' + key);
        }
        actual = signature.result;
        break;
      }
      case 'binary': {
        if (e.operator === 'AND' || e.operator === 'OR') {
          expression(e.left, 'boolean', field);
          expression(e.right, 'boolean', field);
        } else if (['=', '!=', '<', '>', '<=', '>='].includes(e.operator)) {
          const [first, second] = e.left.kind === 'unknown' ? [e.right, e.left] : [e.left, e.right];
          const type = expression(first, '', field);
          expression(second, type, field);
        } else invalid(e, 'Unsupported design expression.', 'CLL_UNSUPPORTED');
        actual = 'boolean';
        break;
      }
      case 'unary':
        if (e.operator !== 'NOT') invalid(e, 'Unsupported design expression.', 'CLL_UNSUPPORTED');
        expression(e.operand, 'boolean', field);
        actual = 'boolean';
        break;
      default:
        return invalid(e, 'Unsupported design expression.', 'CLL_UNSUPPORTED');
    }
    if (expected && !compatible(expected, actual))
      issue(e, field, expected, 'Received ' + actual + ' where ' + expected + ' is required.');
    return actual;
  }
  const supplied = argumentsByName(design.operation.args, contract.args);
  function add(field: string, value: Expression) {
    if (supplied.has(field)) invalid(value, 'Duplicate argument ' + field, 'CLL_DUPLICATE');
    supplied.set(field, value);
  }
  if (design.from) add('source', design.from);
  if (design.on) add('target', design.on);
  for (const a of design.options) add(a.name!, a.value);
  for (const [field, value] of supplied) {
    const type = contract.args.get(field) ?? contract.constraints.get(field);
    if (!type) invalid(value, 'Unsupported operation constraint ' + field, 'CLL_UNSUPPORTED');
    expression(value, type, field);
    facts.push({ field, type, value, basis: 'statement', role: 'constraint', span: value.span });
  }
  for (const [i, r] of design.requirements.entries()) {
    const field = 'requirement.' + i;
    if (r.each) {
      const collection = expression(r.each.collection, '', field + '.each');
      const item = context.elements.get(collection) ?? invalid(r, 'Expected a typed collection.');
      local.set(r.each.name, item);
    }
    expression(r.predicate, 'boolean', field);
    if (r.at) expression(r.at, 'milestone', field + '.at');
    facts.push({
      field,
      type: 'boolean',
      value: r.predicate,
      basis: 'statement',
      role: 'required',
      requirement: r,
      span: r.span,
    });
    local.clear();
  }
  for (const key of contract.required)
    if (!supplied.has(key)) {
      if (slots.has(key))
        invalid(
          design.operation,
          'Omitted field collides with an explicit unknown. Supply the argument explicitly.',
        );
      slot(key, contract.args.get(key)!, design.operation.span, 'contract');
    }
  function bind(s: Extract<Statement, { kind: 'bind' }>, index: number) {
    const decision = slots.get(s.slot) ?? invalid(s, 'No open slot with that name.');
    if (bindings.has(s.slot)) invalid(s, 'Slot already answered.', 'CLL_DUPLICATE');
    authoredBytes += s.span.end - s.span.start;
    const before = conflicts.length;
    answering = true;
    expression(s.value, decision.expected, s.slot);
    answering = false;
    if (conflicts.length !== before) return;
    bindings.set(s.slot, {
      slot: s.slot,
      value: s.value,
      span: s.span,
      revision: bindings.size + 2,
      statement: index,
    });
    facts.push({
      field: s.slot,
      value: s.value,
      type: decision.expected,
      basis: 'answer',
      role: 'constraint',
      span: s.span,
    });
  }
  function inspect() {
    inspectionCost += authoredBytes + facts.length * 100;
    if (inspectionCost > 8_000_000) invalid(design, 'Inspection budget exceeded.', 'CLL_LIMIT');
    const unresolved: Issue[] = [...missing, ...conflicts];
    const invalidSlots = new Set(conflicts.map((c) => c.slot));
    for (const item of slots.values())
      if (!bindings.has(item.name) && !invalidSlots.has(item.name))
        unresolved.push({
          slot: item.name,
          expected: item.expected,
          span: item.uses[0]!,
          code: 'CLL_DECISION',
          severity: 'decision',
          blocks: 'plan',
          reason: item.origin === 'contract' ? 'Required by operation.' : 'Explicit unknown.',
          next: 'BIND ' + design.name + '.' + item.name,
        });
    const obligations = [...contract.required].map((field) => {
      const suppliedValue = supplied.get(field);
      const satisfied = suppliedValue
        ? !unresolved.some(
            (u) =>
              (u.span.start >= suppliedValue.span.start && u.span.end <= suppliedValue.span.end) ||
              slots
                .get(u.slot)
                ?.uses.some(
                  (use) => use.start >= suppliedValue.span.start && use.end <= suppliedValue.span.end,
                ),
          )
        : bindings.has(field);
      return { field, purpose: 'operation', satisfied };
    });
    const requirements = [
      ...obligations,
      ...design.requirements.map((requirement) => ({ requirement, purpose: 'state', satisfied: null })),
    ];
    return structuredClone({
      statement,
      objective: design.name,
      revision: bindings.size + 1,
      design,
      facts,
      requirements,
      slots: [...slots.values()],
      bindings: [...bindings.values()],
      references,
      assumptions: [],
      conflicts,
      unresolved,
      complete: !unresolved.length,
    });
  }
  return { bind, inspect };
}

export function resolveCll(document: Document, context: ResolutionContext, revision: string) {
  const designs = new Map<string, ReturnType<typeof objective>>();
  let project: Reference | null = null;
  const navigation = [];
  const inspections = [];
  for (const [i, s] of document.statements.entries()) {
    switch (s.kind) {
      case 'use': {
        if (i !== 0) invalid(s, 'Project must be declared first.');
        project = s.project;
        const id = project.form === 'alias' ? context.aliases.get(project.value) : project.value;
        if (
          (context.project && context.project !== id) ||
          (id && context.references.get(id)?.type !== 'project')
        )
          unavailable(s);
        break;
      }
      case 'open': {
        if (s.target) {
          const id = s.target.form === 'key' ? s.target.value : context.aliases.get(s.target.value);
          if (!id || !context.references.has(id)) unavailable(s.target);
        }
        navigation.push({ ...s, statement: i, applied: false });
        break;
      }
      case 'design':
        if (designs.has(s.name)) invalid(s, 'Duplicate declaration.', 'CLL_DUPLICATE');
        designs.set(s.name, objective(s, i, context));
        break;
      case 'bind':
        (designs.get(s.declaration) ?? invalid(s, 'Declare the objective before binding.')).bind(s, i);
        break;
      case 'inspect': {
        if (typeof s.target !== 'string' || s.command === 'DESCRIBE')
          invalid(s, 'Use query for read inspections.', 'CLL_UNSUPPORTED');
        if (inspections.length >= 256) invalid(s, 'Too many inspections.', 'CLL_LIMIT');
        const current = (
          designs.get(s.target) ?? invalid(s, 'Declare the objective before inspection.')
        ).inspect();
        inspections.push({
          statement: i,
          topic: s.topic,
          objective: s.target,
          revision: current.revision,
          entries: inspectObjective(current, s.topic),
        });
        break;
      }
      default:
        invalid(s, 'Use query for record reads.', 'CLL_UNSUPPORTED');
    }
  }
  const objectives = [...designs.values()].map((d) => d.inspect());
  if (!objectives.length) invalid(document, 'Expected a design declaration.');
  const projectId =
    project?.form === 'key' ? project.value : project ? context.aliases.get(project.value) : context.project;
  const diagnostics = objectives.flatMap((o) =>
    o.unresolved.map((d) => ({ ...d, objective: o.objective, revision })),
  );
  if (project && !projectId)
    diagnostics.push({
      code: 'CLL_REFERENCE',
      severity: 'decision',
      slot: 'project',
      expected: 'project',
      span: project.span,
      reason: 'Unbound project alias.',
      blocks: 'plan',
      next: 'Supply an authorized project.',
      objective: 'project',
      revision,
    });
  return {
    version: 1,
    revision,
    context: context.revision,
    project,
    projectBinding: projectId ? context.references.get(projectId) : null,
    navigation,
    objectives,
    inspections,
    diagnostics,
    complete: !diagnostics.length,
  };
}
export function inspectObjective(o: ReturnType<ReturnType<typeof objective>['inspect']>, topic: string) {
  switch (topic) {
    case 'INTENT':
      return o;
    case 'FACTS':
      return o.facts;
    case 'ASSUMPTIONS':
      return o.assumptions;
    case 'REQUIREMENTS':
      return o.requirements;
    case 'UNRESOLVED':
      return o.unresolved;
    case 'CONFLICTS':
      return o.conflicts;
    case 'PLAN':
      return { complete: false, reason: 'Logical planning is unavailable.', unresolved: o.unresolved };
    default:
      throw new Error('Unsupported inspection topic');
  }
}
