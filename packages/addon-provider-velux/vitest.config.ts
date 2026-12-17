import { defineConfig } from 'vitest/config'
import { vitestWorkers } from '../../vitest.workers'

export default defineConfig({
  test: {
    ...vitestWorkers(),
    globals: true,
    testTimeout: 15_000,
    // The scripted gateway listens on the KLF-200's fixed port (51200), so specs
    // that start one cannot run in parallel workers.
    fileParallelism: false,
    // The teardown spec waits real time on the scripted gateway (~22 s): heavy,
    // nightly and on demand only (docs/architecture/testing.md).
    exclude: [
      ...(process.env.DOMINEVO_HEAVY_SPECS === '1' ? [] : ['**/*.heavy.spec.*']),
      '**/node_modules/**',
      '**/dist/**',
    ],
  },
})
