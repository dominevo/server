import { defineConfig } from 'vitest/config'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { vitestWorkers } from '../../vitest.workers'

/**
 * Vitest config for `@dominevo/addon-net-tools`: its own config, not `vite.config.ts` (the library
 * BUILD preset). The host's kit does not exist here: a spec that renders the app mocks it over a stand-in.
 */
export default defineConfig({
  resolve: {
    alias: [
      {
        find: /^@dominevo\/viewer-kit$/,
        replacement: path.join(
          path.dirname(fileURLToPath(import.meta.url)),
          'src/rn-app/__tests__/host-stubs/viewer-kit.ts',
        ),
      },
    ],
  },
  test: {
    ...vitestWorkers(),
    include: ['src/**/*.{spec,test}.ts'],
  },
})
