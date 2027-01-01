import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { parse as yaml } from 'yaml';
import { parseCll, formatCll, CllSyntaxError } from '../src/cll/index.ts';

const spec = readFileSync(
  new URL('../../specifications/computable-lab-language.md', import.meta.url),
  'utf8',
);
const cases = [...spec.matchAll(/^```cll\n([\s\S]*?)^```/gm)].map((m) => m[1]);
const semantic = (ast) => JSON.parse(JSON.stringify(ast, (k, v) => (k === 'span' ? undefined : v)));
const first = (s) => parseCll(s).statements[0];

function roundtrip(source) {
  const formatted = formatCll(source);
  assert.equal(formatCll(formatted), formatted);
  assert.deepEqual(semantic(parseCll(formatted)), semantic(parseCll(source)));
}
test('all CLL examples in the specification round-trip without changing authored meaning', () => {
  assert.ok(cases.length >= 7);
  for (const source of cases) roundtrip(source);
});
test('the operation stays symbolic and all constraints survive parsing', () => {
  const doc = parseCll(cases[0]);
  const design = doc.statements[2];
  assert.equal(design.operation.name, 'serial_dilution');
  assert.deepEqual(design.operation.args, []);
  assert.equal(design.from.args[1].value.kind, 'unknown');
  assert.equal(design.options.length, 5);
  assert.equal(design.requirements[0].at.value, 'milestone');
  assert.deepEqual(semantic(design.on), semantic(design.requirements[0].each.collection.args[0].value));
  assert.equal(first(cases[1]).slot, 'target');
  assert.equal(first(cases[4]).asOf.value, 'yesterday_close');
});
test('UTF-8 ranges, comments, explicit keys and exact decimals survive export', () => {
  const source =
    '-- café 🧪\nuse project @"A;--京";\n BIND demo.amount = 00000012345678901234567.8900 [h]; -- µ';
  roundtrip(source);
  const doc = parseCll(source);
  const slice = ({ span }) => Buffer.from(source).subarray(span.start, span.end).toString();
  assert.equal(slice(doc), source);
  assert.equal(slice(doc.statements[0]), 'use project @"A;--京";');
  assert.equal(slice(doc.statements[0].project), '@"A;--京"');
  assert.equal(doc.statements[0].project.form, 'key');
  assert.equal(first('USE PROJECT @A;').project.form, 'alias');
  assert.deepEqual(doc.comments.map(slice), ['-- café 🧪', '-- µ']);
  assert.equal(doc.statements[1].value.value, '00000012345678901234567.8900');
});
test('case, keyword boundaries, escaped strings, comment markers and unary negation', () => {
  assert.equal(
    formatCll('sHoW   TypeS;open Orderly for @Study1;'),
    'SHOW TYPES;\nOPEN Orderly FOR @Study1;\n',
  );
  roundtrip('BIND x.y = - -1 - -2; BIND x.z = - -- comment\n 1;');
  roundtrip(String.raw`BIND x.y = f("a\";--", (a = b), z = true);`);
  roundtrip('DESIGN d USING op REQUIRE SATISFIES TRUE REQUIRE SATISFIES FALSE;');
  for (const t of ['assumptions', 'unresolved', 'conflicts', 'facts', 'requirements'])
    roundtrip('show ' + t + ' for x;');
  for (const t of ['composition', 'lineage', 'provenance', 'deviations']) roundtrip('show ' + t + ' of @x;');
});
test('operator precedence, associativity and ordered arguments', () => {
  const expr = first('BIND a.b = NOT a.x + 2 * 3 = 4 AND c OR d;').value;
  assert.equal(expr.operator, 'OR');
  assert.equal(expr.left.operator, 'AND');
  const neg = expr.left.left;
  assert.equal(neg.operator, 'NOT');
  assert.equal(neg.operand.operator, '=');
  assert.equal(neg.operand.left.operator, '+');
  assert.equal(neg.operand.left.right.operator, '*');
  assert.equal(first('BIND x.y = a-b-c;').value.left.operator, '-');
  const call = first('BIND x.y = f((a = b), key = ?v);').value;
  assert.deepEqual(
    call.args.map((a) => a.name),
    [null, 'key'],
  );
});
test('invalid syntax, reserved identifiers, duplicate arguments and excessive depth fail closed', () => {
  for (const source of [
    '',
    '-- only',
    'SHOW TYPES',
    'SHOWTYPES;',
    'SHOW TYPES; bogus;',
    'OPEN select;',
    'BIND x.v = a=b=c;',
    'BIND x.v = f(x=1,2);',
    'BIND x.v = f(x=1,x=2);',
    'DESIGN d USING f(k=2) WITH k=1;',
    'SELECT t FROM @x AS t WHERE ;',
    'OPEN "literal";',
    'BIND x.a = 1.2.3;',
    'BIND x.y = "bad\\q";',
    'USE PROJECT @"unfinished;',
    'BIND a.b = ' + '('.repeat(120) + 'x' + ')'.repeat(120) + ';',
    'BIND a.b = ' + 'x+'.repeat(1000) + '1;',
  ]) {
    assert.throws(() => parseCll(source), CllSyntaxError, source);
  }
});
test('diagnostic byte range and one-based code point column point at the offending token', () => {
  const prefix = '-- µ\nBIND d.name = "🔬" ';
  assert.throws(
    () => parseCll(prefix + 'bad;'),
    (e) => {
      const d = e.diagnostic;
      assert.deepEqual(d.span, { start: Buffer.byteLength(prefix), end: Buffer.byteLength(prefix) + 3 });
      assert.equal(d.line, 2);
      assert.equal(d.column, Array.from(prefix.split('\n')[1]).length + 1);
      assert.deepEqual(d.expected, [';']);
      return true;
    },
  );
});
const cli = fileURLToPath(new URL('../../scripts/cll', import.meta.url));
function run(args, input = '', expected = 0) {
  const result = spawnSync(cli, args, { input, encoding: 'utf8', cwd: tmpdir(), timeout: 15000 });
  assert.equal(result.status, expected, JSON.stringify([args, result.stderr, result.error]));
  return result;
}
test('CLI offline mode, JSON diagnostics, syntax errors and usage errors', () => {
  assert.match(run(['--version']).stdout, /0\.1/);
  const check = ['check', '--syntax-only', '--format', 'json', '-'];
  assert.equal(JSON.parse(run(check, 'OPEN missing;').stdout).results[0].check, 'syntax-only');
  const failure = run(check, 'SHOW TYPES', 1);
  assert.equal(failure.stderr, '');
  assert.equal(JSON.parse(failure.stdout).diagnostics[0].span.start, 10);
  assert.equal(JSON.parse(run(check, Buffer.from([255]), 1).stdout).diagnostics[0].code, 'CLL_UTF8');
  run(['check', '-'], '', 2);
  run(['fmt', '--write', '-'], '', 2);
  run(['fmt', '--check', '--write', 'file.cll'], '', 2);
  run(['query', 'SHOW TYPES;', '--file', '-'], '', 2);
});
test('CLI YAML and JSON exports deserialize to the same authored tree', () => {
  const text = '-- β\nBIND d.x = 9007199254740993.00 [h];';
  assert.deepEqual(yaml(run(['export', '--format', 'yaml', '-'], text).stdout), parseCll(text));
  assert.deepEqual(JSON.parse(run(['export', '-'], text).stdout), parseCll(text));
  assert.equal(run(['fmt', '-'], text).stdout, formatCll(text));
});
test('init is exclusive and fmt writes only a valid named source on explicit request', (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'cll-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const file = join(dir, 'example.cll');
  run(['init', file]);
  run(['fmt', '--check', file]);
  writeFileSync(file, 'show types;');
  run(['init', file], '', 5);
  run(['fmt', '--check', file], '', 1);
  assert.equal(readFileSync(file, 'utf8'), 'show types;');
  run(['fmt', '--write', file]);
  assert.equal(readFileSync(file, 'utf8'), 'SHOW TYPES;\n');
  symlinkSync(file, file + '.link');
  run(['fmt', '--write', file + '.link'], '', 5);
  writeFileSync(file, 'not valid');
  run(['fmt', '--write', file], '', 1);
  assert.equal(readFileSync(file, 'utf8'), 'not valid');
});

test('formatter keeps inline and freestanding comments attached to their statements', () => {
  const source = 'show types; -- inline\n-- separate\nshow operations;';
  assert.equal(formatCll(source), 'SHOW TYPES; -- inline\n-- separate\nSHOW OPERATIONS;\n');
  roundtrip(source);
});

