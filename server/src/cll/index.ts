import type {
  Argument,
  Call,
  Diagnostic,
  Document,
  Expression,
  Reference,
  Requirement,
  Select,
  Span,
  Statement,
} from './ast.js';
export type * from './ast.js';

const declarationTopics = ['ASSUMPTIONS', 'UNRESOLVED', 'CONFLICTS', 'FACTS', 'REQUIREMENTS'];
const referenceTopics = ['LINEAGE', 'COMPOSITION', 'PROVENANCE', 'DEVIATIONS'];
const keywords = new Set([
  ...declarationTopics,
  ...referenceTopics,
  ...(
    'USE PROJECT OPEN FOR DESIGN USING FROM ON WITH REQUIRE EACH IN SATISFIES AT BIND DEFINE VIEW AS ' +
    'SELECT OF WHERE ORDER BY ASC DESC EXPLAIN INTENT PLAN SHOW TYPES OPERATIONS DESCRIBE TYPE OPERATION ' +
    'OR AND NOT MOD TRUE FALSE JOIN INNER LEFT RIGHT FULL OUTER CROSS VIA'
  ).split(' '),
]);
const comparisons = ['=', '!=', '<', '<=', '>', '>=', 'IN'];
const encoder = new TextEncoder();

export class CllSyntaxError extends SyntaxError {
  diagnostic: Diagnostic;
  constructor(source: string, token: Token, expected: string[], message?: string, code = 'CLL_SYNTAX') {
    super(message ?? 'Expected ' + expected.join(' or ') + ', found ' + (token.raw || 'end of input'));
    const lines = source.slice(0, token.offset).split('\n');
    this.diagnostic = {
      code,
      message: this.message,
      span: token.span,
      expected,
      line: lines.length,
      column: Array.from(lines.at(-1)!).length + 1,
    };
  }
}

type Token = {
  kind: string;
  raw: string;
  span: Span;
  offset: number;
  indent?: number;
  tight?: boolean;
  separate?: boolean;
};

