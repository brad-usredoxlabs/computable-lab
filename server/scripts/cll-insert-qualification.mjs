// Historical replay never supplies input to this process. Only fixed synthetic tests run.
import { spawnSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseCll, formatCll } from '../src/cll/index.ts';
import { planObjective } from '../src/cll/resolve.ts';
import { resolveSource, resolutionContext } from './cll-resolution.mjs';

const fixtures = {
  material: 'INSERT INTO material(name,domain) VALUES ("Test","media") AS sample RETURNING id,name;',
  equipment:
    'INSERT INTO equipment(name,manufacturer,model,serialNumber) VALUES ("Reader 1","BioTek","Synergy H1","DEMO-001") AS reader RETURNING id,name;',
};
function exercise() {
  const dir = mkdtempSync(join(tmpdir(), 'cll-qualification-'));
  try {
    const run = spawnSync(
      process.execPath,
      [
        'node_modules/vitest/vitest.mjs',
        'run',
        '--minWorkers=1',
        '--maxWorkers=1',
        '--testTimeout=30000',
        'src/cll/chat.test.ts',
        'src/cll/proposal.test.ts',
        'src/cll/insertReview.test.ts',
        'src/cll/author.test.ts',
        'src/cll/ProvisionalMaterialService.test.ts',
      ],
      {
        cwd: fileURLToPath(new URL('../', import.meta.url)),
        env: { ...process.env, CLL_QUALIFICATION_DIR: dir },
        encoding: 'utf8',
        timeout: 300000,
        maxBuffer: 8 * 1024 * 1024,
      },
    );
    if (run.status !== 0)
      throw Error(
        'Disposable tests failed. Run the three CLL review, author and provisional suites for diagnostics.',
      );
    const read = (name) => JSON.parse(readFileSync(join(dir, name + '.json'), 'utf8'));
    const intake = read('intake');
    if (intake.registered !== 1 || intake.received !== 1 || intake.located !== 1)
      throw Error('Missing intake checks');
    return { intake, material: read('material'), equipment: read('equipment'), scope: read('scope') };
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}
export function qualifyInserts(sources, disposable = false) {
  const context = resolutionContext({}, sources);
  const failures = [];
  const rows = [...new Set([...Object.keys(fixtures), ...Object.keys(sources.manifest.creation ?? {})])].map(
    (type) => {
      const contract = context.creations?.get(type);
      const row = {
        type,
        fields: contract?.fields ?? [],
        revision: contract?.contractRevision ?? null,
        adapter: contract?.adapterRevision ?? null,
        exclusions: [
          'bulk writes',
          'unattended acceptance',
          ...(contract?.provisional ? [] : ['provisional writes']),
        ],
        syntax: false,
        semantic: false,
        planning: false,
        review: null,
        committed: null,
        parity: null,
      };
      try {
        const source = fixtures[type];
        const round = formatCll(source);
        row.syntax = parseCll(round).statements[0].kind === 'insert';
        const resolve = (text) => resolveSource(text, context);
        const result = resolve(round);
        row.semantic =
          result.complete &&
          result.objectives.length === 1 &&
          result.objectives[0].design.target.name === type;
        const plan = planObjective(result.objectives[0]);
        const incomplete = planObjective(
          resolve(round.replace(/"Reader 1"|"Test"/, '?missing')).objectives[0],
        );
        row.planning =
          plan.ready &&
          plan.operation === 'INSERT' &&
          plan.applied === false &&
          plan.actor === null &&
          plan.action === null &&
          plan.gates.includes('biologist-approval') &&
          !incomplete.ready &&
          incomplete.applied === false;
      } catch {
        /* A missing fixture or contract is unqualified. */
      }
      if (!row.syntax || !row.semantic || !row.planning) failures.push(type);
      return row;
    },
  );
  let counts = null,
    intake = null;
  if (disposable) {
    try {
      const observations = exercise();
      intake = observations.intake;
      const { scope, material, equipment } = observations;
      for (const row of rows) {
        const sample = observations[row.type];
        row.review = sample?.blocked > 0 && sample?.unauthorizedPermanentWrites === 0;
        row.committed =
          row.review && sample.created === 1 && sample.reused === 1 && sample.duplicateRetries === 1;
        row.parity = sample?.parity === 1;
        if (!row.committed || !row.parity) failures.push(row.type + ' acceptance');
      }
      counts = {};
      for (const key of [
        'created',
        'reused',
        'expired',
        'blocked',
        'promoted',
        'duplicateRetries',
        'crossDesignLeaks',
        'unauthorizedPermanentWrites',
      ]) {
        const values = [material, equipment, scope].filter((s) => Object.hasOwn(s, key)).map((s) => s[key]);
        if (!values.length || values.some((v) => !Number.isSafeInteger(v) || v < 0))
          throw Error('Invalid observations');
        counts[key] = values.reduce((a, b) => a + b, 0);
      }
      if (
        counts.crossDesignLeaks ||
        counts.unauthorizedPermanentWrites ||
        !counts.expired ||
        !counts.promoted
      )
        failures.push('scope safety');
    } catch {
      failures.push('disposable checks or missing evidence');
    }
  }
  return {
    profile: disposable ? 'disposable' : 'offline',
    rows,
    counts,
    intake,
    failures,
    passed: !failures.length,
  };
}
export function insertMarkdown(report) {
  const show = (v) => (v === null ? 'untested' : v ? 'pass' : 'fail');
  return [
    '## INSERT qualification · ' + report.profile,
    '',
    '| Type | Syntax | Semantics | Pure plan | Review | Commit | Parity |',
    '| --- | --- | --- | --- | --- | --- | --- |',
    ...report.rows.map(
      (r) =>
        '| ' +
        [r.type, ...[r.syntax, r.semantic, r.planning, r.review, r.committed, r.parity].map(show)].join(
          ' | ',
        ) +
        ' |',
    ),
    '',
    ...report.rows.map(
      (r) =>
        '- ' +
        r.type +
        ' · ' +
        r.fields.join(', ') +
        ' · excludes ' +
        r.exclusions.join(', ') +
        ' · contract `' +
        r.revision +
        '` · adapter `' +
        r.adapter +
        '`',
    ),
    '',
    report.counts
      ? 'Disposable scenarios · ' +
        Object.entries(report.counts)
          .map(([k, v]) => k + ' ' + v)
          .join(' · ')
      : 'No acceptance measurements. Use --disposable for synthetic review and commit checks.',
    report.intake
      ? 'Fixture proposals verified for registration, witnessed receipt and location. No intake or batch writes.'
      : '',
    ...report.failures.map((f) => '- Failed ' + f),
    '',
  ];
}
