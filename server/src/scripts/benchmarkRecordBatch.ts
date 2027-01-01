import { writeFile } from 'node:fs/promises';
import { benchmarkRecordBatch } from '../transactions/recordBatchBenchmark.js';
const args = process.argv.slice(2);
if (args.length !== 2 || args[0] !== '--output' || !args[1])
    throw new Error('Usage: benchmarkRecordBatch.ts --output /path/to/new-report.json');
const report = await benchmarkRecordBatch();
await writeFile(args[1], JSON.stringify(report, null, 2) + '\n', { flag: 'wx' });
console.log(JSON.stringify({ output: args[1], cases: report.cases.map(entry => ({ mode: entry.mode, records: entry.projectedRecords, commits: entry.commits, pushes: entry.pushes, saveMs: entry.metrics.save?.['end-to-end']?.totalMs })) }));
