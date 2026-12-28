// Pure evaluation over one host-authorized, bounded snapshot. No source paths,
// permissions, executable callbacks or graph queries come from the document.
import type { StateReader } from './state.js';
import type { Document, Expression, Select, Span } from './ast.js';

export type Scalar = 'text' | 'boolean' | 'datetime' | 'decimal' | `[${string}]`;
type Missing = {
  reason:
    | 'unknown'
    | 'absent'
    | 'unmeasured'
    | 'inapplicable'
    | 'undisclosed'
    | 'unbound'
    | 'not-recorded'
    | 'unavailable';
};
export type Value = string | boolean | Missing;
export interface Row {
  key: string;
  values: Record<string, Value>;
  evidence: string[];
}
export interface Table {
  name: string;
  argument?: string;
  asOf?: string;
  fields: Record<string, Scalar>;
  rows: Row[];
}
export interface Snapshot {
  state?: StateReader;
  id: string;
  project: string;
  tables: Table[];
  relations: {
    name: string;
    from: string;
    to: string;
    edges: { from: string; to: string; evidence: string[] }[];
  }[];
  // Conversion factors to a common base within a declared dimension.
  units: Record<string, { dimension: string; scale: string }>;
}
export class ReadError extends Error {
  code: string;
  span: Span;
  constructor(code: string, message: string, span: Span) {
    super(message);
    this.code = code;
    this.span = span;
  }
}
function fail(at: { span: Span }, message = 'Incompatible expression types.', code = 'CLL_TYPE'): never {
  throw new ReadError(code, message, at.span);
}
function unavailable(at: { span: Span }): never {
  return fail(at, 'No accessible read binding.', 'CLL_UNAVAILABLE');
}
function limit(at: { span: Span }): never {
  return fail(at, 'Read budget exceeded.', 'CLL_LIMIT');
}
const absent: Missing = { reason: 'absent' },
  unknown: Missing = { reason: 'unknown' };
const missing = (v: Value): v is Missing => typeof v === 'object';
type Scope = Map<string, Table>;
type RecordSet = { count?: number; bindings: Map<string, Row>; evidence: string[] };
type Expr = { type: Scalar | '?'; get: (r: RecordSet) => Value };
const own = <T>(obj: Record<string, T>, key: string) => (Object.hasOwn(obj, key) ? obj[key] : undefined);