test('no catalog, project lookup or command dispatch is needed for an unbound file', () => {
  const source = 'USE PROJECT @missing; OPEN nowhere; DESIGN idea USING future_op FROM ?input;';
  const ast = JSON.parse(run(['export', '--format', 'json', '-'], source).stdout);
  assert.deepEqual(
    ast.statements.map((s) => s.kind),
    ['use', 'open', 'design'],
  );
  assert.deepEqual(semantic(ast.statements[2].from), { kind: 'unknown', value: 'input' });
  assert.equal(ast.version, '0.1');
});

import { createCatalog } from '../src/cll/catalog.ts';
import { loadCatalogSources } from './cll-catalog.mjs';
const installed = loadCatalogSources();
const query = (catalog, text) => catalog.query(parseCll(text));
const catalog = createCatalog(installed, () => true);

test('published lists round-trip through DESCRIBE and keep same-spelling contracts distinct', () => {
  const lists = query(catalog, 'SHOW TYPES; SHOW OPERATIONS;');
  for (const { kind, entries } of lists) {
    assert.ok(entries.length);
    for (const summary of entries) {
      const [
        {
          entries: [{ details, ...description }],
        },
      ] = query(catalog, 'DESCRIBE ' + kind + ' ' + summary.name + ';');
      assert.deepEqual(summary, description);
      assert.equal(summary.access, 'metadata-only');
      assert.ok(details);
    }
  }
  const [verb, registry] = query(catalog, 'DESCRIBE OPERATION mix; DESCRIBE OPERATION registry_mix;').map(
    (r) => r.entries[0],
  );
  assert.equal(verb.id, registry.id);
  assert.ok(Array.isArray(verb.details.arguments));
  assert.equal(registry.details.arguments, null);
  assert.notEqual(verb.source, registry.source);
});

test('only material concepts advertise provisional eligibility', () => {
  const [concept, stock] = query(catalog, 'DESCRIBE TYPE material; DESCRIBE TYPE material_instance;');
  assert.deepEqual(concept.entries[0].details.provisional, { scope: 'design', requiresHostGrant: true });
  assert.equal(stock.entries[0].details.provisional, undefined);
});

test('type inspection preserves declared units, cardinality, graph evidence and missing mappings', () => {
  const [quantity, runType, material] = query(
    catalog,
    'DESCRIBE TYPE quantity; DESCRIBE TYPE run; DESCRIBE TYPE material_instance;',
  ).map((r) => r.entries[0].details);
  assert.ok(quantity.unitsByDimension.find((g) => g.dimension === 'volume').units.includes('uL'));
  assert.ok(runType.properties.find((p) => p.name === 'title').comparisons.includes('eq'));
  assert.deepEqual(runType.properties.find((p) => p.name === 'tags').cardinality, { min: 0, max: null });
  assert.ok(runType.relations.find((r) => r.id === 'run_experiment').evidenceRule);
  assert.equal(material.graphMapping, null);
  assert.deepEqual(material.relations, []);
});

test('fixture changes only installed data, with no language or model changes', () => {
  const extra = loadCatalogSources((path) => {
    if (path === 'schema/lab/fixture.schema.yaml')
      return { $id: 'urn:fixture:reading', properties: { intensity: { type: 'number' } } };
    const doc = yaml(readFileSync(new URL('../../' + path, import.meta.url), 'utf8'));
    if (path === 'schema/language/catalog.yaml') {
      doc.types.fixture_reading = 'lab/fixture.schema.yaml';
      doc.operations.verbs.push('review_fixture');
    }
    if (path === 'schema/scientist-intent/scientist-intent-vocabulary.yaml')
      doc.verbs.push({
        name: 'review_fixture',
        class: 'simple',
        args: [{ name: 'label', kind: 'scalar', required: true }],
      });
    return doc;
  });
  const extended = createCatalog(extra, () => true);
  const [types, ops, type, op] = query(
    extended,
    'SHOW TYPES; SHOW OPERATIONS; DESCRIBE TYPE fixture_reading; DESCRIBE OPERATION review_fixture;',
  );
  assert.ok(types.entries.some((t) => t.name === 'fixture_reading'));
  assert.ok(ops.entries.some((o) => o.name === 'review_fixture'));
  assert.equal(type.entries[0].details.properties[0].name, 'intensity');
  assert.equal(op.entries[0].details.arguments[0].required, true);
  assert.equal(op.entries[0].details.implementation, null);
  assert.throws(() => query(catalog, 'DESCRIBE TYPE fixture_reading;'), { code: 'CLL_UNAVAILABLE' });
});

test('scope filters names, fields and graph endpoints before projection and does not share results', () => {
  const hidden = new Set(['experiment', 'protocol', 'run.title', 'measurement_run', 'serial_dilution']);
  const restricted = createCatalog(installed, (_, name) => !hidden.has(name));
  const [types, ops, runType] = query(restricted, 'SHOW TYPES; SHOW OPERATIONS; DESCRIBE TYPE run;');
  assert.ok(!types.entries.some((t) => hidden.has(t.name)));
  assert.ok(!ops.entries.some((o) => hidden.has(o.name)));
  const { properties, relations } = runType.entries[0].details;
  assert.ok(!properties.some((p) => p.name === 'title'));
  assert.ok(!relations.some((r) => r.id === 'measurement_run' || r.id === 'run_experiment'));
  assert.ok(!relations.some((r) => r.to.includes('protocol')));
  const failure = (text) => {
    try {
      query(restricted, text);
    } catch (e) {
      return [e.code, e.message];
    }
    assert.fail('Expected inaccessible name');
  };
  for (const [kind, name] of [
    ['TYPE', 'experiment'],
    ['OPERATION', 'serial_dilution'],
  ]) {
    assert.deepEqual(
      failure('DESCRIBE ' + kind + ' ' + name + ';'),
      failure('DESCRIBE ' + kind + ' unknown_name;'),
    );
  }
  const read = () => query(catalog, 'DESCRIBE TYPE run;')[0].entries[0].details;
  read().properties.length = 0;
  assert.ok(read().properties.length);
});

test('invalid registrations and unresolved publication mappings fail closed', () => {
  const bad = structuredClone(installed);
  bad.manifest.operations.verbs.push('missing_fixture');
  assert.throws(() => createCatalog(bad, () => true), /Missing or ambiguous/);
  bad.vocabulary.verbs.push({ name: 'missing_fixture', args: [] }, { name: 'missing_fixture', args: [] });
  assert.throws(() => createCatalog(bad, () => true), /Missing or ambiguous/);
  assert.throws(
    () =>
      loadCatalogSources((path) => {
        const doc = yaml(readFileSync(new URL('../../' + path, import.meta.url), 'utf8'));
        if (path === 'schema/language/catalog.yaml') doc.types.bad = '../bad';
        return doc;
      }),
    /Invalid installed/,
  );
});

