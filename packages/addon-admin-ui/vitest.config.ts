import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { defineConfig } from 'vitest/config'
import react from '@vitejs/plugin-react'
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
      {
        find: /^react-native$/,
        replacement: path.join(
          repoRoot,
          'packages/addon-admin-ui/src/rn-app/__tests__/host-stubs/react-native.ts',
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
        // The entry the native Admin app imports: no React-web, no DOM.
        find: /^@dominevo\/ui-library\/headless$/,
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
