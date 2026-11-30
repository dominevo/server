import { resolve } from 'node:path'
import { defineConfig } from 'vitest/config'
import { vitestWorkers } from '../../vitest.workers'

/**
 * `@dominevo/owner-only-file` is the shell's alias for ONE source file of
 * `@dominevo/types` (see tsup.config.ts) — it is not a package, so tests need
 * the same mapping the bundle gets.
 */
export default defineConfig({
  test: {
    ...vitestWorkers(),
  },
  resolve: {
    alias: {
      '@dominevo/hub-discovery': resolve(__dirname, '../develop/src/hub-discovery/mdns-browse.ts'),
      '@dominevo/owner-only-file': resolve(__dirname, '../types/src/util/owner-only-file.ts'),
      '@dominevo/app-auth-callback': resolve(__dirname, '../types/src/auth/app-callback.ts'),
      '@dominevo/viewer-bridge': resolve(__dirname, '../types/src/desktop/viewer-bridge.ts'),
    },
  },
})
