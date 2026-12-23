import { fileURLToPath } from 'node:url'
import { defineConfig } from 'vitest/config'
import { vitestWorkers } from '../../vitest.workers'

/** The host's modules do not exist here: the app's specs resolve them to small stand-ins. */
const stub = (name: string): string =>
  fileURLToPath(new URL(`./src/apps/calendar/__tests__/host-stubs/${name}.ts`, import.meta.url))

/** Vitest config for `@dominevo/addon-core-apps`: its own config, not the library BUILD preset. */
export default defineConfig({
  resolve: {
    alias: {
      'react-native': stub('react-native'),
      '@dominevo/viewer-kit': stub('viewer-kit'),
      '@react-navigation/native': stub('react-navigation'),
      'react-native-safe-area-context': stub('safe-area-context'),
    },
  },
  test: {
    ...vitestWorkers(),
    include: ['src/**/*.{spec,test}.ts'],
  },
})