// Retain original spelling and trivia for formatting. The parser sees only significant tokens.
function lex(source: string) {
  const all: Token[] = [],
    tokens: Token[] = [];
  const comments: Document['comments'] = [];
  const pattern =
    /[ \t\r\n]+|--[^\n]*|[A-Za-z_][A-Za-z_0-9]*|[0-9]+(?:\.[0-9]+)?|"(?:[^"\\\x00-\x1f]|\\(?:["\\/bfnrt]|u[0-9a-fA-F]{4}))*"|!=|<=|>=|[<>=@?()[\].,;+*/-]/uy;
  let offset = 0,
    bytes = 0;
  while (offset < source.length) {
    pattern.lastIndex = offset;
    const match = pattern.exec(source);
    const raw = match?.[0] ?? String.fromCodePoint(source.codePointAt(offset)!);
    const end = bytes + encoder.encode(raw).length;
    const token: Token = { raw, kind: raw, offset, span: { start: bytes, end } };
    if (!match)
      throw new CllSyntaxError(
        source,
        token,
        [],
        raw === '"' ? 'Malformed or unterminated JSON string' : 'Unexpected character ' + raw,
        'CLL_LEX',
      );
    bytes = end;
    offset += raw.length;
    if (/^[ \t\r\n]/.test(raw)) continue;
    if (all.length >= 100000)
      throw new CllSyntaxError(source, token, [], 'Document exceeds 100000 tokens', 'CLL_LIMIT');
    all.push(token);
    if (raw.startsWith('--')) {
      token.kind = 'comment';
      comments.push({ text: raw, span: token.span });
      continue;
    }
    if (/^[A-Za-z_]/.test(raw)) token.kind = keywords.has(raw.toUpperCase()) ? raw.toUpperCase() : 'name';
    else if (/^[0-9]/.test(raw)) token.kind = 'number';
    else if (raw.startsWith('"')) token.kind = 'string';
    tokens.push(token);
  }
  tokens.push({ kind: 'eof', raw: '', offset, span: { start: bytes, end: bytes } });
  return { all, tokens, comments, bytes };
}

// The qualification profile has no path into ordinary document acceptance.
export type Proposal = {
  operation: 'INSERT' | 'RECORD';
  target: string;
  columns: string[];
  input: Expression[][] | Select;
};
function parse(source: string, proposalMode = false) {
  const { all, tokens, comments, bytes } = lex(source);
  let i = 0,
    depth = 0;
  const current = () => tokens[i]!;
  const is = (kind: string) => current().kind === kind;
  const start = () => current().span.start;
  const span = (from: number): Span => ({ start: from, end: tokens[i - 1]!.span.end });
  function take(...allowed: string[]) {
    const token = current();
    if (!allowed.includes(token.kind)) throw new CllSyntaxError(source, token, allowed);
    i++;
    return token;
  }
  function eat(kind: string) {
    if (!is(kind)) return false;
    i++;
    return true;
  }
  const name = () => take('name').raw;
  function reference(): Reference {
    const from = take('@').span.start;
    const key = take('name', 'string');
    return {
      kind: 'reference',
      form: key.kind === 'string' ? 'key' : 'alias',
      value: key.kind === 'string' ? JSON.parse(key.raw) : key.raw,
      span: span(from),
    };
  }
  function list<T>(item: () => T) {
    const result = [item()];
    while (eat(',')) result.push(item());
    return result;
  }
  function args(namedOnly: boolean, prior: Argument[] = []): Argument[] {
    const seen = new Set(prior.map((a) => a.name));
    const wrap = namedOnly;
    let first = true;
    return list(() => {
      const t = current();
      if (!first && wrap) t.indent = 9;
      first = false;
      let key: string | null = null;
      if (namedOnly || (is('name') && tokens[i + 1]?.kind === '=')) {
        key = name();
        if (seen.has(key))
          throw new CllSyntaxError(source, t, [], 'Duplicate argument ' + key, 'CLL_DUPLICATE');
        seen.add(key);
        take('=');
        namedOnly = true;
      }
      const value = key === null ? sum() : expression();
      return { kind: 'argument', name: key, value, span: span(t.span.start) };
    });
  }
  function call(from: number, id: string): Call {
    let values: Argument[] = [];
    if (eat('(')) {
      if (!is(')')) values = args(false);
      take(')');
    }
    return { kind: 'call', name: id, args: values, span: span(from) };
  }
  function atom(): Expression {
    const from = start();
    if (is('@')) return reference();
    if (eat('?')) return { kind: 'unknown', value: name(), span: span(from) };
    if (eat('(')) {
      const value = expression();
      take(')');
      return { kind: 'group', value, span: span(from) };
    }
    if (is('number')) {
      const value = take('number').raw;
      if (!eat('[')) return { kind: 'decimal', value, span: span(from) };
      const unit = name();
      take(']');
      return { kind: 'quantity', value, unit, span: span(from) };
    }
    if (is('string')) return { kind: 'string', value: JSON.parse(take('string').raw), span: span(from) };
    if (is('TRUE') || is('FALSE'))
      return { kind: 'boolean', value: take('TRUE', 'FALSE').kind === 'TRUE', span: span(from) };
    if (!is('name')) throw new CllSyntaxError(source, current(), ['expression']);
    const id = name();
    return is('(') ? call(from, id) : { kind: 'name', value: id, span: span(from) };
  }
  function limit() {
    if (++depth > 96)
      throw new CllSyntaxError(source, current(), [], 'Expression nesting exceeds 96', 'CLL_LIMIT');
  }
  function unary(): Expression {
    limit();
    const from = start();
    let result: Expression;
    if (is('-')) {
      take('-').tight = true;
      result = { kind: 'unary', operator: '-', operand: unary(), span: span(from) };
    } else {
      result = atom();
      while (eat('.')) result = { kind: 'field', object: result, name: name(), span: span(from) };
    }
    depth--;
    return result;
  }
  function binary(next: () => Expression, operators: string[]): Expression {
    const from = start();
    let left = next();
    while (operators.includes(current().kind)) {
      const operator = take(...operators).kind;
      const right = next();
      left = { kind: 'binary', operator, left, right, span: span(from) };
      if (operators === comparisons) break;
    }
    return left;
  }
  const product = () => binary(unary, ['*', '/', 'MOD']);
  const sum = () => binary(product, ['+', '-']);
  function negation(): Expression {
    if (!is('NOT')) return binary(sum, comparisons);
    limit();
    const from = take('NOT').span.start;
    const operand = negation();
    depth--;
    return { kind: 'unary', operator: 'NOT', operand, span: span(from) };
  }
  const conjunction = () => binary(negation, ['AND']);
  function expression(): Expression {
    return binary(conjunction, ['OR']);
  }

  function clause(kind: string, indent: number) {
    if (!is(kind)) return false;
    take(kind).indent = indent;
    return true;
  }
  function select(indent = 0): Select {
    const from = take('SELECT').span.start;
    // The wildcard is only legal inside the projection or ordering aggregate.
    function projection(): Expression {
      const t = current();
      if (
        is('name') &&
        t.raw.toUpperCase() === 'COUNT' &&
        tokens[i + 1]?.kind === '(' &&
        tokens[i + 2]?.kind === '*'
      ) {
        word('COUNT');
        take('(');
        take('*');
        take(')');
        return { kind: 'call', name: 'COUNT', args: [], star: true, span: span(t.span.start) };
      }
      return expression();
    }
    const columnAliases: (string | null)[] = [];
    const columns = list(() => {
      const e = projection();
      const alias = eat('AS') ? name() : null;
      if (alias && columnAliases.includes(alias))
        throw new CllSyntaxError(source, current(), [], 'Duplicate column alias ' + alias);
      columnAliases.push(alias);
      return e;
    });
    take('FROM').indent = indent;
    const collection = expression();
    take('AS');
    const alias = name();
    const joins: Select['joins'] = [];
    const modes = ['INNER', 'LEFT', 'RIGHT', 'FULL', 'CROSS'] as const;
    while (is('JOIN') || modes.some(is)) {
      const pos = start();
      current().indent = indent;
      const mode = is('JOIN') ? 'INNER' : (take(...modes).kind as Select['joins'][number]['mode']);
      if (mode !== 'INNER' && mode !== 'CROSS') eat('OUTER');
      take('JOIN');
      const source = expression();
      take('AS');
      const right = name();
      const condition = mode === 'CROSS' ? null : take('ON', 'VIA').kind === 'ON' ? expression() : name();
      joins.push({ mode, source, alias: right, condition, span: span(pos) });
    }
    let asOf = null;
    if (clause('AS', indent)) {
      take('OF');
      asOf = expression();
    }
    const where = clause('WHERE', indent) ? expression() : null;
    let groupBy: Expression[] | undefined;
    if (word('GROUP', true)) {
      tokens[i - 1]!.indent = indent;
      take('BY');
      groupBy = list(expression);
    }
    const order: Select['order'] = [];
    if (clause('ORDER', indent)) {
      take('BY');
      do {
        const pos = start();
        const value = projection();
        const direction = eat('ASC') ? 'ASC' : eat('DESC') ? 'DESC' : null;
        order.push({ value, direction, span: span(pos) });
      } while (eat(','));
    }
    let limit: number | undefined;
    if (word('LIMIT', true)) {
      tokens[i - 1]!.indent = indent;
      const n = current();
      if (!/^[0-9]+$/.test(n.raw) || !Number.isSafeInteger(Number(n.raw)))
        throw new CllSyntaxError(source, n, ['nonnegative integer']);
      limit = Number(n.raw);
      i++;
    }
    return {
      kind: 'select',
      columns,
      ...(columnAliases.some(Boolean) ? { columnAliases } : {}),
      from: collection,
      alias,
      joins,
      asOf,
      where,
      order,
      ...(groupBy ? { groupBy } : {}),
      ...(limit === undefined ? {} : { limit }),
      span: span(from),
    };
  }
  function design(): Statement {
    const from = take('DESIGN').span.start;
    const id = name();
    take('USING').indent = 4;
    const opStart = start();
    const operation = call(opStart, name());
    const input = clause('FROM', 4) ? expression() : null;
    const on = clause('ON', 4) ? expression() : null;
    const options = clause('WITH', 4) ? args(true, operation.args) : [];
    const requirements: Requirement[] = [];
    while (is('REQUIRE')) {
      const pos = start();
      take('REQUIRE').indent = 4;
      let each = null;
      if (eat('EACH')) {
        const variable = name();
        take('IN');
        each = { name: variable, collection: expression() };
      }
      take('SATISFIES').indent = 8;
      const predicate = expression();
      const at = clause('AT', 8) ? expression() : null;
      requirements.push({ kind: 'requirement', each, predicate, at, span: span(pos) });
    }
    return { kind: 'design', name: id, operation, from: input, on, options, requirements, span: span(from) };
  }
  // These are keywords only in specific statement positions. Existing identifiers stay valid.
  function word(expected: string, optional = false) {
    const token = current();
    if (!is('name') || token.raw.toUpperCase() !== expected) {
      if (optional) return false;
      throw new CllSyntaxError(source, token, [expected]);
    }
    token.raw = expected;
    i++;
    return true;
  }
  function writeTarget() {
    const t = take('name', 'PROJECT');
    return { name: t.kind === 'PROJECT' ? 'study' : t.raw, span: t.span };
  }
  function column() {
    const token = take('name');
    return { name: token.raw, span: token.span };
  }
  function fields() {
    const seen = new Set<string>();
    return list(() => {
      const token = current();
      const field = column();
      if (seen.has(field.name))
        throw new CllSyntaxError(source, token, [], 'Duplicate field ' + field.name, 'CLL_DUPLICATE');
      seen.add(field.name);
      return field;
    });
  }
  function readAnchor() {
    if (!word('ANCHOR', true)) return {};
    const id = JSON.parse(take('string').raw);
    if (!/^hit-[a-f0-9]{32}$/.test(id))
      throw new CllSyntaxError(
        source,
        current(),
        [],
        'Use the anchor from SEARCH ontology or SEARCH vendors.',
      );
    return { anchor: id as string };
  }
  function insert(from: number): Statement {
    const provisional = word('PROVISIONAL', true);
    word('INTO');
    const target = writeTarget();
    current().separate = true;
    take('(');
    const columns = fields();
    take(')');
    const valuesToken = current();
    word('VALUES');
    valuesToken.indent = 4;
    current().separate = true;
    take('(');
    const values = list(expression);
    if (columns.length !== values.length)
      throw new CllSyntaxError(source, current(), [], 'Column and value counts differ');
    take(')');
    const anchor = readAnchor();
    const alias = eat('AS') ? name() : null;
    const returning = word('RETURNING', true) ? fields() : [];
    return {
      kind: 'insert',
      ...anchor,
      provisional,
      target,
      columns,
      values,
      name: alias,
      returning,
      span: span(from),
    };
  }
  function statement(): Statement {
    const from = start();
    const libraryCommand = current().raw.toUpperCase();
    const topic = tokens[i + 1]?.raw.toUpperCase() ?? '';
    if (
      (libraryCommand === 'SEARCH' && topic === 'LIBRARY') ||
      (libraryCommand === 'DESCRIBE' && ['DOCUMENT', 'FIGURE', 'TABLE'].includes(topic)) ||
      (libraryCommand === 'SHOW' &&
        [
          'LIBRARY',
          'COLLECTIONS',
          'DOCUMENT_TYPES',
          'VERSIONS',
          'CITATIONS',
          'PARTS',
          'FIGURES',
          'TABLES',
          'REFERENCES',
          'SECTIONS',
        ].includes(topic))
    ) {
      if (libraryCommand === 'SEARCH') word('SEARCH');
      else take(libraryCommand);
      word(topic);
      let target: Reference | string | null = null;
      if (libraryCommand === 'SEARCH') {
        take('FOR');
        target = String(JSON.parse(take('string').raw)).trim();
        if (!target) throw new CllSyntaxError(source, current(), ['search text']);
      } else if (!['LIBRARY', 'COLLECTIONS', 'DOCUMENT_TYPES'].includes(topic)) {
        if (libraryCommand === 'SHOW') take('OF');
        target = reference();
        if (target.form !== 'key') throw new CllSyntaxError(source, current(), ['document ID']);
      }
      const result: Extract<Statement, { kind: 'inspect' }> = {
        kind: 'inspect',
        command: libraryCommand === 'DESCRIBE' ? 'DESCRIBE' : 'SHOW',
        topic,
        target,
        span: span(from),
      };
      const integer = (min: number) => {
        const n = current();
        if (!/^[0-9]+$/.test(n.raw) || !Number.isSafeInteger(Number(n.raw)) || Number(n.raw) < min)
          throw new CllSyntaxError(source, n, ['integer']);
        i++;
        return Number(n.raw);
      };
      if (topic === 'FIGURE' || topic === 'TABLE') {
        word('NUMBER');
        result.number = integer(1);
      }
      if (target && typeof target !== 'string' && word('VERSION', true))
        result.version = String(JSON.parse(take('string').raw));
      if (topic === 'DOCUMENT' && word('PAGE', true)) result.page = integer(1);
      if (word('OFFSET', true)) result.offset = integer(0);
      result.span = span(from);
      return result;
    }
    const publication = word('SEARCH', true) ? 'SEARCH' : word('INGEST', true) ? 'INGEST' : null;
    if (publication || (is('DESCRIBE') && tokens[i + 1]?.raw.toUpperCase() === 'PUBLICATION')) {
      const action = publication ?? 'DESCRIBE';
      const collection =
        action === 'SEARCH'
          ? (['concepts', 'materials', 'ontology', 'vendors'] as const).find((c) =>
              word(c.toUpperCase(), true),
            )
          : undefined;
      const sources = action === 'SEARCH' && !collection && word('SOURCES', true);
      if (action === 'SEARCH') {
        // The collection is metadata. Only the connected host runs the search.
        if (!collection && !sources) word('LITERATURE');
        take('FOR');
      } else {
        if (action === 'DESCRIBE') take('DESCRIBE');
        word('PUBLICATION');
      }
      const value = String(JSON.parse(take('string').raw)).trim();
      if (!value || value.length > 1024 || /[\x00-\x1f]/.test(value))
        throw new CllSyntaxError(
          source,
          current(),
          [],
          'Use a nonempty publication identifier or search term up to 1024 characters.',
        );
      const provider = sources ? { via: eat('VIA') ? name().toLowerCase() : 'all' } : {};
      if (action === 'SEARCH' && word('LIMIT', true)) {
        const limit = Number(take('number').raw);
        if (!Number.isInteger(limit) || limit < 1 || limit > 25)
          throw new CllSyntaxError(source, current(), [], 'Searches take a limit of 1 to 25.');
        return collection
          ? { kind: 'material-search', collection, value, limit, span: span(from) }
          : { kind: 'literature', ...provider, action, value, limit, span: span(from) };
      }
      return collection
        ? { kind: 'material-search', collection, value, span: span(from) }
        : { kind: 'literature', ...provider, action, value, span: span(from) };
    }
    if (word('INSERT', true)) return insert(from);
    const change = ['UPDATE', 'RETIRE'].find((t) => word(t, true));
    if (change) {
      const provisional = word('PROVISIONAL', true);
      const target = writeTarget();
      const record = reference();
      word('EXPECT');
      word('REVISION');
      const expected = JSON.parse(take('string').raw);
      if (!expected.trim() || !record.value.trim())
        throw new CllSyntaxError(source, current(), [], 'A target and revision are required');
      const columns: { name: string; span: Span }[] = [];
      const values: Expression[] = [];
      if (change === 'UPDATE' && current().raw.toUpperCase() !== 'ANCHOR') {
        word('SET');
        do {
          const key = take('name');
          if (columns.some((c) => c.name === key.raw))
            throw new CllSyntaxError(source, key, [], 'Duplicate field', 'CLL_DUPLICATE');
          columns.push({ name: key.raw, span: key.span });
          take('=');
          values.push(expression());
        } while (eat(','));
      }
      const anchor = change === 'UPDATE' ? readAnchor() : {};
      const alias = eat('AS') ? name() : null;
      return {
        ...anchor,
        kind: change === 'UPDATE' ? 'update' : 'retire',
        target,
        record,
        expected,
        columns,
        values,
        name: alias,
        provisional,
        returning: change === 'UPDATE' && word('RETURNING', true) ? fields() : [],
        span: span(from),
      };
    }
    if (is('SELECT')) return select();
    if (is('DESIGN')) return design();
    if (eat('USE')) {
      take('PROJECT');
      return { kind: 'use', project: reference(), span: span(from) };
    }
    if (eat('OPEN'))
      return { kind: 'open', surface: name(), target: eat('FOR') ? reference() : null, span: span(from) };
    if (eat('BIND')) {
      const declaration = name();
      take('.');
      const slot = name();
      take('=');
      return { kind: 'bind', declaration, slot, value: expression(), span: span(from) };
    }
    if (eat('DEFINE')) {
      take('VIEW');
      const id = name();
      take('AS');
      current().indent = 4;
      return { kind: 'view', name: id, query: select(4), span: span(from) };
    }
    if (is('SHOW')) {
      take('SHOW');
      if (word('PREDICATES', true))
        return { kind: 'inspect', command: 'SHOW', topic: 'PREDICATES', target: null, span: span(from) };
      if (word('COMPARISONS', true)) {
        take('FOR');
        const target = reference();
        const number = word('ROW', true) ? Number(take('number').raw) : undefined;
        const against = word('AGAINST', true) ? reference() : undefined;
        if (target.form !== 'key' || (against && against.form !== 'key'))
          throw new CllSyntaxError(source, current(), [], 'Use record IDs.');
        const criterion = Boolean(eat('AS') && word('CRITERION'));
        return { kind: 'inspect', command: 'SHOW', topic: 'COMPARISONS', target, criterion,
          ...(number !== undefined ? { number } : {}), ...(against ? { against: against.value } : {}), span: span(from) };
      }
      if (word('KNOWLEDGE', true)) {
        take('FOR');
        const target = is('string') ? String(JSON.parse(take('string').raw)) : reference();
        if (typeof target === 'string' ? !target.trim() : target.form !== 'key' || !target.value.trim())
          throw new CllSyntaxError(source, current(), [], 'Use a quoted target name or record ID.');
        return { kind: 'inspect', command: 'SHOW', topic: 'KNOWLEDGE', target, span: span(from) };
      }
      const pricing = (['OFFERS', 'PRICES', 'COSTS'] as const).find((t) => word(t, true));
      if (pricing) {
        take('FOR');
        if (pricing === 'PRICES') word('CONCEPT');
        const ref = reference();
        if (ref.form !== 'key' || !ref.value.trim())
          throw new CllSyntaxError(source, current(), [], 'Use a quoted record or concept ID.');
        const args: import('./ast.js').PricingQuery = {
          kind: 'pricing',
          topic: pricing,
          id: ref.value,
          span: span(from),
        };
        const literal = () => String(JSON.parse(take('string').raw));
        if (word('QUANTITY', true)) {
          args.quantity = Number(take('number').raw);
          if (
            !(args.quantity > 0) ||
            !Number.isFinite(args.quantity) ||
            (pricing !== 'COSTS' && !Number.isSafeInteger(args.quantity))
          )
            throw new CllSyntaxError(
              source,
              current(),
              [],
              'Use a positive amount or an integer package count.',
            );
          if (pricing === 'COSTS') args.unit = literal();
        }
        if (eat('AS')) {
          take('OF');
          args.asOf = literal();
        }
        if (word('CURRENCY', true)) args.currency = literal();
        if (word('ACCOUNT', true)) args.account = literal();
        if (pricing === 'COSTS' && word('INVENTORY', true)) {
          const mode = literal();
          if (mode !== 'none' && mode !== 'current')
            throw new CllSyntaxError(source, current(), [], 'Use current or none.');
          args.inventory = mode;
        }
        return { ...args, span: span(from) };
      }
      if (word('WRITABLE', true))
        return { kind: 'inspect', command: 'SHOW', topic: 'WRITABLE', target: null, span: span(from) };
      if (word('KINDS', true))
        return { kind: 'inspect', command: 'SHOW', topic: 'KINDS', target: null, span: span(from) };
      if (word('COMPONENTS', true))
        return { kind: 'inspect', command: 'SHOW', topic: 'COMPONENTS', target: null, span: span(from) };
      const extra = ['PROVISIONAL', 'DEPENDENCIES', 'CHANGES'].find((t) => word(t, true));
      const history = !extra && word('HISTORY', true);
      const topic = history
        ? 'HISTORY'
        : (extra ?? take('TYPES', 'OPERATIONS', ...declarationTopics, ...referenceTopics).kind);
      const target =
        extra || declarationTopics.includes(topic)
          ? (take('FOR'), name())
          : history || referenceTopics.includes(topic)
            ? (take('OF'), reference())
            : null;
      return { kind: 'inspect', command: 'SHOW', topic, target, span: span(from) };
    }
    if (is('EXPLAIN') || is('DESCRIBE')) {
      const command = eat('EXPLAIN') ? 'EXPLAIN' : 'DESCRIBE';
      if (command === 'DESCRIBE') take(command);
      const detail = command === 'DESCRIBE' && ['RECORD', 'CONCEPT', 'ONTOLOGY'].find((t) => word(t, true));
      if (detail) {
        const target = reference();
        if (target.form !== 'key' || !target.value.trim())
          throw new CllSyntaxError(source, current(), [], 'Use DESCRIBE ' + detail + ' @"id";');
        let offset = 0;
        if (word('OFFSET', true)) {
          const n = current();
          if (!/^[0-9]+$/.test(n.raw) || !Number.isSafeInteger(Number(n.raw)))
            throw new CllSyntaxError(source, n, ['nonnegative integer']);
          offset = Number(n.raw);
          i++;
        }
        return {
          kind: 'inspect',
          command,
          topic: detail,
          target,
          ...(offset ? { offset } : {}),
          span: span(from),
        };
      }
      if (command === 'DESCRIBE' && word('KIND', true)) {
        let target = is('string') ? JSON.parse(take('string').raw) : eat('PROJECT') ? 'project' : name();
        while (eat('-')) target += '-' + name();
        return { kind: 'inspect', command, topic: 'KIND', target, span: span(from) };
      }
      const topic = command === 'EXPLAIN' ? take('PLAN', 'INTENT').kind : take('TYPE', 'OPERATION').kind;
      return { kind: 'inspect', command, topic, target: name(), span: span(from) };
    }
    throw new CllSyntaxError(source, current(), [
      'USE',
      'OPEN',
      'DESIGN',
      'INSERT',
      'BIND',
      'DEFINE',
      'SELECT',
      'SHOW',
      'EXPLAIN',
      'DESCRIBE',
    ]);
  }
  const statements: Statement[] = [];
  let proposal: Proposal | undefined;
  if (proposalMode) {
    const operation = word('RECORD', true) ? 'RECORD' : 'INSERT';
    if (operation === 'INSERT') {
      word('INSERT');
      word('INTO');
    }
    const target = name();
    take('(');
    const columns = list(name);
    if (new Set(columns).size !== columns.length)
      throw new CllSyntaxError(source, current(), [], 'Duplicate column');
    take(')');
    let input: Proposal['input'];
    if (operation === 'INSERT' && is('SELECT')) input = select();
    else {
      word('VALUES');
      input = list(() => {
        take('(');
        const values = list(expression);
        take(')');
        return values;
      });
    }
    proposal = { operation, target, columns, input };
    take(';');
    take('eof');
  } else
    do {
      const node = statement();
      node.span.end = take(';').span.end;
      statements.push(node);
    } while (!is('eof'));
  const document: Document = {
    kind: 'document',
    version: '0.1',
    statements,
    comments,
    span: { start: 0, end: bytes },
  };
  // Long left-associated chains bypass recursive-descent depth checks.
  // Bound the resulting tree too, before any JSON or YAML serializer walks it.
  const stack: [unknown, number][] = [[proposal ?? statements, 0]];
  while (stack.length) {
    const [item, level] = stack.pop()!;
    if (!item || typeof item !== 'object') continue;
    if (level > 256 && 'span' in item) {
      const at = (item.span as Span).start;
      const token = tokens.find((t) => t.span.start === at)!;
      throw new CllSyntaxError(source, token, [], 'Syntax tree exceeds 256 levels', 'CLL_LIMIT');
    }
    for (const child of Object.values(item))
      if (child && typeof child === 'object') stack.push([child, level + 1]);
  }
  return { document, all, proposal };
}

export function parseProposal(source: string): Proposal {
  return parse(source, true).proposal!;
}

export function parseCll(source: string): Document {
  return parse(source).document;
}

export function formatCll(source: string): string {
  const { all } = parse(source);
  let text = '',
    prev: Token | undefined;
  for (const t of all) {
    const k = t.kind;
    const p = prev?.kind;
    const comment = k === 'comment';
    const onOwnLine = prev && source.slice(prev.offset + prev.raw.length, t.offset).includes('\n');
    const newline = t.indent !== undefined || p === 'comment' || (comment ? onOwnLine : p === ';');
    if (prev && newline) text += '\n' + ' '.repeat(t.indent ?? 0);
    else if (
      prev &&
      ![',', ';', ')', ']', '.'].includes(k) &&
      !['@', '?', '(', '.', '['].includes(p!) &&
      !(k === '(' && p === 'name' && !t.separate) &&
      !(prev.tight && k !== '-' && k !== 'comment')
    )
      text += ' ';
    text += keywords.has(k) ? k : t.raw;
    prev = t;
  }
  return text + '\n';
}
