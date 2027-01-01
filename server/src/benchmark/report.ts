import type { Row } from './contract.js';

export interface Batch {
  rows: Row[];
  coverage?: { path: string; state: string; diagnostic?: string | undefined }[];
  setupMs?: number;
  elapsedMs?: number;
  failure?: string;
}
export interface Report {
  version: 1;
  started: string;
  split: string;
  fingerprint: string;
  environment: Record<string, unknown>;
  batches: Record<string, Batch>;
}
const pct = (rows: Row[], key: string) => {
  const values = rows.filter((r) => typeof r[key] === 'boolean');
  return values.length ? values.filter((r) => r[key]).length + '/' + values.length : undefined;
};
export function summary(b: Batch) {
  const sorted = b.rows.map((r) => r.ms).sort((a, b) => a - b);
  const q = (p: number) => sorted[Math.ceil(sorted.length * p) - 1];
  const unindexed = b.coverage?.filter((s) => s.state !== 'ready').length ?? 0;
  const passed = b.rows.filter((r) => r.pass).length;
  return {
    ok:
      !!b.rows.length &&
      !b.failure &&
      passed === b.rows.length &&
      !unindexed &&
      !b.rows.some((r) => r.completeness === 'partial'),
    passed,
    total: b.rows.length,
    inputTokens: b.rows.reduce((sum, r) => sum + Number(r.inputTokens ?? 0), 0),
    outputTokens: b.rows.reduce((sum, r) => sum + Number(r.outputTokens ?? 0), 0),
    p50ms: q(0.5),
    p95ms: q(0.95),
    unindexed,
    errors: b.rows.filter((r) => r.error).length,
    partial: b.rows.filter((r) => r.completeness === 'partial').length,
    ...Object.fromEntries(
      ['top1', 'top3', 'pageHit', 'correct', 'cited', 'unsupported'].map((k) => [k, pct(b.rows, k)]),
    ),
  };
}
export function render(report: Report) {
  const lines = [
    '# Document benchmark',
    '',
    report.started + ' · ' + report.split,
    '',
    '| Suite | Passed | Median ms | P95 ms | Errors | Partial | Unindexed |',
    '|---|---:|---:|---:|---:|---:|---:|',
  ];
  for (const [name, b] of Object.entries(report.batches)) {
    const s = summary(b);
    lines.push(
      '| ' +
        [name, s.passed + '/' + s.total, s.p50ms, s.p95ms, s.errors, s.partial, s.unindexed].join(' | ') +
        ' |',
    );
  }
  for (const [name, b] of Object.entries(report.batches)) {
    lines.push('', '## ' + name, '');
    lines.push(
      'Elapsed ' +
        b.elapsedMs +
        ' ms' +
        (b.setupMs !== undefined ? ' including ' + b.setupMs + ' ms of preparation.' : '.'),
      '',
    );
    if (name === 'comprehension') {
      const s = summary(b);
      lines.push(
        'Token usage reported by the model · ' + s.inputTokens + ' in · ' + s.outputTokens + ' out',
        '',
      );
    }
    if (name === 'discovery')
      lines.push(
        'Document ranks count distinct sources. Page matches use the first three passages. A partial search cannot establish absence.',
        '',
      );
    if (b.failure) lines.push('**' + b.failure + '**');
    for (const key of ['top1', 'top3', 'pageHit', 'correct', 'cited', 'unsupported']) {
      const ratio = pct(b.rows, key);
      if (ratio) lines.push('- ' + key + ' ' + ratio);
    }
    for (const item of b.coverage ?? [])
      if (item.state !== 'ready') lines.push('- ' + item.path + ' · ' + (item.diagnostic ?? item.state));
    lines.push('', '| Case | Result | ms | Observations |', '|---|---|---:|---|');
    for (const row of b.rows) {
      const details = [
        'error',
        'rank',
        'pageHit',
        'completeness',
        'correct',
        'cited',
        'unsupported',
        'referencePresent',
      ]
        .filter((k) => row[k] !== undefined)
        .map((k) => k + '=' + String(row[k]))
        .join(', ');
      lines.push('| ' + [row.id, row.pass ? 'pass' : 'review', row.ms, details].join(' | ') + ' |');
    }
  }
  return lines.join('\n') + '\n';
}
export function compare(a: Report, b: Report) {
  if (
    a.version !== 1 ||
    b.version !== 1 ||
    a.fingerprint !== b.fingerprint ||
    a.split !== b.split ||
    Object.keys(a.batches).sort().join() !== Object.keys(b.batches).sort().join()
  )
    throw Error('Use matching suites, split and frozen reference set');
  return Object.entries(a.batches).map(([name, old]) => {
    const current = b.batches[name]!;
    if (old.failure || current.failure || !old.rows.length || old.rows.length !== current.rows.length)
      throw Error('Cannot compare incomplete runs');
    const changes = old.rows.map((row) => {
      const next = current.rows.find((r) => r.id === row.id);
      if (!next) throw Error('Case mismatch');
      return { id: row.id, was: row.pass, now: next.pass };
    });
    return {
      name,
      before: summary(old),
      after: summary(current),
      regressions: changes.filter((r) => r.was && !r.now).map((r) => r.id),
      improvements: changes.filter((r) => !r.was && r.now).map((r) => r.id),
    };
  });
}
