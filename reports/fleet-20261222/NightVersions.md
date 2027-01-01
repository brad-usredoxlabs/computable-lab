# Historical citation recovery

Run from server with `node node_modules/vitest/vitest.mjs run --minWorkers=1 --maxWorkers=2 src/retrieval/NightVersions.test.ts`.

Three parent scenarios passed. The worker entry runs inside child processes only and is skipped in the parent. Each phase used a distinct process against the same temporary repository.

1. Seed a printer and a camera manual, save citations and pin the original printer revision.
2. Replace the printer manual, verify that a dependent record prevents deletion, and delete the camera manual.
3. Reopen and rebuild twice. Search finds only the replacement printer text. The historical citation and pin retain the original excerpt, revision and hashes. The deleted camera is unavailable. Rebuild counts are stable with no orphan FTS rows or pending jobs.

The test uses synthetic manuals and local storage. It does not cover remote synchronization.
