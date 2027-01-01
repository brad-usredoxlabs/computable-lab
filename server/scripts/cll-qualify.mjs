import { qualifyInserts, insertMarkdown } from './cll-insert-qualification.mjs';
// Historical replay is offline only. No re-bless or update mode. The historical manifest owns fixture identities.
import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { createJiti } from 'jiti';
import { parse } from 'yaml';
import { isDeepStrictEqual } from 'node:util';
import { parseCll, formatCll } from '../src/cll/index.ts';
import { ResolutionError, planObjective } from '../src/cll/resolve.ts';
import { loadCatalogSources } from './cll-catalog.mjs';
import { legacyReader, sha256 } from './cll-legacy.mjs';
import { resolutionContext, resolveSource, bindSource } from './cll-resolution.mjs';
import { fixturePreview } from './cll-preview.mjs';

const root = fileURLToPath(new URL('../../', import.meta.url));
const goldens = 'server/src/compiler/scientistIntent/goldens/';
const read = (path) => readFileSync(root + path);
const hash = (path) => sha256(read(path));
const config = 'server/scripts/cll-qualification.json';
const pins = JSON.parse(read(config));
const ms = (n) => Number(n.toFixed(3));
function revision() {
  const git = (...args) =>
    execFileSync('git', args, { cwd: root, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }).trim();
  try {
    return {
      commit: git('rev-parse', 'HEAD'),
      dirty: !!git(
        'status',
        '--porcelain',
        '--',
        'server',
        'schema',
        'config',
        'examples/cll',
        'package.json',
        'pnpm-lock.yaml',
      ),
    };
  } catch {
    return { commit: null, dirty: null };
  }
}
export function diffPaths(a, b, path = '$', out = []) {
  if (out.length >= 5 || Object.is(a, b)) return out;
  if (a && b && typeof a === 'object' && typeof b === 'object' && Array.isArray(a) === Array.isArray(b)) {
    for (const key of new Set([...Object.keys(a), ...Object.keys(b)])) {
      if (out.length >= 5) break;
      diffPaths(a[key], b[key], path + '.' + key, out);
    }
  } else out.push(path);
  return out;
}

export function measureMigration(reader, source) {
  const start = performance.now();
  const result = reader(source);
  const original = result.original;
  const raw = parse(source);
  const restored = result.actions.map((a) =>
    Object.fromEntries([['action', a.operation], ...a.fields.map((f) => [f.field, f.value])]),
  );
  const fields = result.actions.flatMap((a) => a.fields);
  const projected = result.actions.filter((a) => a.candidate).flatMap((a) => a.fields);
  const literal = projected.filter((f) => f.expression && !f.expression.startsWith('?')).length;
  const fragmentsRoundTrip = result.actions.every((a) => {
    if (!a.candidate) return true;
    const doc = parseCll(a.candidate);
    const [design] = doc.statements;
    if (
      doc.statements.length !== 1 ||
      design.kind !== 'design' ||
      design.operation.name !== a.operation ||
      design.options.length !== a.fields.length
    )
      return false;
    const bytes = Buffer.from(a.candidate);
    return design.options.every(({ name, value }, index) => {
      const field = a.fields[index];
      const expression = bytes.subarray(value.span.start, value.span.end).toString();
      return (
        name === field.field &&
        expression === field.expression &&
        (value.kind === 'unknown' || Object.is(field.value, parse(expression)))
      );
    });
  });
  const ok =
    fragmentsRoundTrip &&
    isDeepStrictEqual(raw.actions, restored) &&
    original.source === source &&
    original.sha256 === sha256(source) &&
    result.applied === false &&
    result.requiresReview &&
    result.actions.every((a) =>
      result.issues.some(
        (i) => i.path === 'actions[' + a.index + ']' && i.code === 'CLL_LEGACY_STATE_OR_CHANGE',
      ),
    );
  return {
    ok,
    fragmentsRoundTrip,
    sourceHash: original.sha256,
    actions: result.actions.length,
    fragments: result.actions.filter((a) => a.candidate).length,
    fields: fields.length,
    literal,
    reviewFields: fields.length - literal,
    gaps: [...new Set(result.issues.map((i) => i.code))],
    unmapped: result.actions.flatMap((a) =>
      a.fields
        .filter((f) => !a.candidate || f.expression?.startsWith('?'))
        .map((f) => a.operation + '.' + f.field),
    ),
    ms: ms(performance.now() - start),
  };
}

