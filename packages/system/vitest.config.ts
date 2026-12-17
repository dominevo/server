import { fileURLToPath } from 'node:url'
import { configDefaults, defineConfig, mergeConfig } from 'vitest/config'
import viteConfig from './vite.config.js'
import { vitestWorkers } from '../../vitest.workers'

const catalogue = fileURLToPath(
  new URL('../types/src/device-template-catalogue.ts', import.meta.url),
)

/**
 * Per-push unit lane. Specs that boot a REAL multi-broker cluster (several
 * Moleculer brokers over real TCP/TLS) are named `*.cluster.spec.ts` and run
 * only through `vitest.cluster.config.ts` (`npm run test:cluster`, the Checks
 * `e2e` job): they need an idle machine and time out under load.
 */
export default mergeConfig(
  viteConfig,
  defineConfig({
    resolve: {
      alias: [{ find: /^@dominevo\/types\/device-template-catalogue$/, replacement: catalogue }],
    },
    test: {
      ...vitestWorkers(),
      // Forks, not threads: the fast set (the 45 specs over ~2 s of their own run now live
      // in `*.heavy.spec.ts`, `npm run test:heavy`) still segfaults the process under
      // threads (exit 139, planning#1327), so the worker must be a separate process.
      // `isolate: false` runs the suite in ~88 s instead of ~257 s but leaks process-wide
      // singletons between files (a different 3-6 files fail each run: mesh identity, hwaccel
      // cache, child-process registries) — it needs those specs cleaned first.
      pool: 'forks',
      exclude: [
        ...configDefaults.exclude,
        '**/*.cluster.spec.ts',
        ...(process.env.DOMINEVO_HEAVY_SPECS === '1' ? [] : ['**/*.heavy.spec.*']),
      ],
    },
  }),
)
