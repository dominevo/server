import { fileURLToPath } from 'node:url'
import { defineConfig } from 'vitest/config'
import { vitestWorkers } from '../../vitest.workers'

/** The host's modules do not exist here: the Chat app's specs resolve them to small stand-ins. */
const stub = (name: string): string =>
  fileURLToPath(new URL(`./src/rn-app/__tests__/host-stubs/${name}.ts`, import.meta.url))

/** Vitest config for `@dominevo/addon-ai`: its own config, not the library BUILD preset. */
export default defineConfig({
  resolve: {
    alias: {
      'react-native': stub('react-native'),
      '@dominevo/viewer-kit': stub('viewer-kit'),
      'react-native-safe-area-context': stub('safe-area-context'),
      'expo-image': stub('expo-image'),
      'expo-linear-gradient': stub('expo-linear-gradient'),
    },
  },
  test: {
    ...vitestWorkers(),
    include: ['src/**/*.{spec,test}.ts'],
  },
})
