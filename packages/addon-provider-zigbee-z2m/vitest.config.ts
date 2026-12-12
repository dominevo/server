import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { defineConfig } from 'vitest/config'
import { vitestWorkers } from '../../vitest.workers'

/**
 * Package runs (`test:related`) do not load the root vitest config, whose
 * alias sends `@dominevo/types` at this checkout's dist. Without it a worktree
 * loads the main checkout's types through the shared `node_modules` link.
 */
const typesEntry = path.join(
  path.dirname(fileURLToPath(import.meta.url)),
  '../types/dist/index.mjs',
)

const headlessEntry = path.join(
  path.dirname(fileURLToPath(import.meta.url)),
  '../ui-library/src/headless/index.ts',
)

/** The host's modules do not exist here: a spec that renders the app mocks them over these stand-ins. */
const hostStub = (name: string): string =>
  path.join(
    path.dirname(fileURLToPath(import.meta.url)),
    `src/rn-app/__tests__/host-stubs/${name}.ts`,
  )

export default defineConfig({
  resolve: {
    alias: [
      { find: /^@dominevo\/viewer-kit$/, replacement: hostStub('viewer-kit') },
      { find: /^react-native$/, replacement: hostStub('react-native') },
      { find: /^@dominevo\/types$/, replacement: typesEntry },
      { find: /^@dominevo\/ui-library\/headless$/, replacement: headlessEntry },
    ],
  },
  test: {
    ...vitestWorkers(),
    globals: true,
    testTimeout: 10_000,
    exclude: ['**/node_modules/**', '**/dist/**'],
  },
})
