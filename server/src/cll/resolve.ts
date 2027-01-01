// No parsing, record access or dispatch here. All bindings come from a scoped host.
import type { Argument, Document, Expression, Reference, Span, Statement } from './ast.js';

type Design = Extract<Statement, { kind: 'design' }>;
export type PreviewContract = {
  revision: number;
  verifier: string;
  required: string[];
  unsupported?: Record<string, string>;
  fields: Record<string, 'reference' | 'text' | 'number' | 'integer' | 'microliters' | 'horizontal'>;
  limits?: Record<string, number>;
  horizontalLimits?: Record<string, number>;
};
export type ParameterSemantics = {
  unit?: 'uL';
} & (
  | { responsibility: 'scientist-decision' | 'deferred-decision' }
  | { responsibility: 'resource-requirement'; suggestions?: string[] }
  | {
      responsibility: 'derived';
      calculation: 'retained-volume-transfer';
      unit: 'uL';
      dependsOn: [string, string];
    }
  | { responsibility: 'provision-or-select'; dependsOn: string[] }
);
type Contract = {
  parameters?: ReadonlyMap<string, ParameterSemantics>;
  designInputs?: ReadonlySet<string>;
  layout?: 'plate' | 'series';
  layoutFormat?: string;
  preview?: PreviewContract | null;
  args: Map<string, string>;
  required: string[];
  constraints: Map<string, string>;
};
type Insert = Extract<Statement, { kind: 'insert' | 'update' | 'retire' }>;
export interface RegisteredWrite {
  pricing?: boolean;
  appendOnly?: boolean;
  insertOnly?: string[];
  citation?: boolean;
  prefix: string;
  fields: string[];
  json?: string[];
  parents?: Record<string, string>;
  references?: Record<string, string>;
  required?: string[];
  defaults?: Record<string, unknown>;
  slug?: string;
  physical?: boolean;
  editableStates?: string[];
  editableStatuses?: string[];
}
export interface CreationContract {
  write?: RegisteredWrite & { kind: string; identity: 'id' | 'recordId' };
  version: 1;
  owner: string;
  adapter: string;
  lint: string;
  fields: string[];
  generated: string[];
  returning: string[];
  duplicateKeys: string[];
  physical: boolean;
  review: 'biologist';
  provisional: boolean;
  required: string[];
  schemaId: string;
  journey: string;
  checkField?: (field: string, value: unknown) => string | undefined;
  constraints: Record<string, { constant?: unknown; example?: unknown; choices: string[] | null; minLength: number }>;
  contractRevision: string;
  adapterRevision: string;
  changeRule?: { lifecycle: string; retireTo: string; updateJson?: string[] };
}
type Pins = { sourceDigest: string; semanticDigest: string };
export type PlateBinding = {
  recordId: string;
  revision: string;
  designId: string;
  designRevision: string;
  rows: number;
  columns: number;
  label: string;
};
export type DesignResource = {
  id: string;
  field: string;
  slot?: string;
  format: string;
  requirement: string;
  grid?: { rows: number; columns: number };
  kind: 'labware';
} & ({ status: 'hypothetical' } | { status: 'bound'; inventory: PlateBinding });

function plateGrid(format: string) {
  const count = /^(\d+)[ -]?wells?$/i.exec(format);
  const dims = /^(\d+)\s*[x×]\s*(\d+)$/i.exec(format);
  const shape = count
    ? [
        [2, 3],
        [3, 4],
        [4, 6],
        [6, 8],
        [8, 12],
        [16, 24],
        [32, 48],
      ].find(([r, c]) => Number(r) * Number(c) === Number(count[1]))
    : dims?.slice(1).map(Number);
  if (shape && shape[0]! > 0 && shape[0]! <= 32 && shape[1]! > 0 && shape[1]! <= 48)
    return { rows: shape[0]!, columns: shape[1]! };
  return undefined;
}

