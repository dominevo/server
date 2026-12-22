import { defineConfig } from 'vitest/config'
import { vitestWorkers } from '../../vitest.workers'

/** Vitest config for `@dominevo/addon-core-apps`: its own config, not the library BUILD preset. */
export default defineConfig({
  test: {
    ...vitestWorkers(),
    include: ['src/**/*.{spec,test}.ts'],
  },
})
