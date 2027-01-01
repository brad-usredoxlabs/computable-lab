import { lstat, writeFile } from 'node:fs/promises';
import { benchmarkGcAcceptance } from '../transactions/gcBenchmark.js';
const args = process.argv.slice(2);
if (args.length !== 2 || args[0] !== '--output' || !args[1])
    throw new Error('Usage: benchmarkTransactions.ts --output /path/to/new-report.json');
try {
    await lstat(args[1]);
    throw new Error('Refusing to overwrite existing benchmark output: ' + args[1]);
}
catch (error) {
    if ((error as NodeJS.ErrnoException).code !== 'ENOENT')
        throw error;
}
const report = await benchmarkGcAcceptance(phase => process.stdout.write(JSON.stringify({ phase }) + '\n'));
await writeFile(args[1], JSON.stringify(report, null, 2) + '\n', { flag: 'wx' });
console.log(JSON.stringify({ output: args[1], records: report.plannedRecords, commits: report.acceptCommits, pushes: report.pushes, acceptMs: report.metrics.accept?.['end-to-end']?.totalMs }));