// Exact decimals. Reject non-terminating quotients instead of rounding them.
function decimal(s: string, e: Expression) {
  if (s.length > 128 || !/^-?\d+(\.\d+)?$/.test(s)) fail(e, 'Invalid or oversized decimal.');
  return { n: BigInt(s.replace('.', '')), d: 10n ** BigInt(s.split('.')[1]?.length ?? 0) };
}
function render(n: bigint, d: bigint, e: Expression) {
  if (!d) fail(e, 'Division by zero.');
  const sign = n < 0n !== d < 0n ? '-' : '';
  if (n < 0n) n = -n;
  if (d < 0n) d = -d;
  let s = String(n / d);
  n %= d;
  if (n) s += '.';
  while (n && s.length < 127) {
    n *= 10n;
    s += String(n / d);
    n %= d;
  }
  if (n || s.length > 127) fail(e, 'Result exceeds exact decimal precision.');
  return s === '0' ? '0' : sign + s;
}
function calculate(a: string, b: string, op: string, e: Expression) {
  const x = decimal(a, e),
    y = decimal(b, e);
  const l = x.n * y.d,
    r = y.n * x.d;
  switch (op) {
    case '+':
      return render(l + r, x.d * y.d, e);
    case '-':
      return render(l - r, x.d * y.d, e);
    case '*':
      return render(x.n * y.n, x.d * y.d, e);
    case '/':
      return render(l, r, e);
    case 'MOD':
      if (x.n % x.d || y.n % y.d || r <= 0n) fail(e, 'MOD needs integers and a positive divisor.');
      return render(((l % r) + r) % r, x.d * y.d, e);
    default:
      return l === r ? 0 : l < r ? -1 : 1;
  }
}
function compare(a: Value, b: Value, type: Expr['type'], e: Expression) {
  if (missing(a) || missing(b)) return missing(a) ? (missing(b) ? 0 : 1) : -1;
  if (type === 'decimal' || type.startsWith('[')) return Number(calculate(String(a), String(b), 'cmp', e));
  if (type === 'datetime') {
    const x = Date.parse(String(a)),
      y = Date.parse(String(b));
    if (!Number.isFinite(x - y)) fail(e, 'Invalid instant.');
    return x - y;
  }
  return a === b ? 0 : a < b ? -1 : 1;
}
function predicate(x: Expr, e: Expression) {
  if (x.type !== 'boolean' && x.type !== '?') fail(e, 'Expected a predicate.');
  return x;
}
function compile(e: Expression, scope: Scope, snapshot: Snapshot, depth = 0): Expr {
  if (depth > 96) limit(e);
  const sub = (v: Expression) => compile(v, scope, snapshot, depth + 1);
  const unit = (t: string) => own(snapshot.units, t.slice(1, -1)) ?? fail(e, 'Unknown unit.');
  switch (e.kind) {
    case 'group':
      return sub(e.value);
    case 'boolean':
    case 'string':
      return { type: e.kind === 'string' ? 'text' : 'boolean', get: () => e.value };
    case 'decimal':
    case 'quantity': {
      const type: Scalar = e.kind === 'quantity' ? `[${e.unit}]` : 'decimal';
      if (e.kind === 'quantity') unit(type);
      decimal(e.value, e);
      return { type, get: () => e.value };
    }
    case 'unknown':
      return { type: '?', get: () => unknown };
    case 'field': {
      if (e.object.kind !== 'name') fail(e, 'Expected alias.field.');
      const alias = e.object.value;
      const type = own(scope.get(alias)?.fields ?? {}, e.name) ?? unavailable(e);
      return {
        type,
        get: (r) => {
          const row = r.bindings.get(alias);
          return row ? (own(row.values, e.name) ?? absent) : { reason: 'unbound' };
        },
      };
    }
    case 'call': {
      const arg = e.args[0]?.value;
      if (arg?.kind !== 'name' || e.args.some((a) => a.name !== null)) fail(e, 'Expected a position alias.');
      if (
        e.name === 'eligible' &&
        e.args.length === 2 &&
        e.args[1]?.value.kind === 'reference' &&
        e.args[1].value.form === 'alias'
      ) {
        return predicate(
          sub({ kind: 'field', object: arg, name: 'eligible_' + e.args[1].value.value, span: e.span }),
          e,
        );
      }
      if ((e.name === 'unused' || e.name === 'occupied') && e.args.length === 1)
        return predicate(sub({ kind: 'field', object: arg, name: e.name, span: e.span }), e);
      return unavailable(e);
    }
    case 'unary': {
      const x = sub(e.operand);
      if (e.operator === 'NOT') predicate(x, e);
      else if (x.type !== 'decimal' && !x.type.startsWith('[') && x.type !== '?') fail(e);
      return {
        type: x.type,
        get: (r) => {
          const a = x.get(r);
          return missing(a)
            ? a
            : e.operator === 'NOT'
              ? !a
              : render(-decimal(String(a), e).n, decimal(String(a), e).d, e);
        },
      };
    }
    case 'binary':
      break;
    default:
      return fail(e, 'Unsupported scalar expression.', 'CLL_UNSUPPORTED');
  }
  const op = e.operator;
  if (op === 'IN') {
    const list = e.right;
    if (
      list.kind !== 'call' ||
      list.name !== 'list' ||
      list.args.some((a) => a.name !== null) ||
      list.args.length > 128
    )
      fail(e, 'IN requires list(...).');
    const target = sub(e.left);
    const tests = list.args.map((a) => sub(a.value));
    for (const item of tests)
      if (item.type !== target.type && item.type !== '?' && target.type !== '?') fail(e);
    return {
      type: 'boolean',
      get: (r) => {
        let found: Value = false;
        const a = target.get(r);
        for (const test of tests) {
          const v = test.get(r);
          if (missing(v) || missing(a)) found = unknown;
          else if (compare(a, v, target.type, e) === 0) return true;
        }
        return found;
      },
    };
  }
  const x = sub(e.left),
    y = sub(e.right);
  if (op === 'AND' || op === 'OR') {
    predicate(x, e.left);
    predicate(y, e.right);
    const dominates = op === 'OR';
    return {
      type: 'boolean',
      get: (r) => {
        const a = x.get(r);
        if (a === dominates) return dominates;
        const b = y.get(r);
        return b === dominates ? dominates : missing(a) || missing(b) ? unknown : !dominates;
      },
    };
  }
  const t = x.type === '?' ? y.type : x.type;
  const cmp = ['=', '!=', '>', '>=', '<', '<='].includes(op);
  let convert = (v: string) => v;
  let normalizeLeft = (v: Value) => v;
  let type: Expr['type'] = cmp ? 'boolean' : t;
  if (!cmp && t !== 'decimal' && !t.startsWith('[') && t !== '?') fail(e);
  if (cmp && t === 'boolean' && !['=', '!='].includes(op)) fail(e);
  if (op === '*' || op === '/') {
    if (y.type === 'decimal') type = x.type;
    else if (op === '*' && x.type === 'decimal') type = y.type;
    else fail(e, 'Unsupported dimension arithmetic.');
  } else if (x.type !== y.type && x.type !== '?' && y.type !== '?') {
    if (!x.type.startsWith('[') || !y.type.startsWith('[')) fail(e);
    const a = unit(x.type),
      b = unit(y.type);
    if (a.dimension !== b.dimension) fail(e, 'Incompatible dimensions.');
    // Compare in the common base. Converting one hour to days would require rounding.
    if (cmp) {
      normalizeLeft = (v) => String(calculate(String(v), a.scale, '*', e));
      convert = (v) => String(calculate(v, b.scale, '*', e));
    } else convert = (v) => String(calculate(String(calculate(v, b.scale, '*', e)), a.scale, '/', e));
  }
  if (op === 'MOD' && t !== 'decimal') fail(e);
  return {
    type,
    get: (r) => {
      const a = x.get(r),
        raw = y.get(r);
      if (missing(a) || missing(raw)) return unknown;
      const b = typeof raw === 'string' ? convert(raw) : raw;
      if (!cmp) return String(calculate(String(a), String(b), op, e));
      const c = compare(normalizeLeft(a), b, t, e);
      return op === '='
        ? c === 0
        : op === '!='
          ? c !== 0
          : op === '>'
            ? c > 0
            : op === '>='
              ? c >= 0
              : op === '<'
                ? c < 0
                : c <= 0;
    },
  };
}

