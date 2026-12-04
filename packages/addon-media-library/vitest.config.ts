import { fileURLToPath } from 'node:url'
import { defineConfig } from 'vitest/config'
import { vitestWorkers } from '../../vitest.workers'

/** The host's modules do not exist here: the plugin's specs resolve them to small stand-ins. */
const stub = (name: string): string =>
  fileURLToPath(new URL(`./src/rn-app/__tests__/host-stubs/${name}.ts`, import.meta.url))

export default defineConfig({
  resolve: {
    alias: {
      '@react-native-async-storage/async-storage': stub('async-storage'),
      'react-native-video': stub('react-native-video'),
      'react-native-volume-manager': stub('react-native-volume-manager'),
      'react-native': stub('react-native'),
      '@dominevo/viewer-kit': stub('viewer-kit'),
    },
  },
  test: {
    ...vitestWorkers(),
    environment: 'node',
    include: ['src/**/*.spec.ts'],
  },
})
