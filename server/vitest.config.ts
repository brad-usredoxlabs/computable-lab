import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    globals: true,
    environment: 'node',
    // Explicit file parallelism: the GC contract suites are subprocess-heavy
    // (git transactions, flock holders, python engine runs) and use only
    // mkdtemp roots + app.inject (no shared ports/fixtures), so files are safe
    // to overlap. Forks give each file its own process, isolating module-level
    // spies (e.g. AnalysisRunner.prototype.executeRun) from cross-file
    // contamination.
    fileParallelism: true,
    pool: 'forks',
    poolOptions: { forks: { minForks: 1, maxForks: 3 } },
    // The GC contract suites mutate shared per-file fixtures (policy bundles,
    // store.create mocks, source bytes) and rely on declaration order; make the
    // already-observed within-file ordering explicit so no future default can
    // interleave stateful tests.
    sequence: { sequential: true },
    include: ['src/**/*.test.ts', 'test/**/*.test.ts'],
    testTimeout: 10000,
    coverage: {
      provider: 'v8',
      reporter: ['text', 'json', 'html'],
    },
    // Enable node:test format
    deps: {
      interopDefault: true,
    },
  },
});