export interface ResolutionContext {
  plateBindings?: ReadonlyMap<string, PlateBinding>;
  dependencies?:
    | Record<string, { argument: string; relationship?: string; domain?: string; reason: string }>
    | undefined;
  creations?: Map<string, CreationContract>;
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
// Exact base-ten inputs and rational results. Display precision never becomes a BIND.
type Ratio = { n: bigint; d: bigint };
function decimalRatio(value: string): Ratio | undefined {
  if (value.length > 256 || !/^\d+(?:\.\d+)?$/.test(value)) return;
  return { n: BigInt(value.replace('.', '')), d: 10n ** BigInt(value.split('.')[1]?.length ?? 0) };
}
function describeRatio({ n, d }: Ratio) {
  let a = n,
    b = d;
  while (b) [a, b] = [b, a % b];
  n /= a;
  d /= a;
  const exact = d === 1n ? String(n) : n + '/' + d;
  const scaled = (n * 1000n + d / 2n) / d;
  const rounded = scaled / 1000n + '.' + String(scaled % 1000n).padStart(3, '0');
  const display =
    n * 1000n === scaled * d
      ? rounded.replace(/\.?0+$/, '')
      : scaled === 0n
        ? exact
        : exact + ' (≈ ' + rounded + ')';
  return { numerator: String(n), denominator: String(d), display };
}
function ungroup(e?: Expression) {
  while (e?.kind === 'group') e = e.value;
  return e;
}
function volumeRatio(e: Expression, unit: string) {
  if (e.kind === 'decimal' || (e.kind === 'quantity' && e.unit === unit)) return decimalRatio(e.value);
  return undefined;
}
function calculateParameters(
  contract: Contract,
  supplied: Map<string, Expression>,
  bindings: Map<string, Binding>,
  slots: Map<string, Slot>,
) {
  const errors: Issue[] = [];
  const derivations = [];
  function input(field: string) {
    const expr = ungroup(supplied.get(field));
    const slot =
      expr?.kind === 'unknown'
        ? expr.value
        : !expr && slots.get(field)?.origin === 'contract'
          ? field
          : undefined;
    const value = slot ? ungroup(bindings.get(slot)?.value) : expr;
    return { field, slot, value };
  }
  function reject(field: string, e: Expression, reason: string) {
    errors.push({
      slot: field,
      span: e.span,
      expected: contract.args.get(field) ?? contract.constraints.get(field) ?? 'quantity',
      code: 'CLL_TYPE',
      severity: 'error',
      blocks: 'plan',
      reason,
      next: 'Correct the declaration or binding.',
    });
  }
  for (const [field, rule] of contract.parameters ?? []) {
    if (rule.responsibility !== 'derived') {
      if (rule.unit) {
        const { value } = input(field);
        if (value && (value.kind === 'decimal' || value.kind === 'quantity')) {
          const amount = volumeRatio(value, rule.unit);
          if (!amount || amount.n <= 0n)
            reject(field, value, 'Expected a positive volume in µL (up to 256 characters).');
        }
      }
      continue;
    }
    const volume = input(rule.dependsOn[0]);
    const factor = input(rule.dependsOn[1]);
    const retained = volume.value;
    if (!retained || (retained.kind !== 'decimal' && retained.kind !== 'quantity')) continue;
    const amount = volumeRatio(retained, rule.unit);
    if (!amount || amount.n <= 0n) continue; // checked by the input rule
    const scale = factor.value;
    if (scale?.kind !== 'decimal') continue;
    const f = decimalRatio(scale.value);
    if (!f) {
      reject(factor.field, scale, 'Factor exceeds calculation precision (256 characters).');
      continue;
    }
    if (f.n <= f.d) continue; // already reported by factor type checking
    const output = input(field);
    const result = { n: amount.n * f.d, d: amount.d * (f.n - f.d) };
    if (output.value) {
      const e = output.value;
      const explicit = volumeRatio(e, rule.unit);
      if (!explicit || explicit.n * result.d !== result.n * explicit.d)
        reject(field, e, 'Transfer volume conflicts with final well volume ÷ (factor − 1) in µL.');
      continue;
    }
    if (output.slot && slots.get(output.slot)!.uses.length > 1) {
      reject(field, supplied.get(field)!, 'A calculated quantity requires its own slot.');
      continue;
    }
    derivations.push({
      field,
      slot: output.slot,
      calculation: rule.calculation,
      unit: rule.unit,
      inputs: [
        { field: volume.field, slot: volume.slot, value: retained.value, unit: rule.unit },
        { field: factor.field, slot: factor.slot, value: scale.value },
      ],
      formula: retained.value + ' µL ÷ (' + scale.value + ' − 1)',
      result: describeRatio(result),
    });
  }
  return { errors, derivations };
}

function objective(node: Design | Insert, statement: number, context: ResolutionContext, pins?: Pins) {
  let creation =
    node.kind !== 'design' ? (context.creations?.get(node.target.name) ?? unavailable(node.target)) : null;
  if (node.kind === 'update' && creation?.changeRule?.updateJson?.length) {
    const fields = [...creation.fields, ...creation.changeRule.updateJson];
    creation = Object.defineProperty({ ...creation, fields }, 'checkField', { value: creation.checkField });
  }
  if (node.kind !== 'design' && creation) {
    if (creation.write?.parents?.studyId && node.columns.some((c) => c.name === 'projectId')) {
      if (node.columns.some((c) => c.name === 'studyId'))
        invalid(node.target, 'Choose projectId or studyId once.');
      node = {
        ...node,
        columns: node.columns.map((c) => (c.name === 'projectId' ? { ...c, name: 'studyId' } : c)),
      };
    }
    if (
      node.anchor &&
      (node.provisional ||
        !(
          node.target.name === 'material' ||
          (node.target.name === 'vendor_product' && node.kind === 'insert')
        ))
    )
      invalid(node.target, 'Use ANCHOR on a material or new vendor product.');
    if (node.kind === 'update' && node.columns.some((col) => creation?.write?.insertOnly?.includes(col.name)))
      invalid(node.target, 'These fields can only be supplied when creating the record.');
    if (node.kind !== 'insert' && !creation.changeRule) unavailable(node.target);
    if (node.kind === 'retire' && !creation.changeRule?.retireTo) unavailable(node.target);
    if (
      node.kind === 'update' &&
      creation.write &&
      node.columns.some(
        (c) => !creation.write!.fields.includes(c.name) && !creation.write!.json?.includes(c.name),
      )
    )
      invalid(node.target, 'Parent links are fixed at creation.');
    if (node.provisional && !creation.provisional) unavailable(node.target);
    for (const field of node.columns)
      if (!creation.fields.includes(field.name)) invalid(field, 'Undeclared or protected record field.');
    for (const field of node.returning)
      if (!creation.returning.includes(field.name)) invalid(field, 'Field unavailable for RETURNING.');
  }
  // Share the typed slot and binding machinery, retaining the original statement in the report.
  const design: Design =
    node.kind === 'design'
      ? node
      : {
          kind: 'design',
          name: node.name ?? String(statement),
          span: node.span,
          from: null,
          on: null,
          requirements: [],
          options: [],
          operation: {
            kind: 'call',
            name: node.target.name,
            span: node.target.span,
            args: node.columns.map((col, i) => ({
              kind: 'argument',
              name: col.name,
              value: node.values[i]!,
              span: col.span,
            })),
          },
        };
  const contract: Contract = creation
    ? {
        args: new Map(creation.fields.map((key) => [key, 'text'])),
        required:
          node.kind === 'insert'
            ? creation.required
            : node.kind === 'design'
              ? []
              : node.columns.map((c) => c.name),
        constraints: new Map(),
      }
    : (context.operations.get(design.operation.name) ?? unavailable(design.operation));
  let inspectionCost = 0;
  let authoredBytes = design.span.end - design.span.start;
  const slots = new Map<string, Slot>();
  const bindings = new Map<string, Binding>();
  const facts: Fact[] = [];
  const concepts: { field: string; label: Expression; domain?: string; reason: string }[] = [];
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
        const rule = context.dependencies?.[e.name];
        if (rule && !creation) {
          const label = args.get(rule.argument);
          const domain = rule.domain;
          const material = context.creations?.get('material');
          const eligible =
            domain &&
            (!rule.relationship || field === rule.relationship) &&
            material?.provisional &&
            material.constraints.domain?.choices?.includes(domain);
          if (label)
            concepts.push({
              field: field + '.' + rule.argument,
              label,
              ...(eligible ? { domain } : {}),
              reason:
                rule.relationship && rule.relationship !== field
                  ? 'A name alone does not require a working identity.'
                  : rule.reason,
            });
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
  function checkInput(field: string, value: Expression) {
    if (!creation || value.kind === 'unknown') return;
    if (value.kind !== 'string')
      invalid(value, 'Expected quoted text or a typed decision for ' + field + '.', 'CLL_TYPE');
    const rule = creation.constraints[field]!;
    let decoded: unknown = value.value;
    if (creation.write?.json?.includes(field) || creation.changeRule?.updateJson?.includes(field)) {
      try {
        decoded = JSON.parse(value.value);
      } catch {
        invalid(value, 'Expected JSON encoded as quoted text for ' + field + '.', 'CLL_TYPE');
      }
    }
    if (creation.write?.citation && field === 'page' && !/^[1-9][0-9]{0,7}$/.test(value.value))
      invalid(value, 'Use a positive page number in quotes.', 'CLL_TYPE');
    const violation = creation.checkField?.(field, decoded);
    if (violation) invalid(value, violation, 'CLL_TYPE');
    if (
      !value.value.trim() ||
      Array.from(value.value).length < rule.minLength ||
      (rule.choices && !rule.choices.includes(value.value))
    )
      invalid(value, 'Invalid value for ' + field + '.', 'CLL_TYPE');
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
    checkInput(field, value);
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
    // Design inputs can be bound independently of the verified preview contract.
    if (
      !slots.has(s.slot) &&
      !supplied.has(s.slot) &&
      (contract.preview?.required.includes(s.slot) || contract.designInputs?.has(s.slot))
    ) {
      const expected =
        contract.args.get(s.slot) ??
        contract.constraints.get(s.slot) ??
        invalid(s, 'Undeclared design input.');
      slot(s.slot, expected, design.operation.span, 'contract');
    }
    const decision = slots.get(s.slot) ?? invalid(s, 'No open slot with that name.');
    if (bindings.has(s.slot)) invalid(s, 'Slot already answered.', 'CLL_DUPLICATE');
    if (creation) {
      if (decision.origin === 'contract') checkInput(s.slot, s.value);
      for (const [field, value] of supplied)
        if (value.kind === 'unknown' && value.value === s.slot) checkInput(field, s.value);
    }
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
    const { errors, derivations } = calculateParameters(contract, supplied, bindings, slots);
    const resources: DesignResource[] = [];
    for (const [field, rule] of contract.parameters ?? []) {
      if (rule.responsibility !== 'provision-or-select') continue;
      const read = (key: string) => {
        const expr = ungroup(supplied.get(key));
        if (!expr && slots.get(key)?.origin === 'contract') return ungroup(bindings.get(key)?.value);
        return expr?.kind === 'unknown' ? (ungroup(bindings.get(expr.value)?.value) ?? expr) : expr;
      };
      const format = read(rule.dependsOn[0]!);
      if (format?.kind !== 'string' || !format.value.trim()) continue;
      const target = read(field);
      const label =
        target?.kind === 'call' && target.name === 'labware' ? ungroup(target.args[0]?.value) : target;
      if (target && label?.kind !== 'unknown') continue;
      const slot =
        label?.kind === 'unknown' ? label.value : slots.get(field)?.origin === 'contract' ? field : undefined;
      if (slot && bindings.has(slot)) continue;
      // Never resolve an unrelated use of a shared unknown as a plate.
      if (
        slot &&
        slots.get(slot)?.origin === 'authored' &&
        slots
          .get(slot)!
          .uses.some(
            (use) =>
              ![target, ...design.requirements.map((r) => r.each?.collection)].some(
                (e) => e && e.span.start <= use.start && e.span.end >= use.end,
              ),
          )
      )
        continue;
      const id = design.name + '.' + field;
      const grid = plateGrid(format.value.trim());
      const base = {
        id,
        field,
        requirement: rule.dependsOn[0]!,
        kind: 'labware' as const,
        format: format.value.trim(),
        ...(grid ? { grid } : {}),
        ...(slot ? { slot } : {}),
      };
      const inventory = context.plateBindings?.get(id);
      if (inventory) {
        if (!grid || grid.rows !== inventory.rows || grid.columns !== inventory.columns)
          invalid(format, 'Inventory plate does not match the destination format.', 'CLL_TYPE');
        resources.push({ ...base, status: 'bound', inventory });
      } else resources.push({ ...base, status: 'hypothetical' });
    }
    const unresolved: Issue[] = [...missing, ...conflicts, ...errors];
    const invalidSlots = new Set(conflicts.map((c) => c.slot));
    for (const item of slots.values())
      if (
        !bindings.has(item.name) &&
        !invalidSlots.has(item.name) &&
        !resources.some((r) => r.slot === item.name) &&
        !derivations.some((d) => d.slot === item.name)
      )
        unresolved.push({
          slot: item.name,
          expected: item.expected,
          span: item.uses[0]!,
          code: 'CLL_DECISION',
          severity: 'decision',
          blocks: 'plan',
          reason:
            item.origin === 'contract'
              ? creation
                ? 'Required by record schema.'
                : 'Required by operation.'
              : 'Explicit unknown.',
          next:
            node.name === null
              ? 'Name this proposal with AS before binding.'
              : 'BIND ' + design.name + '.' + item.name,
        });
    const obligations = [...contract.required].map((field) => {
      const suppliedValue = supplied.get(field);
      const satisfied =
        resources.some((r) => r.field === field) ||
        (suppliedValue
          ? !unresolved.some(
              (u) =>
                (u.span.start >= suppliedValue.span.start && u.span.end <= suppliedValue.span.end) ||
                slots
                  .get(u.slot)
                  ?.uses.some(
                    (use) => use.start >= suppliedValue.span.start && use.end <= suppliedValue.span.end,
                  ),
            )
          : bindings.has(field));
      return { field, purpose: creation ? 'record' : 'operation', satisfied };
    });
    const requirements = [
      ...obligations,
      ...design.requirements.map((requirement) => ({ requirement, purpose: 'state', satisfied: null })),
    ];
    return structuredClone({
      statement,
      objective: design.name,
      concepts: concepts.flatMap(({ label, ...concept }) => {
        let value: Expression | undefined = label;
        while (value.kind === 'group') value = value.value;
        if (value.kind === 'unknown') value = bindings.get(value.value)?.value;
        while (value?.kind === 'group') value = value.value;
        return value?.kind === 'string' && value.value.trim()
          ? [{ ...concept, name: value.value, span: value.span }]
          : [];
      }),
      layoutProjection: contract.layout ?? null,
      layoutFormat: contract.layoutFormat ?? null,
      previewContract: contract.preview ?? null,
      revision: bindings.size + 1 + resources.filter((r) => r.status === 'bound').length,
      design: node,
      ...(creation ? { creation, pins: { ...pins, context: context.revision } } : {}),
      facts,
      requirements,
      slots: [...slots.values()],
      bindings: [...bindings.values()],
      references,
      assumptions: [],
      resources,
      derivations,
      conflicts: [...conflicts, ...errors],
      unresolved,
      complete: !unresolved.length,
    });
  }
  return { bind, inspect };
}

export function resolveCll(
  document: Document,
  context: ResolutionContext,
  revision: string,
  allowContextOnly = false,
  pins?: Pins,
) {
  if (document.version !== '0.1') invalid(document, 'Unsupported CLL AST version.', 'CLL_UNSUPPORTED');
  const declarations = document.statements.filter(
    (s) => s.kind === 'design' || s.kind === 'insert' || s.kind === 'update' || s.kind === 'retire',
  );
  if (declarations.length > 1 && declarations.some((s) => !('name' in s) || !s.name))
    invalid(document, 'Use AS to name each insert in a multi-objective document.');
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
      case 'update':
      case 'retire':
      case 'insert':
      case 'design': {
        const key = s.name ?? String(i);
        if (designs.has(key)) invalid(s, 'Duplicate declaration.', 'CLL_DUPLICATE');
        designs.set(key, objective(s, i, context, pins));
        break;
      }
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
  if (!objectives.length && !allowContextOnly) invalid(document, 'Expected a design or insert declaration.');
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
    case 'DEPENDENCIES':
      return planObjective(o).review;
    case 'PROVISIONAL':
      return planObjective(o).review.provisional;
    case 'CHANGES':
      return planObjective(o).review.changes;
    case 'PLAN':
      return planObjective(o);
    default:
      throw new Error('Unsupported inspection topic');
  }
}

export type Objective = ReturnType<ReturnType<typeof objective>['inspect']>;
type Obligation = {
  id: string;
  field: string;
  span: Span;
  dependencies: string[];
  status: 'blocked' | 'mapped' | 'bound' | 'pending';
  code?: string;
  reason?: string;
};
function numeric(value: string) {
  // Wire numbers must round-trip to exactly the authored decimal spelling
  // after removing insignificant zeros. Never silently round a supplied fact.
  const n = Number(value);
  const normalized = value
    .replace(/^0+(?=\d)/, '')
    .replace(/(\.\d*?)0+$/, '$1')
    .replace(/\.$/, '');
  return n > 0 && n <= Number.MAX_SAFE_INTEGER && String(n) === normalized ? n : null;
}

function planInsert(o: Objective, node: Insert) {
  const contract = o.creation!;
  const answers = new Map(o.bindings.map((b) => [b.slot, b.value]));
  const obligations: Obligation[] = [];
  const values = new Map<string, string>();
  const inputs = new Map(node.columns.map((field, i) => [field.name, node.values[i]!]));
  for (const field of contract.fields) {
    const authored = inputs.get(field);
    const value =
      authored?.kind === 'unknown' ? answers.get(authored.value) : (authored ?? answers.get(field));
    if (!authored && (node.kind !== 'insert' || !contract.required.includes(field))) continue;
    if (value?.kind === 'string') values.set(field, value.value);
    obligations.push({
      id: o.objective + '.field.' + field,
      field,
      span: value?.span ?? authored?.span ?? node.target.span,
      dependencies: [],
      status: !value ? 'blocked' : value === authored ? 'mapped' : 'bound',
      ...(!value ? { code: 'CLL_DECISION', reason: 'Value required for ' + field } : {}),
    });
  }
  const blockers = obligations.filter((item) => item.status === 'blocked');
  const operation = node.kind.toUpperCase() + (node.provisional ? ' PROVISIONAL' : '');
  return {
    version: 1,
    objective: o.objective,
    revision: o.revision,
    purpose: 'record-proposal',
    ...(node.anchor ? { anchor: node.anchor } : {}),
    operation,
    target: node.target.name,
    ...(contract.write ? { write: contract.write } : {}),
    schemaId: contract.schemaId,
    scope: node.provisional ? 'design' : 'installation',
    pins: { ...o.pins, contract: contract.contractRevision, adapter: contract.adapterRevision },
    supplied: Object.fromEntries(values),
    defaults: [],
    change:
      node.kind === 'insert'
        ? null
        : { record: node.record, expected: node.expected, rule: contract.changeRule! },
    generated: node.kind === 'insert' ? contract.generated : [],
    projectedEffects: [
      {
        kind: node.kind === 'insert' ? 'create' : node.kind,
        type: node.target.name,
        identity: node.kind === 'insert' ? 'pending-host' : node.record.value,
      },
    ],
    linkedWrites: 'requires-native-review',
    referenceChecks: [],
    actor: null,
    installation: null,
    returning: node.returning.map(({ name }) => ({
      name,
      value: values.get(name) ?? null,
      status: contract.generated.includes(name)
        ? 'pending-host'
        : values.has(name)
          ? 'proposed'
          : 'absent-or-unresolved',
    })),
    duplicates: { keys: contract.duplicateKeys, status: 'not-checked' },
    authorization: 'not-evaluated',
    gates: [
      node.provisional ? 'authenticated-design-grant' : 'biologist-approval',
      ...(node.kind === 'insert'
        ? contract.duplicateKeys.length
          ? ['scoped-duplicate-check']
          : []
        : ['expected-revision', 'lifecycle-check']),
      'native-validation',
      ...(contract.physical && node.kind === 'insert' ? ['physical-attestation'] : []),
    ],
    adapter: node.kind === 'insert' ? contract.adapter : 'cll-record-change',
    owner: contract.owner,
    journey: contract.journey,
    lint: contract.lint,
    implementation: null,
    obligations,
    blockers,
    unresolved: o.unresolved,
    steps: [
      {
        operation,
        inputs: o.facts,
        references: o.references,
        requires: o.requirements,
        output: 'proposed-record',
      },
    ],
    action: null,
    ready: !blockers.length && !o.unresolved.length,
    complete: false,
    applied: false,
  };
}

// A logical mapping is not evidence that an event actually carries the field.
function logicalPlan(o: Objective) {
  if (o.design.kind !== 'design') return planInsert(o, o.design);
  const contract = o.previewContract;
  const operation = o.design.operation.name;
  const action: Record<string, string | number> = { action: operation };
  const obligations: Obligation[] = [];
  const bindings = new Map(o.bindings.map((b) => [b.slot, b.value]));
  const prefix = o.objective + '.';
  function obligation(field: string, span: Span, id = prefix + field, dependencies: string[] = []) {
    const item: Obligation = { id, field, span, dependencies, status: 'mapped' };
    obligations.push(item);
    return item;
  }
  function block(item: Obligation, code: string, reason: string) {
    item.status = 'blocked';
    item.code = code;
    item.reason = reason;
  }
  const root = obligation('operation', o.design.operation.span, prefix + 'operation');
  if (!contract) block(root, 'CLL_NO_IMPLEMENTATION', 'No verified event mapping is registered.');
  const supplied = new Set<string>();
  if (o.facts.length * o.slots.length > 1000000) invalid(o.design, 'Planning budget exceeded.', 'CLL_LIMIT');
  // Select dimensions before mapping any fields so option and BIND order cannot affect capacity.
  const horizontal =
    contract?.fields.direction === 'horizontal' &&
    o.facts.some((f) => f.field === 'direction' && f.basis === 'statement');
  const limits = horizontal ? contract?.horizontalLimits : contract?.limits;
  for (const fact of o.facts) {
    const { field, span } = fact;
    const answer = fact.basis === 'answer';
    const slot = answer ? o.slots.find((s) => s.name === field) : undefined;
    const dependencies = answer
      ? []
      : o.slots
          .filter(
            (s) => s.origin === 'authored' && s.uses.some((u) => u.start >= span.start && u.end <= span.end),
          )
          .map((s) => prefix + 'answer.' + s.name);
    const item = obligation(field, span, prefix + (answer ? 'answer.' : 'field.') + field, dependencies);
    if (answer && slot?.origin === 'authored') {
      item.status = 'bound';
      continue;
    }
    supplied.add(field);
    if (o.resources.some((r) => r.field === field)) continue;
    if (fact.role === 'required') {
      block(item, 'CLL_STATE_UNVERIFIED', 'This state requires evidence at the declared milestone.');
      continue;
    }
    const mapping = contract && Object.hasOwn(contract.fields, field) ? contract.fields[field] : null;
    if (!mapping) {
      block(
        item,
        'CLL_UNSUPPORTED_FIELD',
        contract?.unsupported?.[field] ?? 'No verified event mapping for ' + field + '.',
      );
      continue;
    }
    let value = fact.value;
    while (value.kind === 'group') value = value.value;
    if (value.kind === 'unknown') {
      const bound = bindings.get(value.value);
      if (!bound) {
        item.status = 'pending';
        continue;
      }
      value = bound;
      while (value.kind === 'group') value = value.value;
    }
    let wire: string | number | null = null;
    if (mapping === 'reference' && value.kind === 'reference') {
      const key = value.value,
        form = value.form;
      wire =
        o.references.find(
          (r) => r.reference.form === form && r.reference.value === key && r.type === 'labware',
        )?.id ?? null;
    } else if (
      mapping === 'horizontal' &&
      value.kind === 'name' &&
      (value.value === 'left_to_right' || value.value === 'right_to_left')
    )
      wire = value.value;
    else if (mapping === 'text' && value.kind === 'string' && value.value.trim()) wire = value.value;
    else if (
      (mapping === 'number' || mapping === 'integer' || mapping === 'microliters') &&
      (value.kind === 'decimal' ||
        (mapping === 'microliters' && value.kind === 'quantity' && value.unit === 'uL'))
    ) {
      wire = numeric(value.value);
      if (mapping === 'integer' && !Number.isSafeInteger(wire)) wire = null;
    }
    const max = limits?.[field];
    if (wire === null || (typeof wire === 'number' && max !== undefined && wire > max))
      block(
        item,
        'CLL_UNSUPPORTED_VALUE',
        'Value cannot be represented within the verified contract for ' + field + '.',
      );
    else action[field] = wire;
  }
  for (const resource of o.resources) {
    supplied.add(resource.field);
    const id = prefix + 'field.' + resource.field;
    const item =
      obligations.find((i) => i.id === id) ?? obligation(resource.field, o.design.operation.span, id);
    item.dependencies = [prefix + 'field.' + resource.requirement];
    if (resource.status === 'hypothetical')
      block(
        item,
        'CLL_RESOURCE_UNBOUND',
        'Hypothetical plate for design only. Physical inventory is unbound.',
      );
    else {
      item.status = 'bound';
      action[resource.field] = resource.inventory.recordId;
    }
  }
  for (const d of o.derivations) {
    supplied.add(d.field);
    const id = prefix + 'field.' + d.field;
    const item = obligations.find((i) => i.id === id) ?? obligation(d.field, o.design.operation.span, id);
    item.dependencies = d.inputs.map((i) => prefix + (i.slot ? 'answer.' + i.slot : 'field.' + i.field));
    // The preview pipeline has no verified retained-volume or rounding contract.
    block(
      item,
      'CLL_DERIVED_PREVIEW',
      'Calculated for design only. Transfer and final volumes require verified event mapping.',
    );
  }
  for (const field of contract?.required ?? []) {
    if (!supplied.has(field) && !o.unresolved.some((u) => u.slot === field))
      block(
        obligation(field, o.design.operation.span, prefix + 'field.' + field),
        'CLL_PRECONDITION',
        'Preview requires an explicit value for ' + field + '.',
      );
  }
  for (const [i, issue] of o.unresolved.entries()) {
    block(
      obligation(
        issue.slot,
        issue.span,
        issue.code === 'CLL_DECISION' ? prefix + 'answer.' + issue.slot : prefix + 'issue.' + i,
      ),
      issue.code,
      issue.reason,
    );
  }
  const blockers = obligations.filter((item) => item.status === 'blocked');
  return {
    version: 1,
    objective: o.objective,
    revision: o.revision,
    purpose: 'event-preview',
    operation,
    implementation: contract
      ? { pipeline: 'scientist-intent-compile', revision: contract.revision, verifier: contract.verifier }
      : null,
    obligations,
    blockers,
    unresolved: o.unresolved,
    steps: [
      {
        operation,
        inputs: o.facts,
        references: o.references,
        requires: o.requirements,
        output: 'proposed-events',
      },
    ],
    action: blockers.length ? null : action,
    ready: blockers.length === 0,
    complete: false,
    applied: false,
  };
}

export function planDiagnostics(plan: ReturnType<typeof planObjective>, revision: string) {
  return plan.blockers
    .filter((item) => !['CLL_DECISION', 'CLL_REFERENCE', 'CLL_TYPE'].includes(item.code ?? ''))
    .map((item) => ({
      objective: plan.objective,
      revision,
      slot: item.field,
      code: item.code,
      reason: item.reason,
      span: item.span,
      blocks: 'event-preview',
      severity:
        item.code === 'CLL_PRECONDITION' || item.code === 'CLL_STATE_UNVERIFIED' ? 'decision' : 'error',
    }));
}

// A bounded geometry projection. No events, physical coordinates or stock are inferred.
export type DraftSeries = {
  rows: number;
  columns: number;
  direction: 'left_to_right' | 'right_to_left';
  points: number;
  lanes: number;
  replicates: number | null;
  sourceColumn: string | null;
  pointColumns: number[];
};

export type DraftLayout = DraftSeries | { kind: 'plate'; rows: number; columns: number };
function projectLayout(o: Objective): { layout: DraftLayout | null; blockers: string[] } {
  if (o.design.kind !== 'design' || !o.layoutProjection)
    return { layout: null, blockers: ['No layout projection for this operation.'] };
  const bindings = new Map(o.bindings.map((b) => [b.slot, b.value]));
  const resolve = (e?: Expression) => {
    const v = ungroup(e);
    return v?.kind === 'unknown' ? ungroup(bindings.get(v.value)) : v;
  };
  const field = (key: string) => {
    const fact = o.facts.find((f) => f.basis === 'statement' && f.field === key);
    return fact
      ? resolve(fact.value)
      : o.slots.some((s) => s.origin === 'contract' && s.name === key)
        ? resolve(bindings.get(key))
        : undefined;
  };
  const format = o.layoutFormat && field(o.layoutFormat);
  const grid =
    o.resources[0]?.grid ?? (format && format.kind === 'string' ? plateGrid(format.value.trim()) : undefined);
  if (o.layoutProjection === 'plate') {
    return grid
      ? { layout: { kind: 'plate', ...grid }, blockers: [] }
      : { layout: null, blockers: ['Choose a destination format with known dimensions.'] };
  }
  const dir = field('direction');
  const direction = dir?.kind === 'name' ? dir.value : undefined;
  const n = field('points');
  const points = n?.kind === 'decimal' ? Number(n.value) : 0;
  const copies = field('replicates');
  const replicates = copies?.kind === 'decimal' ? Number(copies.value) : null;
  const source = field('source');
  const column =
    source?.kind === 'call' && source.name === 'column_of'
      ? resolve((source.args.find((a) => a.name === 'column') ?? source.args[1])?.value)
      : undefined;
  const instrument = field('instrument');
  const channels =
    instrument?.kind === 'call' && instrument.name === 'pipette'
      ? resolve(instrument.args[0]?.value)
      : undefined;
  // One illustrative group. Independent source lanes do not count as replicates.
  const lanes =
    source?.kind === 'call' && source.name === 'column_of' && channels?.kind === 'decimal'
      ? Number(channels.value)
      : 1;
  const blockers: string[] = [];
  if (!grid) blockers.push('Choose a destination format with known dimensions.');
  if (direction !== 'left_to_right' && direction !== 'right_to_left')
    blockers.push('Specify a horizontal direction.');
  if (!Number.isSafeInteger(points) || points < 1) blockers.push('Specify the number of points.');
  else if (grid && points > grid.columns) blockers.push('The series exceeds the available columns.');
  if (
    !Number.isSafeInteger(lanes) ||
    lanes < 1 ||
    (replicates !== null && (!Number.isSafeInteger(replicates) || replicates < 1)) ||
    o.conflicts.some(
      (i) => i.slot === o.layoutFormat || /^(points|direction|replicates|instrument)(\.|$)/.test(i.slot),
    )
  )
    blockers.push('Correct the invalid layout inputs.');
  else if (grid && lanes * (replicates ?? 1) > grid.rows)
    blockers.push('Source lanes and replicates exceed the available rows.');
  if (blockers.length || !grid || (direction !== 'left_to_right' && direction !== 'right_to_left'))
    return { layout: null, blockers };
  return {
    layout: {
      ...grid,
      direction,
      points,
      lanes,
      replicates,
      sourceColumn: column?.kind === 'decimal' ? column.value : null,
      pointColumns: Array.from({ length: points }, (_, i) =>
        direction === 'right_to_left' ? points - i : i + 1,
      ),
    },
    blockers,
  };
}

// Planning is pure. A candidate is a relationship that could use a scoped
// identity. Neither its label nor this report confers access to storage.
export function planObjective(o: Objective) {
  const plan = logicalPlan(o);
  const link = (field: string) => ({ objective: o.objective, field });
  const provisional = o.concepts.flatMap((c) =>
    c.domain
      ? [
          {
            ...link(c.field),
            kind: 'material' as const,
            name: c.name,
            domain: c.domain,
            inferred: ['domain'],
            reason: c.reason,
            span: c.span,
            expiresAt: null,
            status: 'pending-host' as const,
          },
        ]
      : [],
  );
  if (
    'supplied' in plan &&
    plan.operation === 'INSERT PROVISIONAL' &&
    plan.target === 'material' &&
    plan.ready
  )
    provisional.push({
      ...link('name'),
      kind: 'material',
      name: plan.supplied.name!,
      domain: plan.supplied.domain!,
      inferred: [],
      reason: 'Explicit provisional material proposal.',
      span: o.design.span,
      expiresAt: null,
      status: 'pending-host',
    });
  const openFields = new Set(o.unresolved.map((u) => u.slot));
  const dependencies = [
    ...o.resources.flatMap((r) =>
      r.status === 'bound'
        ? [
            {
              ...link(r.field),
              classification: 'existing-binding',
              recordId: r.inventory.recordId,
              revision: r.inventory.revision,
              span: o.design.span,
            },
          ]
        : [],
    ),
    ...o.references.map((r) => ({
      ...link(
        o.facts.find((f) => f.span.start <= r.reference.span.start && f.span.end >= r.reference.span.end)
          ?.field ?? r.type,
      ),
      classification: 'existing-binding',
      recordId: r.id,
      revision: r.revision,
      span: r.reference.span,
    })),
    ...o.concepts.map((c) => ({
      ...link(c.field),
      ...c,
      classification: c.domain ? 'eligible-provisional' : 'symbolic-requirement',
    })),
    ...o.unresolved.map((u) => ({
      ...link(u.slot),
      classification: 'scientist-decision',
      reason: u.reason,
      span: u.span,
    })),
    ...plan.blockers
      .filter((b) => !openFields.has(b.field))
      .map((b) => ({
        ...link(b.field),
        classification:
          b.code === 'CLL_RESOURCE_UNBOUND'
            ? 'hypothetical-resource'
            : b.code === 'CLL_STATE_UNVERIFIED'
              ? 'symbolic-requirement'
              : b.code === 'CLL_PRECONDITION'
                ? 'scientist-decision'
                : 'unsupported-operation',
        reason: b.reason,
        span: b.span,
      })),
  ];
  const changes = [
    { revision: 1, operation: plan.operation, objective: o.objective },
    ...o.bindings.map((b) => ({
      revision: b.revision,
      operation: 'BIND',
      ...link(b.slot),
      value: b.value,
      invalidates: [
        ...new Set(
          plan.obligations
            .filter(
              (item) =>
                item.dependencies.includes(o.objective + '.answer.' + b.slot) || item.field === b.slot,
            )
            .map((item) => item.id),
        ),
      ],
    })),
    ...o.resources.flatMap((r, i) =>
      r.status === 'bound'
        ? [
            {
              operation: 'LINK',
              revision: o.bindings.length + 2 + i,
              ...link(r.field),
              recordId: r.inventory.recordId,
              recordRevision: r.inventory.revision,
              designId: r.inventory.designId,
              designRevision: r.inventory.designRevision,
              invalidates: [o.objective + '.field.' + r.field],
            },
          ]
        : [],
    ),
  ];
  const permanentBlockers = [
    ...new Set(dependencies.filter((d) => d.classification !== 'existing-binding').map((d) => d.field)),
    ...('gates' in plan ? plan.gates : ['biologist-approval']),
  ];
  const projection = projectLayout(o);
  const simulation = plan.action !== null && plan.ready;
  const review = {
    layoutProjection: o.layoutProjection,
    layout: projection.layout,
    stageBlockers: {
      layout: projection.blockers,
      simulation: simulation
        ? []
        : plan.blockers.length
          ? plan.blockers.map((b) => b.reason ?? b.field)
          : ['No event preview for this operation.'],
      execution: permanentBlockers,
    },
    resources: o.resources,
    derivations: o.derivations,
    dependencies,
    provisional,
    changes,
    permanentBlockers,
    readiness: {
      planning: !o.unresolved.some((i) => i.severity === 'error'),
      layout: projection.layout !== null,
      simulation,
      execution: false,
    },
  };
  return { ...plan, review };
}