async function capabilities(sources, context, examples) {
  const probes = {
    read: examples['read-preview.cll'],
    serial_dilution:
      'DESIGN sample USING serial_dilution ON @assay_plate WITH direction=left_to_right, factor=2, points=3, replicates=1, volumeUl=50 [uL];',
  };
  const rows = [];
  for (const name of [
    ...context.operations.keys(),
    ...sources.manifest.operations.registry.map((k) => 'registry_' + k),
  ]) {
    const source = (Object.hasOwn(probes, name) ? probes[name] : null) ?? 'DESIGN sample USING ' + name + ';';
    const row = { name, syntax: false, semantic: false, preview: false, execution: false, probe: source };
    rows.push(row);
    try {
      parseCll(source);
      row.syntax = true;
      const resolved = resolveSource(source, context);
      row.semantic = !resolved.diagnostics.some((d) => d.severity === 'error');
      const mapping = context.operations.get(name)?.preview;
      if (!mapping) continue;
      row.mapping = mapping.revision;
      row.fields = Object.keys(mapping.fields);
      if (!probes[name]) continue;
      const preview = await fixturePreview(resolved, resolved.objectives[0].objective, context);
      row.events = preview.artifact?.events.length ?? 0;
      row.preview =
        preview.complete && preview.applied === false && preview.reviewRequired === true && row.events > 0;
      if (!row.preview) row.code = preview.code;
    } catch (e) {
      row.code = e.code ?? e.diagnostic?.code ?? 'CLL_PROBE_ERROR';
    }
  }
  return rows;
}

function checkRevisionFlow(context, source) {
  const before = resolveSource(source, context);
  const answer = 'BIND screening.target = @assay_plate;';
  const edit = bindSource(source, context, answer, before.revision);
  const reopened = resolveSource(edit.source, context);
  const formatted = resolveSource(formatCll(edit.source), context);
  const plan = planObjective(reopened.objectives[0]);
  const isolated = resolveSource(source, context);
  const denied = structuredClone(context);
  denied.references.delete(context.aliases.get('assay_plate'));
  let rejected = false;
  try {
    resolveSource(edit.source, denied);
  } catch (e) {
    if (e.code !== 'CLL_UNAVAILABLE') throw e;
    rejected = true;
  }
  return {
    revokedReferenceDenied: rejected,
    targetBound:
      before.diagnostics.some((d) => d.slot === 'target') &&
      !reopened.diagnostics.some((d) => d.slot === 'target') &&
      reopened.objectives[0].bindings.some((b) => b.slot === 'target'),
    preserved:
      edit.source.startsWith(source) &&
      reopened.revision === edit.result.revision &&
      formatted.semanticDigest === reopened.semanticDigest,
    isolated: isDeepStrictEqual(before, isolated) && before.revision !== reopened.revision,
    blocked: !plan.ready && !plan.action && plan.blockers.some((b) => b.field === 'source') &&
      plan.obligations.some((b) => b.field === 'direction' && b.status === 'mapped'),
  };
}