test('catalog CLI accepts text, files and stdin, rejects mixed batches without partial output', (t) => {
  const command = ['query', '--format', 'json'];
  const stdin = JSON.parse(
    run([...command, '--file', '-'], 'SHOW TYPES; DESCRIBE TYPE material_instance;').stdout,
  );
  assert.equal(stdin.results.length, 2);
  assert.match(run(['query', 'DESCRIBE OPERATION serial_dilution;']).stdout, /pattern/);
  const dir = mkdtempSync(join(tmpdir(), 'cll-query-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const file = join(dir, 'catalog.cll');
  run(['init', file]);
  assert.equal(JSON.parse(run([...command, '--file', file]).stdout).results.length, 2);
  const blocked = JSON.parse(run([...command, 'SHOW TYPES; OPEN plate_layout;'], '', 1).stdout);
  assert.deepEqual(blocked.results, []);
  assert.equal(blocked.diagnostics[0].code, 'CLL_UNSUPPORTED');
  const missing = JSON.parse(run([...command, 'DESCRIBE TYPE missing_item;'], '', 4).stdout);
  assert.equal(missing.diagnostics[0].code, 'CLL_UNAVAILABLE');
  assert.ok(!JSON.stringify(missing).includes('missing_item'));
});

import { readCll } from '../src/cll/read.ts';
import { fixture } from './cll-fixture.mjs';
const read = (text, data = fixture) => readCll(parseCll(text), data);
const values = (text, data) => read(text, data).results[0].rows.map((row) => row.values);
test('alternating positions preserve unknown eligibility and do not infer unused from empty', () => {
  const result = read(cases[3]);
  assert.equal(result.complete, false);
  assert.deepEqual(
    result.results[0].rows.map((row) => row.values[0].id),
    ['A1'],
  );
  assert.deepEqual(values('SELECT p.id FROM positions(@prior_plate) AS p WHERE unused(p);'), []);
});
test('historical view binds the requested snapshot independently of present occupancy', () => {
  const historical = cases[4].split(';')[0];
  const result = read(
    'DEFINE VIEW previous AS ' +
      historical +
      '; SELECT p.id FROM previous AS p; SELECT p.id FROM positions(@prior_plate) AS p WHERE occupied(p);',
  );
  assert.deepEqual(
    result.results.map((r) => [r.asOf, r.rows[0].values]),
    [
      ['yesterday_close', ['A1']],
      [null, ['B1']],
    ],
  );
  assert.throws(() => read(historical.replace('yesterday_close', 'missing') + ';'), {
    code: 'CLL_UNAVAILABLE',
  });
});
test('order is independent of source traversal, with distinct order per use of a view', () => {
  const reversed = structuredClone(fixture);
  for (const table of reversed.tables) table.rows.reverse();
  const program = cases[2].split('SHOW LINEAGE')[0] + 'SELECT s.id FROM received AS s ORDER BY s.id;';
  const result = read(program);
  assert.deepEqual(read(program, reversed), result);
  assert.deepEqual(
    result.results.map((r) => r.rows.map((row) => row.values[0])),
    [
      ['S2', 'S1'],
      ['S1', 'S2'],
    ],
  );
  assert.deepEqual(
    values(
      'DEFINE VIEW ids AS SELECT s.id FROM samples(@study) AS s; SELECT a.id FROM ids AS a WHERE a.id IN list("S1","S2") ORDER BY a.id;',
    ),
    [['S1'], ['S2']],
  );
});
test('compatible durations, exact decimals, nonnegative modulo and diagnostic arithmetic', () => {
  assert.deepEqual(values(cases[5]), [['S1', '48']]);
  const from = ' FROM samples(@study) AS s WHERE s.id = "S1";';
  assert.deepEqual(values('SELECT -3 MOD 2, 0.1 + 0.2, 9007199254740993 + 1, 1 / 8, 1 [d] + 6 [h]' + from), [
    ['1', '0.3', '9007199254740994', '0.125', '1.25'],
  ]);
  for (const expr of [
    '1 / 0',
    '1 / 3',
    '3 MOD -2',
    '0.5 MOD 2',
    's.elapsed + 2 [mL]',
    '"1" + 1',
    'NOT 1',
    '1 [missing]',
  ])
    assert.throws(() => values('SELECT ' + expr + from), { code: 'CLL_TYPE' });
});
test('three-valued predicates and missing reasons remain distinct from zero', () => {
  const from = ' FROM readings(@study) AS r';
  assert.deepEqual(
    values('SELECT FALSE AND ?a, TRUE OR ?b, NOT ?c, r.score' + from + ' WHERE r.id = "R3";'),
    [[false, true, { reason: 'unknown' }, { reason: 'unmeasured' }]],
  );
  const result = read('SELECT r.score' + from + ' WHERE r.score = 0;');
  assert.equal(result.complete, false);
  assert.deepEqual(
    result.results[0].rows.map((r) => r.values),
    [['0']],
  );
  assert.equal(read('SELECT r.id' + from + ' WHERE FALSE AND ?a;').complete, true);
});
test('typed ON and declared VIA preserve multiplicity, evidence and outer rows', () => {
  const base = 'SELECT s.id, r.id FROM samples(@study) AS s ';
  for (const [mode, count] of [
    ['JOIN', 2],
    ['INNER JOIN', 2],
    ['LEFT OUTER JOIN', 4],
    ['RIGHT JOIN', 3],
    ['FULL JOIN', 5],
  ]) {
    const q = base + mode + ' readings(@study) AS r ';
    const via = q + 'VIA sample_readings ORDER BY s.id, r.id;';
    const on = q + 'ON s.id = r.sample_id ORDER BY s.id, r.id;';
    roundtrip(via);
    roundtrip(on);
    assert.deepEqual(values(via), values(on));
    assert.equal(values(via).length, count);
    assert.ok(read(via).results[0].rows[0].evidence.includes('link-1'));
  }
  assert.equal(values(base + 'CROSS JOIN readings(@study) AS r;').length, 9);
  const join = base + 'JOIN readings(@study) AS r ';
  for (const clause of ['ON TRUE', 'ON s.elapsed = r.id', 'VIA missing', 'ON s.id = r.hidden', ';'])
    assert.throws(() => read(join + clause + ';'));
  const large = structuredClone(fixture);
  large.tables[0].rows = Array(500).fill(large.tables[0].rows[0]);
  assert.throws(() => read('SELECT a.id FROM samples(@study) AS a CROSS JOIN samples(@study) AS b;', large), {
    code: 'CLL_LIMIT',
  });
});
test('CLI fixture is explicit and never returns partial batches on error', () => {
  const cli = ['query', '--format', 'json', '--fixture', '--file', '-'];
  const result = JSON.parse(run(cli, cases[3]).stdout);
  assert.equal(result.complete, false);
  assert.equal(result.diagnostics[0].code, 'CLL_UNKNOWN');
  const bad = JSON.parse(run(cli, cases[5] + ' SELECT a.private FROM samples(@study) AS a;', 4).stdout);
  assert.deepEqual(bad.results, []);
  assert.equal(bad.diagnostics[0].code, 'CLL_UNAVAILABLE');
  run(['query', cases[5]], '', 1);
  run(['fmt', '--fixture', '-'], '', 2);
});
test('whole rows honor field publication, returned values cannot mutate the next read', () => {
  const data = structuredClone(fixture);
  delete data.tables[0].fields.status;
  const q = 'SELECT s FROM samples(@study) AS s;';
  const row = values(q, data)[0][0];
  assert.equal(Object.hasOwn(row, 'status'), false);
  row.id = 'changed';
  assert.equal(values(q, data)[0][0].id, 'S2');
  assert.throws(() => read('SELECT s.status FROM samples(@study) AS s;', data), { code: 'CLL_UNAVAILABLE' });
  assert.deepEqual(values('SELECT 1 [d] > 1 [h] FROM samples(@study) AS s WHERE s.id="S2";'), [[true]]);
});

import { stateReader } from '../src/cll/state.ts';
import { publication } from './cll-state-fixture.mjs';
function inspect(source, change = () => {}) {
  const data = structuredClone(publication);
  change(data);
  return read(source, { ...fixture, state: stateReader(data) });
}
const factsQuery = 'SHOW FACTS FOR screening; SHOW ASSUMPTIONS FOR screening;';
const historyQuery =
  'SHOW LINEAGE OF @material; SHOW COMPOSITION OF @material; SHOW PROVENANCE OF @material;';
test('claims preserve role, basis, authority, valid time and recorded time independently', () => {
  const { results, complete } = inspect(factsQuery);
  assert.equal(complete, true);
  const [target, observation, baseline, estimate, policy] = results[0].entries;
  assert.deepEqual(
    [target.role, target.authority, target.valid.milestone, target.value.value],
    ['required', 'confirmed', 'review', '20'],
  );
  assert.deepEqual(
    [observation.role, observation.basis, observation.value.value],
    ['observed', 'measurement', '18'],
  );
  assert.notEqual(observation.valid.at, observation.recordedAt);
  assert.notEqual(observation.valid.at, baseline.valid.at);
  assert.deepEqual(
    [estimate.basis, estimate.model.version, estimate.model.inputs, estimate.model.uncertainty],
    ['prediction', '1', ['baseline'], null],
  );
  assert.equal(policy.authority, 'approved');
  assert.deepEqual(
    results[1].entries.map((c) => [c.id, c.affected]),
    [['policy', ['estimate']]],
  );
});
test('an ineffective convention cannot support a prediction', () => {
  for (const change of [
    (a) => (a.scope = 'other'),
    (a) => (a.version = ''),
    (a) => (a.decision = ''),
    (a) => (a.effectiveFrom = '2027-02-01T00:00:00Z'),
    (a) => (a.effectiveUntil = publication.asOf),
  ]) {
    const { results, complete } = inspect(factsQuery, (p) => change(p.declarations[0].claims[4].adoption));
    assert.equal(complete, false);
    assert.equal(results[1].entries[0].authority, 'proposed');
    assert.deepEqual(results[0].entries[3].value, { gap: 'unsupported-dependency' });
  }
});
test('incomplete, circular and mislabeled predictions report gaps without altering observations', () => {
  for (const change of [
    (c) => (c.model.inputs = ['missing']),
    (c) => (c.model.inputs = ['estimate']),
    (c) => (c.model.conditions = []),
    (c) => (c.role = 'observed'),
    (c) => (c.model.version = ''),
  ]) {
    const { results } = inspect(factsQuery, (p) => change(p.declarations[0].claims[3]));
    assert.ok(results[0].entries[3].value.gap);
    assert.equal(results[0].entries[1].value.value, '18');
  }
});
test('a conditioned instance has verifiable lineage independent of partial observations', () => {
  const { results, complete } = inspect(historyQuery);
  assert.equal(complete, false);
  const [lineage, composition, provenance] = results;
  assert.equal(lineage.complete, true);
  const derivation = lineage.entries[0].history;
  assert.equal(derivation.kind, 'material-derivation');
  assert.deepEqual(
    derivation.history.inputs.map((i) => i.id),
    ['MINST-medium', 'MINST-source'],
  );
  assert.equal(derivation.history.protocol.revision, 'protocol-3');
  assert.equal(derivation.history.execution.revision, 'events-7');
  assert.deepEqual(composition.gaps, ['partial-composition']);
  assert.deepEqual(
    composition.entries.map((e) => e.basis),
    ['observed'],
  );
  assert.deepEqual(provenance.entries[1], { observation: 'measurement-2', evidence: ['instrument-1'] });
});
test('a formulated input retains nested quantities, denominator gaps and separate observed evidence', () => {
  const input = 'SHOW COMPOSITION OF @input;';
  const result = inspect(input).results[0];
  assert.deepEqual(result.gaps, ['unknown-denominator', 'unmeasured-composition']);
  assert.deepEqual(
    result.entries.map((e) => e.basis),
    ['specified'],
  );
  const [blend, supplement] = result.entries[0].composition;
  assert.equal(blend.composition[1].concentration.value, 20);
  assert.equal(blend.composition[1].denominator, 'final');
  assert.equal(supplement.denominator, null);
  const spec = inspect('SHOW COMPOSITION OF @formulation;', (p) =>
    p.denominators.push({ subject: 'MSPEC-mix', revision: 'spec-1', path: '/1', basis: 'starting' }),
  );
  assert.equal(spec.complete, true);
  assert.equal(spec.results[0].entries[0].composition[1].denominator, 'starting');
});
test('lineage rejects cycles, mismatched outputs and inaccessible links', () => {
  const q = 'SHOW LINEAGE OF @material;';
  for (const [gap, change] of [
    ['lineage-cycle', (d) => (d.inputs = d.outputs)],
    ['unverified-derivation', (d) => (d.outputs = [])],
    ['unavailable-evidence', (d) => (d.inputs[0].id = 'hidden')],
  ]) {
    const result = inspect(q, (p) => change(p.records[1]));
    assert.equal(result.complete, false);
    assert.ok(result.results[0].gaps.includes(gap));
    assert.ok(!JSON.stringify(result).includes('hidden'));
  }
});
test('snapshot isolation, exact record keys and unavailable names', () => {
  const reader = stateReader(publication);
  const snapshot = { ...fixture, state: reader };
  const text = 'SHOW LINEAGE OF @"MINST-derived";';
  const first = read(text, snapshot);
  first.results[0].entries[0].name = 'changed';
  assert.equal(read(text, snapshot).results[0].entries[0].name, 'Conditioned medium');
  for (const source of [
    'SHOW FACTS FOR absent;',
    'SHOW LINEAGE OF @unknown;',
    'SHOW LINEAGE OF @"material";',
  ])
    assert.throws(() => read(source, snapshot), { code: 'CLL_UNAVAILABLE' });
  assert.throws(() => read(text, { ...snapshot, id: 'other' }), { code: 'CLL_UNAVAILABLE' });
  assert.throws(() => read(text, { ...snapshot, project: 'other' }), { code: 'CLL_UNAVAILABLE' });
});
test('fixture CLI returns per-inspection completeness and suppresses failed batches', () => {
  const args = ['query', '--fixture', '--format', 'json', '--file', '-'];
  const result = JSON.parse(run(args, historyQuery).stdout);
  assert.equal(result.complete, false);
  assert.deepEqual(
    result.results.map((r) => r.complete),
    [true, false, true],
  );
  assert.deepEqual(JSON.parse(run(args, historyQuery + ' SHOW FACTS FOR missing;', 4).stdout).results, []);
  assert.match(run(['query', '--fixture', 'SHOW LINEAGE OF @material;']).stdout, /events-7/);
});
test('an imported document cannot adopt a model assumption or establish complete coverage', () => {
  const { results } = inspect(factsQuery, (p) => {
    const rule = p.declarations[0].claims[4];
    rule.basis = 'publication';
    delete rule.adoption;
    p.declarations[0].complete = false;
  });
  assert.equal(results[1].entries[0].authority, 'proposed');
  assert.equal(results[0].entries[3].value.gap, 'unsupported-dependency');
  assert.ok(results[0].gaps.includes('incomplete-coverage'));
  assert.equal(results[0].asOf, publication.asOf);
});
test('an incomplete lineage cannot become a documented origin just because a record is present', () => {
  const result = inspect('SHOW LINEAGE OF @material;', (p) => {
    p.origins = [];
  });
  assert.deepEqual(result.results[0].gaps, ['unknown-origin']);
  assert.throws(
    () => stateReader({ ...publication, records: [...publication.records, publication.records[0]] }),
    /ambiguous/,
  );
});

import { resolutionContext, resolveSource, bindSource } from './cll-resolution.mjs';
const ctx = resolutionContext({ fixture: true });
const resolve = (text) => resolveSource(text, ctx);
const answer = 'BIND screening.target = @assay_plate;';
test('section 1 retains authored constraints and one decision per typed slot', () => {
  const draft = resolve(cases[0]);
  const o = draft.objectives[0];
  assert.equal(draft.complete, false);
  assert.equal(draft.projectBinding.id, 'STU-fixture');
  assert.deepEqual(
    draft.navigation.map((n) => [n.surface, n.applied]),
    [['plate_layout', false]],
  );
  assert.deepEqual(o.design, parseCll(cases[0]).statements[2]);
  const facts = Object.fromEntries(o.facts.map((f) => [f.field, f.value]));
  assert.equal(facts.source.args[0].value.args[0].value.value, 'Cayman Natural Compounds Library');
  assert.equal(facts.target.kind, 'unknown');
  assert.equal(facts.direction.value, 'left_to_right');
  assert.equal(facts.environment.value, 'manual_bench');
  assert.equal(facts.operator.value, 'biologist');
  assert.equal(facts.instrument.args[0].value.value, '8');
  assert.equal(facts.medium.args[0].value.value, 'RPMI');
  assert.equal(facts['requirement.0'].left.args[1].value.value, 'HepG2');
  assert.equal(facts['requirement.0'].right.value, '30000');
  assert.equal(o.facts.at(-1).role, 'required');
  assert.equal(o.requirements.at(-1).satisfied, null);
  assert.deepEqual(o.assumptions, []);
  assert.deepEqual(
    o.unresolved.map((d) => d.slot),
    ['source_column', 'target', 'milestone', 'factor', 'points'],
  );
  assert.equal(o.slots.find((s) => s.name === 'target').uses.length, 2);
  assert.equal(o.slots.find((s) => s.name === 'points').origin, 'contract');
  assert.deepEqual(
    draft.inspections.map((i) => i.topic),
    ['INTENT', 'ASSUMPTIONS', 'UNRESOLVED'],
  );
  assert.doesNotMatch(JSON.stringify(draft), /96-well|seed|create_container/);
});
test('BIND persists as authored text with unchanged comments, stable semantics and independent inspection revisions', () => {
  const source = '-- α retained\n' + cases[0];
  const before = resolve(source);
  const updated = bindSource(source, ctx, answer, before.revision);
  assert.ok(updated.source.startsWith(source));
  assert.equal(updated.result.parent, before.revision);
  assert.notEqual(updated.result.revision, before.revision);
  const reopened = resolve(updated.source);
  const formatted = resolve(formatCll(updated.source));
  assert.equal(reopened.semanticDigest, formatted.semanticDigest);
  assert.notEqual(reopened.sourceDigest, formatted.sourceDigest);
  assert.equal(reopened.inspections.at(-1).entries.length, 5);
  const o = reopened.objectives[0];
  assert.equal(o.revision, 2);
  assert.deepEqual(o.design, before.objectives[0].design);
  assert.deepEqual(
    o.unresolved.map((d) => d.slot),
    ['source_column', 'milestone', 'factor', 'points'],
  );
  assert.equal(o.bindings[0].value.value, 'assay_plate');
  assert.equal(o.references[0].id, 'PLATE-fixture');
  assert.deepEqual(o.assumptions, []);
  assert.throws(() => bindSource(updated.source, ctx, answer, before.revision), { code: 'CLL_STALE' });
  assert.throws(() => bindSource(source, ctx, answer + ' OPEN records;', before.revision), {
    code: 'CLL_SEMANTIC',
  });
  assert.throws(() => resolve(updated.source + answer), { code: 'CLL_DUPLICATE' });
});
test('implicit operation slots bind independently, with no plan or navigation effects', () => {
  const result = resolve(
    cases[0] +
      cases[1] +
      'BIND screening.factor=10; BIND screening.points=8; BIND screening.milestone=@review; BIND screening.source_column=2;',
  );
  assert.equal(result.complete, true);
  assert.deepEqual(result.diagnostics, []);
  assert.equal(result.objectives[0].bindings.length, 5);
  assert.equal(result.objectives[0].requirements[0].satisfied, true);
  assert.equal(result.inspections.at(-1).entries.complete, false);
  assert.equal(result.navigation[0].applied, false);
});
test('typed unknowns, operation fields, permission boundaries and lexical scope fail closed', () => {
  for (const text of [
    'BIND screening.points=0;',
    'BIND screening.factor=1;',
    'BIND screening.target=@study;',
    'BIND screening.points=1.5;',
  ]) {
    const o = resolve(cases[0] + text).objectives[0];
    assert.equal(o.bindings.length, 0);
    assert.equal(o.conflicts[0].code, 'CLL_TYPE');
  }
  assert.equal(resolve(cases[0].replace('?milestone', '?target')).objectives[0].conflicts.length, 1);
  assert.throws(() => resolve(answer + cases[0]), { code: 'CLL_SEMANTIC' });
  assert.throws(() => resolve(cases[0] + 'BIND screening.plate=2;'), { code: 'CLL_SEMANTIC' });
  assert.throws(() => resolve(cases[0].replace('@study', '@assay_plate')), { code: 'CLL_UNAVAILABLE' });
  assert.throws(() => resolve(cases[0] + answer.replace('assay_plate', 'hidden')), {
    code: 'CLL_UNAVAILABLE',
  });
  assert.throws(() => resolve('DESIGN a USING serial_dilution(@assay_plate) FROM @assay_plate;'), {
    code: 'CLL_DUPLICATE',
  });
  const pair = resolve(
    'DESIGN a USING serial_dilution ON ?plate; DESIGN b USING serial_dilution ON ?plate; BIND b.plate=@assay_plate;',
  );
  assert.deepEqual(
    pair.objectives.map((o) => o.bindings.length),
    [0, 1],
  );
});
test('CLI round-trip saves a new file, rejects stale answers and reopens without chat', (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'cll-resolution-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const original = join(dir, 'original.cll'),
    out = join(dir, 'updated.cll');
  writeFileSync(original, cases[0]);
  const flags = ['--fixture', '--format', 'json'];
  const check = JSON.parse(run(['check', original, ...flags], '', 3).stdout);
  assert.equal(check.diagnostics.length, 5);
  const bind = ['bind', original, '--answer', answer, '--out', out, ...flags];
  assert.equal(
    JSON.parse(run([...bind, '--revision', 'stale'], '', 4).stdout).diagnostics[0].code,
    'CLL_STALE',
  );
  const saved = JSON.parse(run([...bind, '--revision', check.results[0].revision]).stdout);
  assert.equal(saved.results[0].objectives[0].revision, 2);
  assert.equal(readFileSync(original, 'utf8'), cases[0]);
  const questions = JSON.parse(run(['show', 'unresolved', out, ...flags]).stdout).results[0].entries;
  assert.equal(questions.length, 4);
  assert.equal(
    questions.some((q) => q.slot === 'target'),
    false,
  );
  const intent = JSON.parse(run(['explain', 'intent', out, '--name', 'screening', ...flags]).stdout);
  assert.equal(intent.results[0].entries.bindings.length, 1);
  run(bind, '', 5);
});
test('reference manifests cannot supply authority or silently answer decisions', (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'cll-alias-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const bindings = join(dir, 'aliases.json');
  writeFileSync(bindings, JSON.stringify({ version: 1, references: { plate: 'PLATE-fixture' } }));
  const context = resolutionContext({ fixture: true, bindings });
  assert.equal(resolveSource(cases[0], context).objectives[0].bindings.length, 0);
  assert.equal(
    resolveSource(cases[0] + answer.replace('assay_plate', 'plate'), context).objectives[0].bindings.length,
    1,
  );
  assert.throws(() => resolutionContext({ bindings }), { code: 'CLL_UNAVAILABLE' });
  assert.throws(() => resolutionContext({ fixture: true, bindings, ref: ['plate=STU-fixture'] }), {
    code: 'CLL_UNAVAILABLE',
  });
});
test('runnable example matches the canonical declaration and human inspections retain the requirement', () => {
  const example = readFileSync(new URL('../../examples/cll/screening.cll', import.meta.url), 'utf8');
  assert.equal(example, formatCll(cases[0]));
  const report = run(['show', 'facts', '--fixture', '-'], example).stdout;
  assert.match(report, /REQUIRE EACH well/);
  assert.match(report, /AT \?milestone/);
  assert.equal(
    run(['show', 'assumptions', '--fixture', '-'], example).stdout.trim(),
    'ASSUMPTIONS screening\nNone.',
  );
});
test('a selected inspection isolates unrelated slots and ambiguous selection fails', () => {
  const source = 'DESIGN a USING serial_dilution WITH factor=2,points=3; DESIGN b USING serial_dilution;';
  run(['show', 'unresolved', '-'], source, 2);
  const scoped = JSON.parse(
    run(['show', 'unresolved', '--name', 'a', '--format', 'json', '-'], source).stdout,
  );
  assert.equal(scoped.complete, true);
  assert.deepEqual(scoped.diagnostics, []);
  assert.deepEqual(scoped.results[0].entries, []);
});

test('plan inspection preserves unsupported fields and reports each pending decision once', () => {
  const args = ['explain', 'plan', '--fixture', '--format', 'json', '-'];
  const r = JSON.parse(run(args, cases[0], 1).stdout);
  assert.equal(r.complete, false);
  const entry = r.results[0].entries;
  assert.equal(entry.applied, false);
  assert.equal(entry.plan.action, null);
  assert.deepEqual(entry.plan.steps[0].inputs, resolve(cases[0]).objectives[0].facts);
  const fields = entry.plan.blockers.map((b) => b.field);
  assert.equal(new Set(fields).size, fields.length);
  assert.ok(!fields.includes('direction'));
  assert.ok(fields.includes('requirement.0'));
  const missing = JSON.parse(run(args, 'DESIGN a USING serial_dilution ON ?plate;', 3).stdout);
  assert.equal(missing.results[0].entries.code, 'CLL_INCOMPLETE');
  assert.equal(missing.diagnostics.filter((d) => d.slot === 'plate').length, 1);
  assert.equal(missing.diagnostics.filter((d) => d.slot === 'factor').length, 1);
});
test('supported fixture plan invokes the existing compiler from any cwd and emits review-only provenance', () => {
  const result = JSON.parse(
    run(
      ['explain', 'plan', '--fixture', '--format', 'json', '-'],
      'DESIGN a USING read(labware=@assay_plate, mode="alpha");',
    ).stdout,
  );
  const preview = result.results[0].entries;
  assert.equal(result.complete, true);
  assert.equal(preview.applied, false);
  assert.equal(preview.reviewRequired, true);
  assert.equal(preview.artifact.events[0].details.mode, 'alpha');
  assert.equal(preview.artifact.pin.revision, result.results[0].revision);
  assert.equal(preview.artifact.trace[0].eventId, preview.artifact.events[0].eventId);
  assert.deepEqual(preview.artifact.trace[0].obligations, ['a.operation', 'a.field.labware', 'a.field.mode']);
});
test('no unsupported units, lossy decimals or out-of-range expansions silently enter the pipeline', () => {
  for (const value of ['1 [mL]', '0.10000000000000000001', '0']) {
    const r = resolve(
      'DESIGN a USING serial_dilution ON @assay_plate WITH points=9,replicates=1,factor=2,volumeUl=' +
        value +
        '; EXPLAIN PLAN a;',
    );
    const plan = r.inspections[0].entries;
    assert.equal(plan.action, null);
    assert.deepEqual(
      plan.blockers.map((b) => b.field),
      ['points', 'volumeUl'],
    );
  }
});
test('preview-only inputs can be bound without changing the intent-level required arguments', () => {
  const partial = 'DESIGN p USING serial_dilution ON @assay_plate WITH factor=2, points=3; EXPLAIN PLAN p;';
  const draft = resolve(partial);
  assert.equal(draft.complete, true);
  assert.deepEqual(
    draft.inspections[0].entries.blockers.map((b) => b.field),
    ['replicates', 'volumeUl'],
  );
  const bound = resolve(partial + ' BIND p.replicates=1; BIND p.volumeUl=50 [uL]; EXPLAIN PLAN p;');
  const plan = bound.inspections.at(-1).entries;
  assert.equal(plan.ready, true);
  assert.equal(plan.action.volumeUl, 50);
  assert.equal(plan.complete, false);
  assert.throws(() => resolve(partial + ' BIND p.points=2;'), { code: 'CLL_SEMANTIC' });
});

test('console stages without dispatch and protects both unsaved edits and existing files', (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'cll-console-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const file = join(dir, 'one draft.cll'),
    out = join(dir, 'next.cll');
  const original =
    '-- β\nUSE PROJECT @study;\nOPEN plate_layout;\nDESIGN d USING read(labware = ?plate);\nEXPLAIN PLAN d;\n';
  writeFileSync(file, original);
  const session = ['console', '--profile', 'fixture', '--project', 'STU-fixture'];
  const staged = run(session, '.load ' + file + '\n.quit\n');
  assert.doesNotMatch(staged.stdout, /PLAN d|applied|Preview blocked|Review required/);
  const result = run(
    session,
    [
      '.load ' + file,
      'SHOW UNRESOLVED FOR d;',
      'BIND d.plate =',
      '@assay_plate;',
      '.diff',
      '.quit',
      '.save ' + out,
      'EXPLAIN PLAN d;',
      '.quit',
    ].join('\n'),
  );
  assert.match(result.stderr, /Unsaved draft/);
  assert.match(result.stdout, /Draft revision [a-f0-9]{64}/);
  assert.match(result.stdout, /Review required · 1 event · unapplied/);
  assert.match(result.stdout, /\+ BIND d.plate/);
  assert.equal(readFileSync(out, 'utf8'), original + '\nBIND d.plate =\n@assay_plate;\n');
  run(session, '.load ' + out + '\n.save ' + file + '\n.quit', 5);
  assert.equal(readFileSync(file, 'utf8'), original);
});
test('console frames semicolons, reports navigation and refuses profile fallback', async () => {
  const { splitLine, completion } = await import('./cll-console.mjs');
  assert.deepEqual(splitLine('SHOW TYPES; "a;b"; -- ;'), {
    parts: ['SHOW TYPES;', ' "a;b";'],
    rest: ' -- ;',
  });
  assert.ok(completion()('DESCRIBE OPERATION serial_')[0].includes('serial_dilution'));
  const result = run(
    ['console', '--fixture'],
    'OPEN plate_layout;\nDESIGN sample USING read( -- ;\n labware=@assay_plate, mode="a;b");\nEXPLAIN INTENT sample;\n.quit!',
  );
  assert.match(result.stdout, /"applied":false/);
  assert.match(result.stdout, /mode="a;b"/);
  run(['console', '--profile', 'lab'], '', 2);
  run(['console', '--fixture', '--project', 'elsewhere'], '', 4);
  run(['console'], 'SHOW TYPES', 1);
  run(['console', '--fixture'], 'USE PROJECT @other;\n.quit!', 4);
});
test('inspector attachment preserves exact batch results and priority', () => {
  const src = '-- β\nDESIGN d USING read(labware = ?plate);';
  const args = ['explain', 'plan', '--format', 'json', '-'];
  const normal = JSON.parse(run(args, src, 3).stdout);
  const { document, ...attached } = JSON.parse(run([...args, '--include-source'], src, 3).stdout);
  assert.equal(document.source, src);
  assert.equal(document.revision, normal.results[0].revision);
  assert.deepEqual(attached, normal);
  const bad = run(['check', '--format', 'json', '--bad'], src, 2);
  assert.equal(JSON.parse(bad.stdout).status, 'error');
  assert.equal(bad.stderr, '');
});

test('migration retains UTF-8 source, original action order, exact numeric spelling and unresolved roles', (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'cll-migration-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const file = join(dir, 'old.yaml');
  const source =
    '# β\nintentId: history\nactions:\n  - action: transfer\n    source: plate\n    volumeUl: 1.2500\n  - action: read\n    labware: plate\n    mode: "α; OPEN workspace;"\nunresolved:\n  - label: x\n    reason: pending\n';
  writeFileSync(file, source);
  const result = JSON.parse(run(['migrate', '--format', 'json', file], '', 3).stdout);
  const [review] = result.results;
  assert.equal(result.complete, false);
  assert.equal(review.original.source, source);
  assert.equal(readFileSync(file, 'utf8'), source);
  assert.equal(review.applied, false);
  assert.equal(review.requiresReview, true);
  assert.deepEqual(
    review.actions.map((a) => a.operation),
    ['transfer', 'read'],
  );
  assert.match(review.actions[0].candidate, /volumeUl = 1\.2500/);
  assert.match(review.actions[0].candidate, /source = \?legacy_source/);
  assert.equal(parseCll(review.actions[1].candidate).statements.length, 1);
  assert.equal(review.issues.filter((i) => i.code === 'CLL_LEGACY_STATE_OR_CHANGE').length, 2);
  for (const code of ['CLL_LEGACY_ORDER', 'CLL_LEGACY_UNRESOLVED'])
    assert.ok(review.issues.some((i) => i.code === code));
  run(['migrate', '--write', file], '', 2);
  assert.equal(readFileSync(file, 'utf8'), source);
});
test('malformed shorthand cannot inject new operations or authorities', () => {
  const invalid = JSON.parse(
    run(['migrate', '--format', 'json', '-'], 'intentId: x\nactions: [{action: invent, grant: true}]', 1)
      .stdout,
  );
  assert.equal(invalid.diagnostics[0].code, 'CLL_LEGACY_INVALID');
  assert.deepEqual(invalid.results, []);
});
test('migration accounting detects dropped values and changed candidate text', async () => {
  const { measureMigration, diffPaths } = await import('./cll-qualify.mjs');
  const { legacyReader } = await import('./cll-legacy.mjs');
  const reader = await legacyReader();
  const source = 'intentId: x\nactions: [{action: read, mode: "α"}]';
  assert.equal(measureMigration(reader, source).ok, true);
  for (const mutate of [(a) => a.fields.pop(), (a) => (a.candidate = a.candidate.replace('α', 'β'))]) {
    assert.equal(
      measureMigration((s) => {
        const review = reader(s);
        mutate(review.actions[0]);
        return review;
      }, source).ok,
      false,
    );
  }
  assert.deepEqual(diffPaths({ x: [{ a: 1 }] }, { x: [{ a: 2 }] }), ['$.x.0.a']);
});
test('qualification replays the pinned suite twice, separates drift from isolation and limits preview claims', async () => {
  const { qualify, markdown } = await import('./cll-qualify.mjs');
  const cwd = process.cwd();
  const report = await qualify();
  assert.equal(process.cwd(), cwd);
  assert.equal(report.historical.length, 15);
  assert.equal(report.inserts.counts, null);
  assert.equal(report.inserts.passed, true);
  assert.deepEqual(
    report.inserts.rows.map((r) => r.type),
    ['material', 'equipment'],
  );
  assert.ok(
    report.inserts.rows.every(
      (r) => r.syntax && r.semantic && r.planning && r.review === null && r.committed === null,
    ),
  );
  assert.match(markdown(report), /INSERT qualification/);
  assert.equal(report.summary.isolated, 15);
  assert.equal(report.summary.preserved, 18);
  assert.equal(report.summary.exact, report.historical.filter((r) => r.match).length);
  assert.ok(report.migrations.every((r) => r.fragmentsRoundTrip && r.literal + r.reviewFields === r.fields));
  assert.equal(report.passed, !report.failures.length);
  assert.ok(
    report.historical.every(
      (r) => r.match === !report.failures.some((f) => f.code === 'CLL_REPLAY_DRIFT' && f.path === r.name),
    ),
  );
  assert.ok(
    report.rules.every(
      (r) =>
        (r.installed === r.sha256) ===
        !report.failures.some((f) => f.code === 'CLL_RULE_DRIFT' && f.path === r.path),
    ),
  );
  assert.ok(Object.values(report.flow).every(Boolean));
  assert.deepEqual(
    report.matrix.filter((r) => r.preview).map((r) => r.name),
    ['read', 'serial_dilution'],
  );
  const serial = report.matrix.find((r) => r.name === 'serial_dilution');
  assert.equal(serial.mapping, 2);
  assert.match(serial.probe, /direction=left_to_right/);
  assert.ok(serial.fields.includes('direction'));
  assert.ok(report.matrix.every((r) => !r.execution));
  assert.match(markdown(report), /Capability matrix/);
});

import { planObjective, resolveCll } from '../src/cll/resolve.ts';
const insertExample = (file) =>
  readFileSync(new URL('../../examples/cll/' + file + '.cll', import.meta.url), 'utf8');
test('one-row insert plans round-trip and bind without committing or compiling events', () => {
  for (const file of ['provisional-material', 'equipment-proposal']) {
    const text = insertExample(file);
    roundtrip(text);
    const result = resolve(text);
    const plan = planObjective(result.objectives[0]);
    assert.equal(plan.ready, true);
    assert.equal(plan.action, null);
    assert.equal(plan.applied, false);
    assert.equal(plan.pins.semanticDigest, result.semanticDigest);
    assert.equal(plan.returning[0].status, 'pending-host');
    assert.equal(plan.supplied.id, undefined);
    assert.equal(plan.gates.includes('physical-attestation'), file === 'equipment-proposal');
    const report = JSON.parse(
      run(['explain', 'plan', '--fixture', '--include-source', '--format', 'json', '-'], text).stdout,
    );
    assert.deepEqual(report.results[0].entries.plan, plan);
    assert.equal(report.results[0].entries.applied, false);
    assert.deepEqual(resolve(report.document.source).objectives, result.objectives);
  }
  const equipment = resolve(insertExample('equipment-proposal'));
  assert.equal(equipment.inspections[0].entries[0].slot, 'serial');
  assert.equal(equipment.inspections[1].entries.supplied.serialNumber, 'DEMO-001');
  roundtrip('DESIGN insert USING values WITH provisional = returning;');
  roundtrip('insert into material(name,domain) values ("µ🔬","other");');
  assert.throws(() =>
    resolveCll({ ...parseCll(insertExample('provisional-material')), version: '2' }, ctx, 'test'),
  );
});
test('missing, omitted, explicit and bound insert inputs remain distinct', () => {
  const source = 'INSERT INTO equipment (model, serialNumber) VALUES ("test", ?serial) AS device;';
  const draft = resolve(source);
  assert.deepEqual(draft.diagnostics.map((d) => d.slot).sort(), ['name', 'serial']);
  assert.equal(planObjective(draft.objectives[0]).ready, false);
  const edit = bindSource(source, ctx, 'BIND device.name = "Reader";', draft.revision);
  assert.deepEqual(
    edit.result.diagnostics.map((d) => d.slot),
    ['serial'],
  );
  assert.throws(() => bindSource(edit.source, ctx, 'BIND device.serial = "abc";', draft.revision), {
    code: 'CLL_STALE',
  });
  assert.throws(() => resolve(source + ' BIND device.serial = 34;'));
  assert.throws(() =>
    resolve('INSERT INTO material(name,domain) VALUES (?x,?x) AS m; BIND m.x = "invalid";'),
  );
});
test('insert rejects protected metadata, unsupported shapes, wrong types and unauthorized targets', () => {
  for (const text of [
    'INSERT INTO equipment(name,name) VALUES ("n","m");',
    'INSERT INTO equipment(name) VALUES ("n","m");',
    'INSERT INTO equipment(name) VALUES ("n"),("m");',
    'INSERT INTO equipment(name) SELECT a.name FROM a AS a;',
    'INSERT INTO equipment(name) VALUES (NULL);',
    'INSERT INTO equipment(name) VALUES (1.200 [mL]);',
    'INSERT INTO equipment(name) VALUES (@assay_plate);',
    'INSERT INTO equipment(name) VALUES ("n") RETURNING state;',
    'INSERT PROVISIONAL INTO equipment(name) VALUES ("n");',
    'INSERT INTO sample(name) VALUES ("n");',
    'INSERT INTO material(name,domain) VALUES ("n","missing");',
    'INSERT INTO material(name) VALUES ("n"); INSERT INTO equipment(name) VALUES ("m");',
    ...[
      'provisional',
      'status',
      'id',
      'kind',
      'expiresAt',
      'owner',
      'approval',
      'evidence',
      'state',
      '__proto__',
    ].map((key) => 'INSERT INTO material(' + key + ') VALUES ("forged");'),
  ])
    assert.throws(() => resolve(text), undefined, text);
  const text = '-- 🔬\nINSERT INTO material (name, status) VALUES ("a","b");';
  assert.throws(
    () => resolve(text),
    (e) => Buffer.from(text).subarray(e.span.start, e.span.end).toString() === 'status',
  );
  const mixed = 'SHOW TYPES; ' + insertExample('provisional-material');
  assert.throws(() => query(catalog, mixed));
  assert.throws(() => resolve(mixed));
});
test('a drifted native adapter makes creation unavailable without hiding the readable type', () => {
  const changed = loadCatalogSources((path) => {
    const data = yaml(readFileSync(new URL('../../' + path, import.meta.url), 'utf8'));
    if (path === 'config/agent/native-creation.yaml')
      data.owners['local-record-creation'].kinds.material.physical = true;
    return data;
  });
  assert.ok(!changed.creations.has('material'));
  assert.ok(changed.schemas.material);
  assert.throws(() => resolveSource(insertExample('provisional-material'), resolutionContext({}, changed)), {
    code: 'CLL_UNAVAILABLE',
  });
});

test('an installed synthetic type can plan through declarations alone', () => {
  const schema = 'urn:cll:fixture:label';
  const sources = loadCatalogSources((path) => {
    if (path === 'schema/lab/fixture_label.schema.yaml')
      return {
        $id: schema,
        required: ['id', 'kind', 'name'],
        properties: { id: { type: 'string' }, kind: { const: 'fixture_label' }, name: { type: 'string' } },
      };
    if (path === 'schema/lab/fixture_label.lint.yaml') return { lintVersion: 1, schemaId: schema, rules: [] };
    const data = yaml(readFileSync(new URL('../../' + path, import.meta.url), 'utf8'));
    if (path === 'schema/language/catalog.yaml') {
      data.types.fixture_label = 'lab/fixture_label.schema.yaml';
      data.creation.fixture_label = {
        ...data.creation.material,
        lint: 'lab/fixture_label.lint.yaml',
        fields: ['name'],
        returning: ['id'],
        duplicateKeys: ['name'],
      };
    }
    if (path === 'config/agent/native-creation.yaml')
      data.owners['local-record-creation'].kinds.fixture_label = {
        schema,
        prefix: 'LABEL-',
        physical: false,
      };
    if (path === 'components/local-record-creation/native.yaml' || path === 'config/agent/components/local-record-creation.yaml') {
      data.discovery.directCreationKinds.push('fixture_label');
      data.outputs.fixture_label = { recordKind: 'fixture_label', schema };
    }
    return data;
  });
  const resolved = resolveSource(
    'INSERT INTO fixture_label(name) VALUES ("Local") RETURNING id;',
    resolutionContext({}, sources),
  );
  assert.deepEqual(planObjective(resolved.objectives[0]).supplied, { name: 'Local' });
  assert.throws(() =>
    resolveSource(
      'INSERT PROVISIONAL INTO fixture_label(name) VALUES ("Local");',
      resolutionContext({}, sources),
    ),
  );
});
test('the insert console stages questions, answers and a plan without a preview host', () => {
  const input = [
    'INSERT INTO material(name,domain) VALUES ("Label",?class) AS concept RETURNING id;',
    'SHOW UNRESOLVED FOR concept;',
    'BIND concept.class="media";',
    'EXPLAIN PLAN concept;',
    '.quit!',
    '',
  ].join('\n');
  const { stdout } = run(['console'], input);
  assert.match(stdout, /concept.class/);
  assert.match(stdout, /domain bound "media"/);
  assert.match(stdout, /RETURNING id pending-host/);
});

test('dependency inspections preserve contextual keywords and invalidate affected inputs', () => {
  const design = 'DESIGN changes USING serial_dilution WITH medium = material("RPMI"), factor = ?ratio;';
  const source =
    design +
    'SHOW PROVISIONAL FOR changes; BIND changes.ratio = 3; SHOW CHANGES FOR changes; SHOW DEPENDENCIES FOR changes;';
  roundtrip(source);
  const [proposals, changes, review] = resolve(source).inspections.map((i) => i.entries);
  assert.equal(proposals[0].field, 'medium.label');
  assert.ok(changes[1].invalidates.includes('changes.field.factor'));
  assert.deepEqual(review.readiness, { planning: true, layout: false, simulation: false, execution: false });
  for (const [topic, expected] of [
    ['dependencies', review],
    ['changes', changes],
    ['provisional', proposals],
  ]) {
    const output = run(['show', topic, '--fixture', '--format', 'json', '-'], source);
    assert.deepEqual(JSON.parse(output.stdout).results[0].entries, expected);
  }
});

test('a symbolic label becomes eligible only after its answer is bound', () => {
  const result = resolve(
    'DESIGN assay USING serial_dilution WITH medium = material(?label); SHOW PROVISIONAL FOR assay; BIND assay.label = "RPMI"; SHOW PROVISIONAL FOR assay;',
  );
  assert.deepEqual(result.inspections[0].entries, []);
  assert.equal(result.inspections[1].entries[0].name, 'RPMI');
});

test('console hands a complete insert to the native review as a private file only', () => {
  const dir = mkdtempSync(join(tmpdir(), 'cll-review-'));
  try {
    const file = join(dir, 'review.cll');
    const source = 'INSERT INTO equipment(name) VALUES ("Reader");';
    assert.match(run(['console'], source + '\n.review ' + file + '\n.quit\n').stdout, /Authenticated review/);
    assert.equal(readFileSync(file, 'utf8').trim(), source);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('single-target edits pin revisions, reject protected fields and keep history read-only', () => {
  const change = 'UPDATE material @"MAT-X" EXPECT REVISION "v1" SET name = "Medium", domain = "media";';
  roundtrip(change);
  roundtrip('RETIRE equipment @"EQP-X" EXPECT REVISION "v2";');
  assert.equal(resolve(change).objectives[0].design.expected, 'v1');
  assert.throws(() => resolve(change.replace('name =', 'id =')));
  assert.throws(() => resolve(change.replace('name =', 'domain =')));
  assert.throws(() => resolve(change.replace('EXPECT REVISION "v1"', '')));
  assert.match(run(['query', '--fixture', 'SHOW HISTORY OF @material;']).stdout, /derived-1/);
});

test('experimental batch CLI requires a closed fixture, never sends proposals to review', () => {
  const source = 'INSERT INTO equipment(name) SELECT s.id FROM samples(@study) AS s;';
  run(['propose', '-'], source, 2);
  const result = JSON.parse(run(['propose', '--fixture', '-'], source).stdout);
  assert.equal(result.approvable, false);
  assert.equal(result.applied, false);
  assert.equal(result.proposals.length, 3);
  assert.ok(result.proposals.every((r) => r.evidence.length === 1));
});

test('operation descriptions expose the same checked parameter dependencies and units as resolution', () => {
  const [transfer, series] = query(
    catalog,
    'DESCRIBE OPERATION transfer; DESCRIBE OPERATION serial_dilution;',
  ).map((r) => r.entries[0].details);
  assert.deepEqual(
    transfer.parameters,
    Object.fromEntries(resolutionContext().operations.get('transfer').parameters),
  );
  assert.equal(transfer.layoutProjection, 'plate');
  assert.deepEqual(series.parameters.volumeUl.dependsOn, ['finalWellVolumeUl', 'factor']);
  assert.equal(series.parameters.replicates.responsibility, 'deferred-decision');
  assert.match(
    run(['query', 'DESCRIBE OPERATION transfer;']).stdout,
    /target provision-or-select · depends on targetFormat/,
  );
});

const plateFile = fileURLToPath(new URL('../../examples/plates/review.yaml', import.meta.url));
test('plate viewer shares graph replay, overlays, inspection and step boundaries', () => {
  const show = ['plate', 'show', '@demo', '--file', plateFile];
  const text = run([...show, '--by', 'material']).stdout;
  assert.match(text, /Amber \+ Blue/);
  assert.doesNotMatch(text, /\x1b/);
  assert.match(run([...show, '--by', 'volume']).stdout, /C +10 +10 +35 +25/);
  const inspected = run(['plate', 'inspect', plateFile, 'c3', '--format=json']);
  const well = JSON.parse(inspected.stdout);
  assert.equal(well.volumeUl, 35);
  assert.deepEqual(well.history, ['first', 'second']);
  assert.equal(JSON.parse(run([...show, '--at', 'first', '--format=json']).stdout).wells.C3.volumeUl, 10);
  const changes = JSON.parse(
    run(['plate', 'diff', plateFile, '--from', 'step-1', '--to', 'step-2', '--format=json']).stdout,
  );
  assert.equal(changes.wells.C3.state, 'Changed');
  assert.equal(changes.wells.A1.state, 'Unchanged');
  assert.equal(changes.wells.A12.state, 'Added');
  assert.match(run(['plate', 'inspect', plateFile, 'Z99'], '', 2).stderr, /outside/);
  assert.match(run([...show, '--at', 'stale'], '', 2).stderr, /Unknown event/);
});

test('plate viewer uses CLL draft positions and preserves unknowns', () => {
  const src =
    'DESIGN d USING serial_dilution ON ?dest WITH direction=right_to_left, points=8, targetFormat="96-well";';
  const view = JSON.parse(run(['plate', 'show', '-', '--format=json'], src).stdout);
  assert.deepEqual(view.wells.A1, { state: 'Planned', point: 8 });
  assert.equal(view.wells.A8.point, 1);
  assert.equal(view.wells.B1.state, 'Unassigned');
  assert.match(run(['plate', 'show', '-'], src.replace('points=8', 'points=?n'), 2).stderr, /Layout pending/);
  const unknown = JSON.parse(run(['plate', 'inspect', '@plate', 'B2', '--fixture', '--format=json']).stdout);
  assert.equal(unknown.unused.reason, 'unknown');
  const diff = run([
    'plate',
    'diff',
    '@prior_plate',
    '--fixture',
    '--from',
    'yesterday_close',
    '--to',
    'current',
  ]);
  assert.match(diff.stdout, /Removed/);
});

test('plate viewer paginates large grids, keeps focus visible and escapes terminal controls', async () => {
  const { renderPlate } = await import('./cll-plate.mjs');
  const { plateSource } = await import('./plate-projection.mjs');
  const load = await plateSource(plateFile, 'demo', {});
  const plate = await load();
  plate.name = '\x1b[2J';
  plate.wells.A1.materials = ['\x1b[31m'];
  const narrow = renderPlate(plate, { width: 18, by: 'material' });
  assert.doesNotMatch(narrow, /\x1b/);
  assert.equal(narrow.split('\n').filter((line) => line.startsWith(' A ')).length, 3);
  const focus = renderPlate(plate, { width: 18, height: 14, cursor: 'H12', color: true });
  assert.match(focus, /\x1b\[7;1m/);
  assert.match(focus, /H12  Occupied/);
  assert.doesNotMatch(focus, /\n A /);
});

test('plate viewer preserves AA through AF on a 1536-well plate and rejects pending volumes', () => {
  const graph = {
    labwares: [{ labwareId: 'large', addressing: { type: 'grid', rows: 32, columns: 48 } }],
    events: [
      {
        event_type: 'add_material',
        eventId: 'pending',
        details: { labwareId: 'large', wells: ['AF48'], material: 'Example' },
      },
    ],
  };
  const inspect = ['plate', 'inspect', '-', 'AF48'];
  assert.match(run(inspect, JSON.stringify(graph), 2).stderr, /Pending volume/);
  graph.events[0].details.volumeUl = 12.3456;
  assert.match(run(inspect, JSON.stringify(graph)).stdout, /AF48  Occupied  12.3 µL/);
  assert.equal(
    JSON.parse(run([...inspect, '--format=json'], JSON.stringify(graph)).stdout).volumeUl,
    12.3456,
  );
});
