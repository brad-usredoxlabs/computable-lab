import { execFileSync } from 'node:child_process';
import {
  existsSync,
  lstatSync,
  mkdirSync,
  readFileSync,
  readdirSync,
  realpathSync,
  writeFileSync,
} from 'node:fs';
import { arch, cpus, homedir, platform, totalmem } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { suite, hash, inventory, checkSplits, type Suite } from './contract.js';
import { compare, render, summary, type Report } from './report.js';

process.umask(0o077);
const repo = fileURLToPath(new URL('../../../', import.meta.url));
const git = (...args: string[]) =>
  execFileSync('git', args, { cwd: repo, encoding: 'utf8', maxBuffer: 8 * 1024 * 1024 });
function environment() {
  const roots = [
    'server/src/benchmark',
    'server/src/retrieval',
    'server/src/ingestion/pdf',
    'server/src/vendor-documents/pdfAcquisition.ts',
    'config/agent/provenance-retrieval.yaml',
  ];
  const files = git('ls-files', '-z', '--cached', '--others', '--exclude-standard', '--', ...roots)
    .split('\0')
    .filter(Boolean)
    .sort();
  const codes = files.map((file) => [
    file,
    existsSync(join(repo, file)) ? hash(readFileSync(join(repo, file))) : 'deleted',
  ]);
  return {
    commit: git('rev-parse', 'HEAD').trim(),
    dirty: Boolean(git('status', '--porcelain').trim()),
    sourceHash: hash(JSON.stringify(codes)),
    platform: platform(),
    arch: arch(),
    node: process.version,
    cpu: cpus()[0]?.model,
    ram: totalmem(),
  };
}
function safeFolder(path: string) {
  if (!existsSync(path)) mkdirSync(path, { mode: 0o700 });
  if (!lstatSync(path).isDirectory() || realpathSync(path) !== path)
    throw Error('Use an ordinary private directory');
}
function write(file: string, value: unknown) {
  writeFileSync(file, typeof value === 'string' ? value : JSON.stringify(value, null, 2) + '\n', {
    flag: 'wx',
    mode: 0o600,
  });
}
function read(file: string) {
  if (!lstatSync(file).isFile()) throw Error('Expected a regular benchmark file');
  return JSON.parse(readFileSync(file, 'utf8'));
}
async function main() {
  const [action, name, ...args] = process.argv.slice(2);
  if (!action || !['inventory', 'freeze', 'run', 'compare'].includes(action))
    throw Error(
      'Use inventory, freeze, run <all|discovery|comprehension|retention> [--held-out], or compare <first> <second>',
    );
  const root = realpathSync(process.env.CL_CORPUS ?? join(homedir(), 'Documents', 'computable-lab-corpus'));
  if (lstatSync(root).mode & 0o077) throw Error('The corpus root must be private (chmod 700)');
  for (let dir = root; ; dir = dirname(dir)) {
    if (existsSync(join(dir, '.git'))) throw Error('Keep benchmark inputs and results outside Git');
    if (dir === dirname(dir)) break;
  }
  const results = join(root, 'results'),
    bench = join(root, 'benchmark');
  safeFolder(results);
  safeFolder(bench);
  if (action === 'compare') {
    if (!name || args.length !== 1) throw Error('Expected two report directory names');
    const load = (id: string) => {
      if (!/^[a-zA-Z0-9_-]+$/.test(id)) throw Error('Invalid run name');
      const selected =
        id === 'latest'
          ? readdirSync(results)
              .filter((n) => n.endsWith('-development-all') && existsSync(join(results, n, 'report.json')))
              .sort()
              .at(-1)
          : id === 'baseline'
            ? String(read(join(bench, 'baseline.json')).run)
            : id;
      if (!selected || !/^[a-zA-Z0-9_-]+$/.test(selected)) throw Error('Unknown run');
      const dir = join(results, selected);
      if (!lstatSync(dir).isDirectory()) throw Error('Expected a report directory');
      return read(join(dir, 'report.json')) as Report;
    };
    const changes = compare(load(name), load(args[0]!));
    console.log(JSON.stringify(changes, null, 2));
    if (
      changes.some(
        (c) =>
          c.regressions.length ||
          c.after.unindexed > c.before.unindexed ||
          c.after.partial > c.before.partial ||
          c.after.errors > c.before.errors,
      )
    )
      process.exitCode = 1;
    return;
  }
  const started = new Date().toISOString();
  const stamp = started.replace(/[:.]/g, '-');
  const held = args.length === 1 && args[0] === '--held-out';
  const split = held ? 'held-out' : 'development';
  const lockPath = join(bench, 'frozen.json');
  const loadSuite = (split: string) => suite.parse(read(join(bench, split + '.json')));
  const files = action === 'inventory' ? inventory(root) : [];
  if (action === 'inventory') {
    const path = join(results, 'inventory-' + stamp + '.json');
    write(path, files);
    console.log(files.length, 'files', path);
    return;
  }
  const verify = (s: Suite) => {
    for (const doc of s.documents) {
      const file = join(root, doc.path);
      if (
        !doc.path.startsWith('protocols/') ||
        doc.path.split('/').includes('..') ||
        !doc.path.toLowerCase().endsWith('.pdf') ||
        realpathSync(file) !== file ||
        !lstatSync(file).isFile() ||
        hash(readFileSync(file)) !== doc.sha256
      )
        throw Error('Missing, changed or unsupported source in ' + s.split);
    }
  };
  if (action === 'freeze') {
    const dev = loadSuite('development'),
      test = loadSuite('held-out');
    checkSplits(dev, test);
    verify(dev);
    verify(test);
    write(lockPath, { development: hash(JSON.stringify(dev)), 'held-out': hash(JSON.stringify(test)) });
    console.log('Created reference lock', lockPath);
    return;
  }
  if (!name || !['discovery', 'comprehension', 'retention', 'all'].includes(name) || (args.length && !held))
    throw Error('Expected run <discovery|comprehension|retention|all> [--held-out]');
  let reference: Suite | undefined;
  let fingerprint = hash('synthetic-retention-v1');
  if (name !== 'retention') {
    reference = loadSuite(split);
    verify(reference);
    fingerprint = hash(JSON.stringify(reference));
    if (reference.split !== split || read(lockPath)[split] !== fingerprint)
      throw Error('Reference set changed since freeze');
  }
  const destination = join(results, stamp + '-' + split + '-' + name);
  mkdirSync(destination, { mode: 0o700 });
  const report: Report = { version: 1, started, split, fingerprint, environment: environment(), batches: {} };
  for (const category of name === 'all' ? ['discovery', 'comprehension', 'retention'] : [name]) {
    const start = performance.now();
    console.log('Starting', category);
    try {
      if (category === 'retention')
        report.batches[category] = await (await import('./retention.js')).retention();
      if (category === 'discovery')
        report.batches[category] = await (await import('./discovery.js')).discovery(root, reference!);
      if (category === 'comprehension') {
        const config = process.env.CL_BENCH_CONFIG;
        if (!config) throw Error('Set CL_BENCH_CONFIG to a local profile');
        report.batches[category] = await (
          await import('./comprehension.js')
        ).comprehension(root, reference!, config);
      }
    } catch (error) {
      const message = error instanceof Error ? error.message : 'Runner failure';
      report.batches[category] = { rows: [], failure: 'Suite failed to complete' };
      write(join(destination, category + '-error.txt'), message);
    }
    const batch = report.batches[category]!;
    batch.elapsedMs = Math.round(performance.now() - start);
    const metrics = summary(batch);
    console.log(category, JSON.stringify(metrics));
    if (!metrics.ok) process.exitCode = 1;
    write(join(destination, category + '.json'), batch);
  }
  write(join(destination, 'summary.md'), render(report));
  write(join(destination, 'report.json'), report);
  console.log('Results', destination);
}
main().catch((error) => {
  console.error(error instanceof Error ? error.message : 'Benchmark failed');
  process.exitCode = 2;
});