export function checkReadDocument(document: Document) {
  if (document.version !== '0.1')
    throw new ReadError('CLL_UNSUPPORTED', 'Unsupported CLL AST version.', document.span);
  const insert = document.statements.find((s) => ['insert', 'update', 'retire'].includes(s.kind));
  if (insert)
    throw new ReadError(
      'CLL_UNSUPPORTED',
      `Use check or explain plan for ${insert.kind.toUpperCase()} proposals.`,
      insert.span,
    );
}

export function readCll(document: Document, snapshot: Snapshot) {
  checkReadDocument(document);
  const views = new Map<string, Table>();
  const results = [];
  let work = 0,
    complete = true;
  function charge(at: { span: Span }, amount = 1) {
    if ((work += amount) > 100000) limit(at);
  }
  function source(e: Expression, time: string | undefined): Table {
    if (e.kind === 'name' && views.has(e.value)) {
      const table = views.get(e.value)!;
      if (time !== undefined && time !== table.asOf) unavailable(e);
      return table;
    }
    if (e.kind !== 'call' && e.kind !== 'name') return unavailable(e);
    const name = e.kind === 'call' ? e.name : e.value;
    const args = e.kind === 'call' ? e.args : [];
    const arg = args[0]?.value;
    if (args.length > 1 || args[0]?.name || (arg && (arg.kind !== 'reference' || arg.form !== 'alias')))
      return unavailable(e);
    const tables = snapshot.tables.filter(
      (t) => t.name === name && t.argument === arg?.value && t.asOf === time,
    );
    if (tables.length !== 1) return unavailable(e);
    return tables[0]!;
  }
  function select(q: Select) {
    if (q.joins.length > 8 || q.columns.length > 64 || q.order.length > 16) limit(q);
    const time =
      q.asOf === null
        ? undefined
        : q.asOf.kind === 'reference' && q.asOf.form === 'alias'
          ? q.asOf.value
          : unavailable(q.asOf);
    const base = source(q.from, time);
    const scope: Scope = new Map([[q.alias, base]]);
    charge(q, base.rows.length);
    let rows: RecordSet[] = base.rows.map((row) => ({
      bindings: new Map([[q.alias, row]]),
      evidence: row.evidence,
    }));
    for (const join of q.joins) {
      const right = source(join.source, time);
      if (scope.has(join.alias)) fail(join, 'Duplicate alias.');
      if (right.asOf !== base.asOf) fail(join, 'Join sources must share a snapshot.');
      charge(join, right.rows.length * (rows.length + 1));
      const condition = join.condition;
      const edges = new Map<string, string[][]>();
      let via: string | undefined;
      if (typeof condition === 'string') {
        const links = snapshot.relations.filter((r) => r.name === condition && r.to === right.name);
        const matches = [...scope].flatMap(([alias, t]) =>
          links.filter((l) => l.from === t.name).map((link) => ({ alias, link })),
        );
        if (matches.length !== 1) unavailable(join);
        via = matches[0]!.alias;
        for (const edge of matches[0]!.link.edges) {
          charge(join);
          const key = JSON.stringify([edge.from, edge.to]);
          if (!edges.has(key)) edges.set(key, []);
          edges.get(key)!.push(edge.evidence);
        }
      }
      scope.set(join.alias, right);
      const on =
        condition && typeof condition !== 'string'
          ? predicate(compile(condition, scope, snapshot), condition)
          : null;
      if (on && condition && typeof condition !== 'string') {
        const aliases = new Set<string>();
        function visit(v: Expression) {
          if (v.kind === 'name') aliases.add(v.value);
          if (v.kind === 'binary') {
            visit(v.left);
            visit(v.right);
          }
          if (v.kind === 'field') visit(v.object);
          if (v.kind === 'group') visit(v.value);
          if (v.kind === 'unary') visit(v.operand);
          if (v.kind === 'call') for (const arg of v.args) visit(arg.value);
        }
        visit(condition);
        if (!aliases.has(join.alias) || aliases.size < 2)
          fail(condition, 'ON must reference both sides. Use CROSS JOIN for a product.');
      }
      const next: RecordSet[] = [];
      const matched = new Set<number>();
      for (const left of rows) {
        let any = false;
        for (const [index, row] of right.rows.entries()) {
          const bindings = new Map(left.bindings).set(join.alias, row);
          charge(join, left.evidence.length + row.evidence.length);
          const evidence = [...left.evidence, ...row.evidence];
          const pair = { bindings, evidence };
          const pass = on?.get(pair) ?? true;
          if (missing(pass)) complete = false;
          if (pass !== true) continue;
          const proofs = via ? (edges.get(JSON.stringify([bindings.get(via)?.key, row.key])) ?? []) : [[]];
          for (const proof of proofs) {
            charge(join, 1 + proof.length + evidence.length);
            next.push({ bindings, evidence: [...new Set(evidence.concat(proof))] });
            matched.add(index);
            any = true;
          }
        }
        if (!any && (join.mode === 'LEFT' || join.mode === 'FULL')) next.push(left);
      }
      if (join.mode === 'RIGHT' || join.mode === 'FULL')
        for (const [index, row] of right.rows.entries()) {
          if (!matched.has(index))
            next.push({ bindings: new Map([[join.alias, row]]), evidence: row.evidence });
        }
      rows = next;
    }
    const filter = q.where ? predicate(compile(q.where, scope, snapshot), q.where) : null;
    const isCount = (e: Expression) => e.kind === 'call' && e.star && e.name === 'COUNT';
    const grouped = !!q.groupBy || q.columns.some(isCount) || q.order.some((o) => isCount(o.value));
    const key = (e: Expression) =>
      e.kind === 'field' && e.object.kind === 'name'
        ? e.object.value + '.' + e.name
        : fail(e, 'Group by an alias.field.');
    const groups = q.groupBy ?? [];
    if (groups.length > 16) limit(q);
    const keys = new Set(groups.map(key));
    const groupExpr = groups.map((e) => compile(e, scope, snapshot));
    function project(e: Expression): Expr {
      if (isCount(e)) return { type: 'decimal', get: (r) => String(r.count) };
      if (grouped && !keys.has(key(e))) fail(e, 'Include each non-aggregate field in GROUP BY.');
      return compile(e, scope, snapshot);
    }
    const order = q.order.map((o) => ({ ...o, expr: project(o.value) }));
    const columns = q.columns.map((e, index) => {
      if (!grouped && e.kind === 'name') {
        const table = scope.get(e.value) ?? unavailable(e);
        return {
          name: e.value,
          type: 'record',
          table,
          get: (r: RecordSet) => {
            const row = r.bindings.get(e.value);
            if (!row) return { reason: 'unbound' };
            const keys = Object.keys(table.fields);
            charge(e, keys.length);
            return Object.fromEntries(keys.map((k) => [k, own(row.values, k) ?? absent]));
          },
        };
      }
      const expr = project(e);
      return {
        ...expr,
        name: q.columnAliases?.[index] ?? (e.kind === 'field' ? e.name : isCount(e) ? 'count' : null),
        table: null,
      };
    });
    charge(q, rows.length * (columns.length + order.length));
    rows = rows.filter((r) => {
      const v = filter?.get(r) ?? true;
      if (missing(v)) complete = false;
      return v === true;
    });
    if (grouped) {
      charge(q, rows.length * (1 + groups.length));
      const buckets = new Map<string, RecordSet>();
      if (!groups.length) buckets.set('[]', { bindings: new Map(), count: 0, evidence: [] });
      for (const r of rows) {
        const id = JSON.stringify(groupExpr.map((g) => g.get(r)));
        let bucket = buckets.get(id);
        if (!bucket) {
          bucket = { bindings: r.bindings, count: 0, evidence: [] };
          buckets.set(id, bucket);
        }
        bucket.count!++;
        charge(q, r.evidence.length);
        bucket.evidence.push(...r.evidence);
      }
      rows = [...buckets.values()];
    }
    const selected = rows.map((r) => ({ r, keys: order.map((o) => o.expr.get(r)) }));
    if (order.length)
      selected.sort((a, b) => {
        for (const [i, o] of order.entries()) {
          const x = a.keys[i]!,
            y = b.keys[i]!;
          const c = compare(x, y, o.expr.type, o.value);
          if (c) return missing(x) || missing(y) || o.direction !== 'DESC' ? c : -c;
        }
        return 0;
      });
    if (q.limit !== undefined && selected.length > q.limit) selected.length = q.limit;
    const output = selected.map(({ r }) => ({ values: columns.map((c) => c.get(r)), evidence: r.evidence }));
    return { columns, selected, output, base };
  }
  for (const [statement, s] of document.statements.entries()) {
    if (s.kind === 'use') {
      if (statement !== 0 || s.project.form !== 'alias' || snapshot.project !== s.project.value)
        unavailable(s);
      continue;
    }
    if (
      s.kind === 'inspect' &&
      s.command === 'SHOW' &&
      s.target !== null &&
      ['FACTS', 'ASSUMPTIONS', 'PROVENANCE', 'LINEAGE', 'HISTORY', 'COMPOSITION'].includes(s.topic)
    ) {
      const state = snapshot.state;
      if (!state || state.project !== snapshot.project || state.snapshot !== snapshot.id) unavailable(s);
      const result = state.inspect(s.topic, s.target, (cost) => charge(s, cost)) ?? unavailable(s);
      if (result.gaps.length) complete = false;
      results.push({
        kind: 'inspection' as const,
        statement,
        snapshot: snapshot.id,
        asOf: state.asOf,
        topic: s.topic,
        target: s.target,
        complete: !result.gaps.length,
        ...result,
      });
      continue;
    }
    if (s.kind !== 'view' && s.kind !== 'select') fail(s, 'Expected a read statement.', 'CLL_UNSUPPORTED');
    const q = s.kind === 'view' ? s.query : s;
    const { columns, selected, output, base } = select(q);
    if (s.kind === 'view') {
      if (views.has(s.name) || snapshot.tables.some((t) => t.name === s.name))
        fail(s, 'Duplicate view name.');
      const first = columns[0]!;
      if (columns.length === 1 && first.table && first.name) {
        const alias = first.name;
        views.set(s.name, {
          ...first.table,
          rows: selected.map(({ r }) => {
            const row = r.bindings.get(alias) ?? fail(s, 'Cannot bind an unmatched record as a view.');
            return { ...row, evidence: r.evidence };
          }),
        });
      } else {
        const fields: Record<string, Scalar> = Object.create(null);
        for (const c of columns) {
          if (!c.name || c.table || Object.hasOwn(fields, c.name) || c.type === '?')
            fail(s, 'A view needs one record or distinct named fields.');
          fields[c.name] = c.type as Scalar;
        }
        views.set(s.name, {
          name: s.name,
          fields,
          ...(base.asOf ? { asOf: base.asOf } : {}),
          rows: output.map((row, i) => ({
            key: String(i),
            values: Object.fromEntries(columns.map((c, j) => [c.name!, row.values[j] as Value])),
            evidence: row.evidence,
          })),
        });
      }
    } else
      results.push({
        statement,
        kind: 'select' as const,
        snapshot: snapshot.id,
        asOf: base.asOf ?? null,
        columns: columns.map(({ name, type }) => ({ name, type })),
        rows: output,
      });
  }
  return structuredClone({ complete, results });
}
