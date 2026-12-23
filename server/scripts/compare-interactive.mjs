// Run with tsx in the candidate server directory. Read only the summary records.
import { readFileSync } from 'node:fs';
import assert from 'node:assert/strict';
import { promptDigest } from '../src/ai/universalPrompt.ts';

function load(path) {
  const lines = readFileSync(path, 'utf8')
    .split('\n')
    .filter((line) => line.startsWith('QUALIFICATION '));
  assert.equal(lines.length, 1, 'Expected one qualification summary per file');
  const {
    evidence: { commit, dirty, ...environment },
    rows,
  } = JSON.parse(lines[0].slice('QUALIFICATION '.length));
  assert.equal(dirty, false, 'Measure clean checkouts');
  assert.ok(rows.length);
  return { environment, commit, rows };
}
const [base, current] = process.argv.slice(2).map(load);
assert.deepEqual(base.environment, current.environment);
const cases = (run) => run.rows.map((r) => [r.surface, r.phase]);
assert.deepEqual(cases(current), cases(base));
for (const row of current.rows) {
  for (const request of row.requests) {
    assert.equal(request.systems, 1);
    assert.equal(request.system, promptDigest);
  }
}
function summary(rows) {
  function stats(key) {
    const values = rows
      .map((row) => row[key])
      .filter(Number.isFinite)
      .sort((a, b) => a - b);
    const percentile = (p) => values[Math.ceil(values.length * p) - 1] ?? null;
    return { n: values.length, p50: percentile(0.5), p95: percentile(0.95) };
  }
  return {
    n: rows.length,
    failed: rows.filter((r) => !r.objectives).length,
    input: stats('tokens'),
    useful: stats('firstUsefulMs'),
    end: stats('ms'),
  };
}
for (const { commit, rows } of [base, current]) {
  console.log(commit);
  console.table(rows.map(({ requests, ...metrics }) => ({ ...metrics, cached: requests[0]?.cached })));
  for (const phase of ['first', 'repeat']) {
    const subset = rows.filter((r) => r.phase === phase);
    assert.ok(subset.length);
    console.log(phase, JSON.stringify(summary(subset)));
  }
  for (const [label, predicate] of [
    ['cold', (n) => n === 0],
    ['warm', (n) => n > 0],
  ]) {
    console.log(label, JSON.stringify(summary(rows.filter((r) => predicate(r.requests[0]?.cached)))));
  }
}
if (current.rows.some((row) => !row.tokens || !row.objectives)) process.exitCode = 1;
