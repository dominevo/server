import { defineConfig } from 'vitest/config'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { vitestWorkers } from '../../vitest.workers'

const STUBS = path.join(
  path.dirname(fileURLToPath(import.meta.url)),
  'src/rn-app/__tests__/host-stubs',
)

/**
 * Vitest config for `@dominevo/addon-net-tools`: its own config, not `vite.config.ts` (the library
 * BUILD preset). The host's kit and `react-native` do not exist here: a spec that renders the app mocks them over a stand-in.
 */
export default defineConfig({
  resolve: {
    alias: [
      { find: /^@dominevo\/viewer-kit$/, replacement: path.join(STUBS, 'viewer-kit.ts') },
      { find: /^react-native$/, replacement: path.join(STUBS, 'react-native.ts') },
    ],
  },
  test: {
    ...vitestWorkers(),
    include: ['src/**/*.{spec,test}.ts'],
  },
})
