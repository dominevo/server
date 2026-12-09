import { fileURLToPath } from 'node:url'
import { defineConfig } from 'vitest/config'
import react from '@vitejs/plugin-react'
import { vitestWorkers } from '../../vitest.workers'

const catalogue = fileURLToPath(
  new URL('../types/src/device-template-catalogue.ts', import.meta.url),
)

/**
 * Package runs do not load the root config, whose alias sends `@dominevo/types` at
 * this checkout's dist; without it a worktree loads the main checkout's types.
 */
const typesEntry = fileURLToPath(new URL('../types/dist/index.mjs', import.meta.url))

/**
 * Vitest config for `@dominevo/addon-osd-manager`.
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
      { find: /^@dominevo\/types\/device-template-catalogue$/, replacement: catalogue },
      { find: /^@dominevo\/types$/, replacement: typesEntry },
    ],
  },
  test: {
    ...vitestWorkers(),
    globals: true,
    environment: 'node',
    setupFiles: ['./src/__tests__/setup.ts'],
  },
})
