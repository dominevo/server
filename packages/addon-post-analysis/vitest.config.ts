import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { defineConfig } from 'vitest/config'
import { isolationFor } from '../../vitest.isolation'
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
/** The Notifications rn-plugin imports the slim `/client` entry (the bare one is not tree-shaken). */
const typesClientEntry = path.join(
  path.dirname(fileURLToPath(import.meta.url)),
  '../types/dist/client.mjs',
)
/** The Node-only entry (catalog lookups) must come from the same build as the bare one. */
const typesNodeEntry = path.join(
  path.dirname(fileURLToPath(import.meta.url)),
  '../types/dist/node.mjs',
)

const isolation = isolationFor(path.dirname(fileURLToPath(import.meta.url)))

/**
 * Vitest config for `@dominevo/addon-post-analysis`.
 *
 * Until 2026-09-29 this package had NO `test` target, so `nx run-many -t test`
 * (CI's `npm run test`) and `nx affected -t test` never collected its ~680
 * spec files — including the retention floor's deletion-safety specs (D674).
 * A test nobody runs is not a guard. This config + the `test` script put the
 * package on the standard flow.
 *
 * Its own config, not `vite.config.ts`: that one is the library BUILD preset,
 * and vitest would otherwise inherit its externals and entries.
 *
 * `vitest` is the package's own `^3.2.4` (see addon-pipeline's config for why
 * the root-hoisted 4.x is avoided).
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
      {
        // The viewer host provides it at run time; a jsdom spec needs a file to resolve.
        find: /^react-native$/,
        replacement: path.join(
          path.dirname(fileURLToPath(import.meta.url)),
          'src/rn-app/__tests__/host-stubs/react-native.ts',
        ),
      },
      ...['expo-image', 'react-native-video'].map((name) => ({
        find: new RegExp(`^${name}$`),
        replacement: path.join(
          path.dirname(fileURLToPath(import.meta.url)),
          `src/rn-app/__tests__/host-stubs/${name}.ts`,
        ),
      })),
      { find: /^@dominevo\/types$/, replacement: typesEntry },
      { find: /^@dominevo\/types\/client$/, replacement: typesClientEntry },
      { find: /^@dominevo\/types\/node$/, replacement: typesNodeEntry },
    ],
  },
  test: {
    ...vitestWorkers(),
    globals: true,
    environment: 'node',
    testTimeout: 20_000,
    // `npm test` runs the `shared` part (no per-file module isolation) then the
    // `mocking` part (isolated): measured 308 s -> ~62 s for the suite. Not
    // `threads`: it segfaults on this package's native modules. See vitest.isolation.ts.
    pool: 'forks',
    poolOptions: { forks: { isolate: isolation.isolate } },
    include: isolation.include.length > 0 ? [...isolation.include] : ['src/**/*.{spec,test}.ts'],
    exclude: [
      ...isolation.exclude,
      '**/node_modules/**',
      '**/dist/**',
      ...(process.env.DOMINEVO_HEAVY_SPECS === '1' ? [] : ['**/*.heavy.spec.*']),
    ],
  },
})