export async function qualify({ disposable = false } = {}) {
  const cwd = process.cwd();
  try {
    process.chdir(root + 'server');
    const loader = createJiti(import.meta.url, { fsCache: false });
    const kernel = await loader.import('../src/compiler/scientistIntent/goldens/replayKernel.ts');
    const sources = loadCatalogSources(),
      context = resolutionContext({ fixture: true }, sources);
    const reader = await legacyReader(resolutionContext({}, sources));
    const manifestPath = goldens + 'MANIFEST.yaml';
    const expected = new Map([
      [manifestPath, pins.manifest],
      [config, hash(config)],
    ]);
    const failures = [];
    const fail = (code, path) => failures.push({ code, path });
    function checkFiles() {
      for (const [file, pin] of expected)
        if (hash(file) !== pin)
          throw new ResolutionError('CLL_PIN_DRIFT', 'Qualification input changed: ' + file, {
            start: 0,
            end: 0,
          });
    }
    checkFiles();
    const manifest = kernel.loadManifest();
    for (const f of [...manifest.fixtures, ...manifest.records]) expected.set(goldens + f.path, f.sha256);
    for (const [file, pin] of Object.entries(pins.shorthand))
      expected.set('server/src/ai/fixtures/' + file, pin);
    for (const [file, pin] of Object.entries(pins.examples)) expected.set('examples/cll/' + file, pin);
    checkFiles();
    const rules = manifest.treeState.map((t) => ({ ...t, installed: hash(t.path) }));
    for (const r of rules) if (r.installed !== r.sha256) fail('CLL_RULE_DRIFT', r.path);
    const examples = Object.fromEntries(
      Object.keys(pins.examples).map((k) => [k, read('examples/cll/' + k).toString()]),
    );
    const report = {
      version: 1,
      runtime: process.version,
      revision: revision(),
      historicalBase: manifest.baseCommit,
      manifest: pins.manifest,
      suite: hash(config),
      rules,
      context: context.revision,
      filesChecked: expected.size,
      historical: [],
      migrations: [],
      failures,
    };
    function migrate(id, source) {
      try {
        const row = { id, ...measureMigration(reader, source) };
        report.migrations.push(row);
        if (!row.ok) fail('CLL_PRESERVATION', id);
      } catch (e) {
        report.migrations.push({ id, ok: false, error: e.code ?? 'CLL_MIGRATION_ERROR' });
        fail('CLL_MIGRATION_ERROR', id);
      }
    }
    for (const file of Object.keys(pins.shorthand))
      migrate(file, read('server/src/ai/fixtures/' + file).toString());
    const replay = async (name) => {
      const fixture = kernel.fixtureFromManifest(manifest, name);
      const prior = structuredClone(fixture);
      const start = performance.now();
      const run = await kernel.runGolden(fixture);
      const elapsed = ms(performance.now() - start);
      return {
        run,
        elapsed,
        unchanged: isDeepStrictEqual(prior, fixture),
        digest: sha256(kernel.stableStringify({ status: run.status, body: run.normalized })),
      };
    };
    for (const { name } of manifest.fixtures) {
      const fixture = kernel.fixtureFromManifest(manifest, name);
      migrate(name, JSON.stringify(fixture.modelOutput));
      const record = kernel.recordFromManifest(manifest, name);
      const row = { name, expected: record.status, match: false, isolated: false };
      report.historical.push(row);
      try {
        const { run, elapsed, digest, unchanged } = await replay(name);
        const match = kernel.deepEqualGolden(run, record).ok;
        Object.assign(row, {
          match,
          status: run.status,
          ms: elapsed,
          digest,
          unchanged,
          writes: run.spies.writeCalls,
          reasons: [...new Set((run.payload.clarifications ?? []).map((c) => c.reason))],
          changed: match ? [] : diffPaths(record.body, run.normalized),
        });
        if (!match) fail('CLL_REPLAY_DRIFT', name);
      } catch {
        fail('CLL_REPLAY_ERROR', name);
      }
    }
    // Fresh records in reversed order exercise cross-request state isolation.
    for (const row of [...report.historical].reverse()) {
      try {
        const repeat = await replay(row.name);
        row.isolated =
          repeat.digest === row.digest &&
          repeat.unchanged &&
          row.unchanged &&
          row.writes === 0 &&
          repeat.run.spies.writeCalls === 0;
      } catch {
        fail('CLL_REPEAT_ERROR', row.name);
      }
      if (!row.isolated) fail('CLL_ISOLATION', row.name);
    }
    report.flow = checkRevisionFlow(context, examples['screening.cll']);
    for (const [test, ok] of Object.entries(report.flow)) if (!ok) fail('CLL_REVISION_FLOW', test);
    report.inserts = qualifyInserts(sources, disposable);
    for (const failure of report.inserts.failures) fail('CLL_INSERT_QUALIFICATION', failure);
    report.matrix = await capabilities(sources, context, examples);
    for (const r of report.matrix)
      if (
        !r.syntax ||
        r.semantic !== context.operations.has(r.name) ||
        (!r.semantic && r.code !== 'CLL_UNAVAILABLE') ||
        Boolean(r.mapping) !== r.preview
      )
        fail('CLL_CAPABILITY', r.name);
    checkFiles();
    const h = report.historical;
    const times = h
      .map((r) => r.ms)
      .filter(Number.isFinite)
      .sort((a, b) => a - b);
    const percentile = (p) => (times.length ? times[Math.ceil(times.length * p) - 1] : null);
    const sum = (key) => report.migrations.reduce((n, r) => n + (r[key] ?? 0), 0);
    report.summary = {
      cases: h.length,
      exact: h.filter((r) => r.match).length,
      statusMatches: h.filter((r) => r.status === r.expected).length,
      clarifications: h.filter((r) => r.status === 422).length,
      ambiguous: h.filter((r) => r.reasons?.includes('ambiguous-noun')).length,
      isolated: h.filter((r) => r.isolated).length,
      medianMs: percentile(0.5),
      p95Ms: percentile(0.95),
      preserved: report.migrations.filter((r) => r.ok).length,
      actions: sum('actions'),
      fragments: sum('fragments'),
      fields: sum('fields'),
      literal: sum('literal'),
      reviewFields: sum('reviewFields'),
      failures: failures.length,
    };
    if (!report.revision.commit || report.revision.dirty || !isDeepStrictEqual(report.revision, revision()))
      fail('CLL_UNPINNED_RUNTIME', 'Git checkout');
    report.summary.failures = failures.length;
    report.passed = !failures.length;
    return report;
  } finally {
    process.chdir(cwd);
  }
}

