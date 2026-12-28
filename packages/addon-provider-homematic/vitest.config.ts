import { defineConfig } from 'vitest/config'
import react from '@vitejs/plugin-react'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { vitestWorkers } from '../../vitest.workers'

/** The headless table entry, from this checkout's source: a build of ui-library is not needed to run a spec. */
const headlessEntry = path.join(
  path.dirname(fileURLToPath(import.meta.url)),
  '../ui-library/src/headless/index.ts',
)

/**
 * Vitest config for `@dominevo/addon-provider-homematic`.
 *
 * The package's `vite.config.ts` is the shared Node-side lib preset
 * (`buildLibPreset`) with no `test` block, so a plain `vitest run` would
 * default to the Node environment for every spec — fine for the manager /
 * gate / format specs, wrong for the page's React component specs, which
 * need a DOM. Vitest 4 no longer honours environmentMatchGlobs; each
 * `.spec.tsx` file declares the jsdom environment via a vitest pragma.
 */
export default defineConfig({
  plugins: [react()],
  resolve: {
    alias: [
      {
        find: /^@dominevo\/viewer-kit$/,
        replacement: path.join(
          path.dirname(fileURLToPath(import.meta.url)),
          'src/rn-app/__tests__/host-stubs/viewer-kit.ts',
        ),
      },
      {
        find: /^react-native$/,
        replacement: path.join(
          path.dirname(fileURLToPath(import.meta.url)),
          'src/rn-app/__tests__/host-stubs/react-native.ts',
        ),
      },
      { find: /^@dominevo\/ui-library\/headless$/, replacement: headlessEntry },
    ],
  },
  test: {
    ...vitestWorkers(),
    globals: true,
    testTimeout: 10_000,
    exclude: ['**/node_modules/**', '**/dist/**'],
    environment: 'node',
    setupFiles: ['./src/__tests__/setup.ts'],
  },
})
