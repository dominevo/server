import { fileURLToPath } from 'node:url'
import { pureInitializers } from '../../tools/build/pure-initializers.ts'
import { buildLibPreset } from '../../tools/build/vite-lib.preset.ts'
import { entries } from './build-entries.ts'

/**
 * Framework package — types. DTS still emitted by tsc separately
 * (build script chains `vite build && tsc -p tsconfig.json
 * --emitDeclarationOnly`) because tsup historically truncated the
 * massive AppRouter type. Same workaround applies under Vite —
 * vite-plugin-dts has the same TS compiler limits as tsup's DTS.
 */
const preset = buildLibPreset({ entries, externals: 'framework' })

/**
 * The flat build: `dist/*.mjs` and `dist/*.js`, one bundled file per entry. Node (`import`,
 * `require`) and vitest load those. The per-file build bundlers take is `vite.esm.config.ts`.
 */
export default {
  ...preset,
  plugins: [
    ...(preset.plugins ?? []),
    pureInitializers(fileURLToPath(new URL('./src/', import.meta.url))),
  ],
  build: {
    ...preset.build,
    rollupOptions: {
      ...preset.build?.rollupOptions,
      output: [
        {
          format: 'cjs',
          entryFileNames: '[name].js',
          preserveModules: false,
          manualChunks: () => null,
        },
        {
          format: 'es',
          entryFileNames: '[name].mjs',
          preserveModules: false,
          manualChunks: () => null,
        },
      ],
    },
  },
}
