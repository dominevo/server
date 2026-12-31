/**
 * Tree-shakable for the bundles that inline this package (D15, D1074):
 *
 *  - `dist/esm/` keeps one ESM file per source module (`preserveModules`) and the `module`
 *    export condition points there, so a consumer BUNDLER (the addon builds, the phone app
 *    plugins, vite) can drop every module and every initializer it does not reach
 *    (`"sideEffects": false` in package.json, `/* @__PURE__ *\/` on initializer calls);
 *  - the flat files of `vite.config.ts` are NOT replaced by these: vitest crawls a package's
 *    ESM module graph and ran out of memory on ~700 small files (`vitest related`).
 *
 * A build of its own, so that `client` can be one of its entries: the client entry's per-file
 * build sits beside the barrel's and a bundle that imports both has one copy of each module.
 * In the flat build it would share code with `index` and add names to its exports.
 *
 * `emptyOutDir: false` — `vite.config.ts` already wrote `dist/`.
 */
import { fileURLToPath } from 'node:url'
import { pureInitializers } from '../../tools/build/pure-initializers.ts'
import { buildLibPreset } from '../../tools/build/vite-lib.preset.ts'
import { esmEntries } from './build-entries.ts'

const preset = buildLibPreset({ entries: esmEntries, externals: 'framework' })

export default {
  ...preset,
  plugins: [
    ...(preset.plugins ?? []),
    pureInitializers(fileURLToPath(new URL('./src/', import.meta.url))),
  ],
  build: {
    ...preset.build,
    emptyOutDir: false,
    rollupOptions: {
      ...preset.build?.rollupOptions,
      output: [
        {
          format: 'es',
          entryFileNames: 'esm/[name].mjs',
          preserveModules: true,
          preserveModulesRoot: 'src',
        },
      ],
    },
  },
}
