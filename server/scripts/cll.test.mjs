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
