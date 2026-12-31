import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import react from '@vitejs/plugin-react'
import { configDefaults, defineConfig } from 'vitest/config'
import { vitestWorkers } from '../../vitest.workers'

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..')

const uiLibraryVersion: string = JSON.parse(
  fs.readFileSync(path.join(repoRoot, 'packages/ui-library/package.json'), 'utf-8'),
).version

export default defineConfig({
  define: { __UI_LIBRARY_VERSION__: JSON.stringify(uiLibraryVersion) },
  plugins: [react()],
  resolve: {
    alias: [
      // The modules the viewer provides to the app in `src/rn-app`: stand-ins for its specs.
      {
        find: /^react-native$/,
        replacement: path.join(
          repoRoot,
          'packages/addon-admin-ui/src/rn-app/__tests__/host-stubs/react-native.ts',
        ),
      },
      {
        find: /^react-native-svg$/,
        replacement: path.join(
          repoRoot,
          'packages/addon-admin-ui/src/rn-app/__tests__/host-stubs/react-native-svg.ts',
        ),
      },
      {
        find: /^expo-linear-gradient$/,
        replacement: path.join(
          repoRoot,
          'packages/addon-admin-ui/src/rn-app/__tests__/host-stubs/expo-linear-gradient.ts',
        ),
      },
      {
        find: /^@dominevo\/viewer-kit$/,
        replacement: path.join(
          repoRoot,
          'packages/addon-admin-ui/src/rn-app/__tests__/host-stubs/viewer-kit.ts',
        ),
      },
      {
        find: /^@dominevo\/types\/device-template-catalogue$/,
        replacement: path.join(repoRoot, 'packages/types/src/device-template-catalogue.ts'),
      },
      {
        find: /^@dominevo\/types\/i18n\//,
        replacement: path.join(repoRoot, 'packages/types/i18n/'),
      },
      {
        find: '@dominevo/types/client',
        replacement: path.join(repoRoot, 'packages/types/dist/client.mjs'),
      },
      {
        find: '@dominevo/types/node-color',
        replacement: path.join(repoRoot, 'packages/types/dist/node-color.mjs'),
      },
      {
        find: '@dominevo/types/enums',
        replacement: path.join(repoRoot, 'packages/types/dist/enums.mjs'),
      },
      {
        find: '@dominevo/types/node',
        replacement: path.join(repoRoot, 'packages/types/dist/node.mjs'),
      },
      {
        find: '@dominevo/types/addon',
        replacement: path.join(repoRoot, 'packages/types/dist/addon.mjs'),
      },
      {
        find: '@dominevo/types',
        replacement: path.join(repoRoot, 'packages/types/dist/index.mjs'),
      },
      {
        find: /^@dominevo\/ui-library\/tailwind\//,
        replacement: path.join(repoRoot, 'packages/ui-library/src/tailwind/'),
      },
      {
        find: '@dominevo/ui-library/headless/testing',
        replacement: path.join(repoRoot, 'packages/ui-library/src/headless/testing.ts'),
      },
      {
        find: '@dominevo/ui-library/headless',
        replacement: path.join(repoRoot, 'packages/ui-library/src/headless/index.ts'),
      },
      {
        find: '@dominevo/ui-library/testing',
        replacement: path.join(repoRoot, 'packages/ui-library/src/testing/select-option.ts'),
      },
      {
        find: '@dominevo/ui-library',
        replacement: path.join(repoRoot, 'packages/ui-library/src/index.ts'),
      },
    ],
  },
  test: {
    ...vitestWorkers(),
    // Threads, not forks: same suite green, 607 s -> 404 s at 3 workers
    // (planning#1327, 2026-12-17) — a thread starts without a process spawn. Not
    // `isolate: false`: jsdom specs leak document/module state across files (453 of
    // 833 files fail).
    pool: 'threads',
    exclude: [
      ...configDefaults.exclude,
      // Specs over ~2 s of their own run: the heavy lane (`npm run test:heavy`, nightly).
      ...(process.env.DOMINEVO_HEAVY_SPECS === '1' ? [] : ['**/*.heavy.spec.*']),
    ],
    environment: 'jsdom',
    globals: true,
    setupFiles: [
      './src/test-setup/i18n.ts',
      './src/test-setup/tag-registry.ts',
      './src/test-setup/device-hardware.ts',
      './src/components/cluster/__tests__/setup.ts',
      './src/components/addons/__tests__/setup.ts',
      './src/components/brokers/__tests__/setup.ts',
      './src/components/pipeline/cameras/__tests__/setup.ts',
    ],
  },
})