export function markdown(r) {
  const s = r.summary;
  const command = './scripts/cll qualify' + (r.inserts.profile === 'disposable' ? ' --disposable' : '');
  const lines = [
    '# CLL migration and qualification',
    '',
    '**' +
      (r.passed ? 'Qualified for the measured scope' : 'Qualification blocked') +
      '** · ' +
      s.failures +
      ' failed checks',
    '',
    'Runtime commit `' +
      (r.revision.commit ?? 'unknown') +
      '`' +
      (r.revision.dirty ? ' with local changes' : '') +
      ' · Node ' +
      r.runtime,
    '',
    'Historical base `' +
      r.historicalBase +
      '` · [Replay manifest](../server/src/compiler/scientistIntent/goldens/MANIFEST.yaml) SHA-256 `' +
      r.manifest +
      '`',
    '',
    '[Suite pins](../server/scripts/cll-qualification.json) SHA-256 `' +
      r.suite +
      '` · Fixture context `' +
      r.context +
      '`',
    '',
    ...insertMarkdown(r.inserts),
    '## Results',
    '',
    '- ' +
      s.exact +
      '/' +
      s.cases +
      ' normalized responses match exactly. ' +
      s.statusMatches +
      '/' +
      s.cases +
      ' HTTP statuses match.',
    '- ' +
      s.clarifications +
      ' responses require clarification. ' +
      s.ambiguous +
      ' include at least one ambiguous noun.',
    '- ' +
      s.isolated +
      '/' +
      s.cases +
      ' repeat with identical normalized responses in reverse order, unchanged fixture objects and zero store writes. ' +
      r.filesChecked +
      ' input hashes checked before and after replay.',
    '- First pass elapsed time per historical handler call has median ' +
      s.medianMs +
      ' ms and p95 ' +
      s.p95Ms +
      ' ms (nearest rank). This includes the canned model and fixture store. It excludes startup and live inference.',
    '- ' +
      s.preserved +
      '/' +
      r.migrations.length +
      ' migration inputs retain their original source and all action fields. ' +
      s.fragments +
      '/' +
      s.actions +
      ' actions yield symbolic fragments. ' +
      s.literal +
      '/' +
      s.fields +
      ' fields carry literals into fragments. ' +
      s.reviewFields +
      ' fields remain for review.',
    '- Screening declaration with inference disabled · ' +
      Object.entries(r.flow)
        .map(([k, v]) => k + ' ' + (v ? 'pass' : 'fail'))
        .join(' · '),
    '',
    '## Failed checks',
    '',
    ...r.failures.map((f) => '- `' + f.code + '` · ' + f.path),
    ...(r.passed ? ['None.'] : []),
    '',
    '## Installed rules',
    '',
    '| Contract | Historical SHA-256 | Installed SHA-256 |',
    '| --- | --- | --- |',
    ...r.rules.map((x) => '| ' + x.path + ' | `' + x.sha256 + '` | `' + x.installed + '` |'),
    '',
    '## Historical fidelity',
    '',
    'A 422 is a request for clarification. Exact matching uses the original replay kernel and its normalization rules. The table identifies the first changed path and lists clarification reasons. JSON includes up to five changed paths.',
    '',
    '| Case | Expected | Observed | First change | Reasons | Isolated | ms |',
    '| --- | --- | --- | --- | --- | --- | --- |',
    ...r.historical.map(
      (x) =>
        '| ' +
        x.name.split('.').at(-1) +
        ' | ' +
        x.expected +
        ' | ' +
        (x.status ?? 'error') +
        ' | ' +
        (x.match ? 'match' : (x.changed?.[0] ?? 'error')) +
        ' | ' +
        (x.reasons?.join(', ') || '—') +
        ' | ' +
        (x.isolated ? 'yes' : 'no') +
        ' | ' +
        (x.ms ?? '—') +
        ' |',
    ),
    '',
    '## Compatibility gaps',
    '',
    'Three standalone shorthand files are read verbatim. For manifest fixtures the adapter receives the recorded model output as JSON. The manifest pins the complete original YAML. Every action needs a scientist to distinguish existing state from requested change. Multiple actions retain their original order only in the review record. Fragments have no approval or execution authority.',
    '',
    '| Input | Fragments / actions | Literal fields / total | Review codes |',
    '| --- | --- | --- | --- |',
    ...r.migrations.map(
      (x) =>
        '| ' +
        x.id.replace(/^golden\.[^.]+\./, '') +
        ' | ' +
        (x.ok ? x.fragments + '/' + x.actions : 'error') +
        ' | ' +
        (x.ok ? x.literal + '/' + x.fields : '—') +
        ' | ' +
        (x.gaps?.map((g) => g.slice('CLL_LEGACY_'.length)).join(', ') ?? x.error) +
        ' |',
    ),
    '',
    'LABEL and SHAPE preserve unresolved identities or structured values. FIELD and OPERATION lack a published mapping. SYNTAX and TYPE withhold invalid fragments. METADATA and UNRESOLVED preserve extra context and prior questions for review.',
    '',
    '## Capability matrix',
    '',
    'All rows use the pinned fixture context above. Semantic support means a published signature accepted the probe, including any unresolved decisions. Registry-only names are discovery metadata. Verified previews cover only the tested fields and fixture geometry. Each preview shows its mapping revision. No execution is authorized.',
    '',
    '| Operation | Parses | Semantic | Verified preview | Execution |',
    '| --- | --- | --- | --- | --- |',
    ...r.matrix.map(
      (x) =>
        '| `' +
        x.name +
        '` | ' +
        (x.syntax ? 'yes' : 'no') +
        ' | ' +
        (x.semantic ? 'yes' : 'no') +
        ' | ' +
        (x.preview
          ? 'v' +
            x.mapping +
            ' · ' +
            x.events +
            (x.events === 1 ? ' event · ' : ' events · ') +
            x.fields.join(', ')
          : 'no') +
        ' | no |',
    ),
    '',
    'Reproduce with `' + command + '` or `' + command + ' --format json` from a clean checkout. Timings vary. Exit 1 signals failed qualification checks.',
  ];
  return lines.join('\n');
}
