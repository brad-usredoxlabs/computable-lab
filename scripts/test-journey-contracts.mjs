import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { resolve } from 'node:path';

const root = fileURLToPath(new URL('../', import.meta.url));
const suites = [
  ['server', [
    'src/contracts/FieldContract.test.ts',
    'src/contracts/EventFieldContract.test.ts',
    'src/contracts/JourneyLifecycle.test.ts',
    'src/compiler/biology/mediaChangeJourney.test.ts',
  ]],
  ['app', ['src/contracts/FieldProjection.test.tsx', 'src/graph/lib/eventGraph.mediaRemoval.test.tsx', 'src/shared/hooks/useAiChat.answerScope.test.tsx']],
];

// Run in each workspace so its existing Vitest config and environment apply.
// These suites create temporary repositories; they never use the live corpus.
for (const [workspace, files] of suites) {
  const result = spawnSync(process.execPath, [
    resolve(root, workspace, 'node_modules/vitest/vitest.mjs'), 'run', ...files,
  ], { cwd: resolve(root, workspace), stdio: 'inherit' });
  if (result.error) throw result.error;
  if (result.status !== 0) process.exit(result.status ?? 1);
}
