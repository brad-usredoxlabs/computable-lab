/** Invoked in a separate Vitest process by the crash/concurrency qualification. */
import { it } from 'vitest';
import { readFile, writeFile } from 'node:fs/promises';
import { GitObjectRepository } from './GitObjectRepository.js';
const scenario = process.env.CL_TRANSACTION_PROCESS;
it.skipIf(!scenario)('runs the isolated publication worker', async () => {
    const config = JSON.parse(scenario!);
    const plan = JSON.parse(await readFile(config.plan, 'utf8'));
    const repo = new GitObjectRepository({ repositoryId: 'lab', gitDirectory: config.directory, branch: 'main', backend: 'embedded-git', authorName: 'Worker', authorEmail: 'worker@example.test', onPhase: async (phase) => { if (phase === config.stop) {
            process.stdout.write('TRANSACTION_STOP_POINT\n');
            await new Promise(() => { });
        } } });
    const result = await repo.publish(plan);
    await writeFile(config.result, JSON.stringify(result));
}, 60000);
