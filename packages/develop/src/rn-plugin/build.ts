/**
 * build-rn-plugin — builds an addon's React Native plugin for the viewer shell.
 *
 * The viewer downloads the bundle and evaluates it as
 * `new Function('require', 'module', 'exports', source)`: the output is a CommonJS body with no
 * top-level `import`, and every module the host shares is `require('<id>')`, resolved from the
 * host's registry. Any other bare import is bundled. The bundle must set `module.exports.default`
 * (the root component) and `module.exports.hostApi`.
 *
 * Two files with the same source: `index.native.js` and `index.web.js`. `react-native` stays
 * external in both; the web host maps it to react-native-web. `build.json` beside them says what the
 * bundles ask of their host: `readAppEntry` of `@dominevo/types/node` puts it in the app's entry.
 *
 *   dominevo-develop build-rn-plugin <entry> <outDir> [--zod-english-only]
 */

import { mkdirSync, readFileSync, statSync, writeFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { transformSync } from '@babel/core'
import type { AppBuildManifest } from '@dominevo/types/node'
import { build, type Metafile, type Plugin, transformSync as packSync } from 'esbuild'

/**
 * Babel resolves a plugin NAME from the directory being built, not from this package: an addon repo that
 * installs `@dominevo/develop` has no `@babel/plugin-transform-block-scoping` of its own. The plugin is
 * handed over as the path it has next to this file.
 */
const BLOCK_SCOPING_PLUGIN = createRequire(import.meta.url).resolve(
  '@babel/plugin-transform-block-scoping',
)

const REACT_SHIM = join(
  dirname(fileURLToPath(import.meta.url)),
  '..',
  '..',
  'templates',
  'rn-plugin-react-shim.js',
)

/**
 * The modules the host registry provides (host API 5 added `react-native-webview`, 37 `react-native-svg`; `dominevo-media-device` is only ever loaded with `import()`; a plugin of an older API uses a subset). Never
 * bundled. Pure-JS dependencies (zustand, ...) are bundled by the plugin itself.
 */
export const RN_PLUGIN_HOST_MODULES = [
  'react',
  'react-native',
  'react-native-video',
  'expo-image',
  'react-native-safe-area-context',
  'expo-linear-gradient',
  '@tanstack/react-query',
  '@react-navigation/native',
  '@react-navigation/native-stack',
  '@react-native-async-storage/async-storage',
  'expo-screen-orientation',
  'react-native-volume-manager',
  'react-native-webview',
  'react-native-svg',
  'dominevo-media-device',
  '@dominevo/viewer-kit',
] as const

/**
 * `import source from 'text-asset:<package>/<file>'` is that file's text as a string, read at build time
 * from the plugin's own dependencies. It is how a plugin ships a browser library (a terminal emulator) as
 * a document it hands to a WebView, with no CDN at run time.
 */
const TEXT_ASSET_PREFIX = 'text-asset:'

export interface BuildRnPluginInput {
  /** The plugin's entry module (TSX), absolute or relative to the cwd. */
  readonly entry: string
  /** Where `index.native.js` and `index.web.js` are written. */
  readonly outDir: string
  /**
   * Leaves out every language of zod but English: about 280 KB of a bundle that imports `z`. For a
   * plugin that never asks `z.locales` for another one; asking would then find nothing.
   */
  readonly zodEnglishOnly?: boolean
}

export interface RnPluginOutput {
  readonly file: string
  readonly bytes: number
}

/** zod's index of its languages, which `z.locales` is. */
const ZOD_LOCALES_INDEX = /[\\/]zod[\\/]v4[\\/]locales[\\/]index\.js$/

/** Answers that index with English alone. */
const zodEnglishPlugin: Plugin = {
  name: 'zod-english-only',
  setup(b) {
    b.onLoad({ filter: ZOD_LOCALES_INDEX }, (args) => ({
      contents: 'export { default as en } from "./en.js"',
      loader: 'js',
      resolveDir: dirname(args.path),
    }))
  },
}

/** Every host module and any subpath of it (`react-native/Libraries/...`). */
const hostModuleFilter = new RegExp(
  `^(${RN_PLUGIN_HOST_MODULES.map((id) => id.replace(/[.*+?^${}()|[\]\\/]/g, '\\$&')).join('|')})(/.*)?$`,
)

/**
 * The phone's JS runtime compiles the bundle at run time and does not implement ES6 block scoping:
 * `let` behaves like `var`, so esbuild's `for (let key of ...) __defProp(to, key, { get: () => from[key] })`
 * interop makes every getter read the LAST key (`exports.default` became `hostApi`). Lowering
 * `let`/`const` to `var` with per-iteration closure wrappers makes the bundle independent of it.
 */
function lowerBlockScoping(file: string): void {
  const result = transformSync(readFileSync(file, 'utf8'), {
    babelrc: false,
    configFile: false,
    compact: false,
    // the bundle is evaluated on the phone: nothing in it needs its comments
    comments: false,
    sourceType: 'script',
    plugins: [BLOCK_SCOPING_PLUGIN],
  })
  if (result === null || result.code === null || result.code === undefined) {
    throw new Error(`block-scoping transform produced no output for ${file}`)
  }
  writeFileSync(file, withoutWhiteSpace(result.code))
}

/**
 * The phone downloads and compiles every byte, and indentation is about a fifth of a bundle. Only the
 * white space goes, and it goes LAST, because the block-scoping pass prints the code again: every name
 * stays as written, so an error on the phone still names its function (its place is a column of a long
 * line, no longer a line). Shortening names or rewriting syntax is not done here.
 */
function withoutWhiteSpace(code: string): string {
  return packSync(code, { loader: 'js', minifyWhitespace: true, legalComments: 'none' }).code
}

const hostModuleOf = (path: string): string | undefined =>
  RN_PLUGIN_HOST_MODULES.find((id) => path === id || path.startsWith(`${id}/`))

/**
 * The host modules a bundle cannot start without. One it only loads on demand (`import()`) is left out:
 * the app has an answer for a host that lacks it, and naming it would keep the whole app from opening.
 */
function neededHostModules({ inputs, outputs }: Metafile): readonly string[] {
  const externals = (files: Metafile['inputs'] | Metafile['outputs'], onDemand: boolean) =>
    Object.values(files)
      .flatMap(({ imports }) => imports)
      .filter(({ external, kind }) => external === true && (onDemand || kind !== 'dynamic-import'))
      .flatMap(({ path }) => hostModuleOf(path) ?? [])
  // The output knows what is really in the bundle; only the sources still tell `import()` apart.
  const bundled = new Set(externals(outputs, true))
  return externals(inputs, false).filter((id) => bundled.has(id))
}

/** `export const hostApi = N` of the entry module, when it is written as a number. */
function hostApiOf(entry: string): number | undefined {
  const written = /^export\s+const\s+hostApi\b[^=\n]*=\s*(\d+)\s*;?\s*$/m.exec(
    readFileSync(entry, 'utf8'),
  )
  return written?.[1] === undefined ? undefined : Number(written[1])
}

export async function buildRnPlugin(input: BuildRnPluginInput): Promise<readonly RnPluginOutput[]> {
  const outDir = resolve(input.outDir)
  mkdirSync(outDir, { recursive: true })
  const outputs: RnPluginOutput[] = []
  const modules = new Set<string>()
  for (const target of ['native', 'web'] as const) {
    const file = join(outDir, `index.${target}.js`)
    const { metafile } = await build({
      metafile: true,
      entryPoints: [resolve(input.entry)],
      outfile: file,
      bundle: true,
      format: 'cjs',
      platform: 'neutral',
      target: 'es2020',
      // The bundle is evaluated with `new Function` on the phone, where `import()` does not parse: the
      // whole plugin would fail to load. A lazy host module becomes `Promise.resolve().then(() => require(id))`.
      supported: { 'dynamic-import': false },
      // A bundled dependency reads `process.env.NODE_ENV`; a browser has no `process`, so it is inlined.
      define: { 'process.env.NODE_ENV': '"production"' },
      mainFields: ['module', 'main'],
      // `neutral` turns no export condition on: a dependency that offers a per-file ES build under
      // `module` (next to a single-file `import`) would be bundled whole, top-level work included, and
      // `sideEffects: false` could drop none of it. One import of a small helper carried megabytes.
      conditions: ['module'],
      // A per-file build imports its siblings for their side effects too; a package that declares
      // `sideEffects: false` has none, and esbuild says so once per dropped import (hundreds of lines).
      logOverride: { 'ignored-bare-import': 'silent' },
      jsx: 'transform',
      jsxFactory: 'React.createElement',
      jsxFragment: 'React.Fragment',
      // The addon's own tsconfig says `react-jsx` for its typecheck, which would make esbuild emit a
      // `react/jsx-runtime` require the host does not provide: the classic transform is the contract.
      tsconfigRaw: {
        compilerOptions: {
          jsx: 'react',
          jsxFactory: 'React.createElement',
          jsxFragmentFactory: 'React.Fragment',
        },
      },
      // A file with JSX and no `import React` (valid under the addon's `react-jsx` typecheck) would leave a
      // free `React` in the bundle. The host registry shares `react` but no `react/jsx-runtime`, so the
      // automatic runtime is not an option: the shim binds `React` to the host's `require('react')`.
      inject: [REACT_SHIM],
      external: [...RN_PLUGIN_HOST_MODULES, ...RN_PLUGIN_HOST_MODULES.map((id) => `${id}/*`)],
      plugins: [
        ...(input.zodEnglishOnly === true ? [zodEnglishPlugin] : []),
        {
          name: 'text-assets',
          setup(b) {
            const requireFromEntry = createRequire(resolve(input.entry))
            b.onResolve({ filter: /^text-asset:/ }, (args) => ({
              path: requireFromEntry.resolve(args.path.slice(TEXT_ASSET_PREFIX.length)),
              namespace: 'text-asset',
            }))
            b.onLoad({ filter: /.*/, namespace: 'text-asset' }, (args) => ({
              contents: `export default ${JSON.stringify(readFileSync(args.path, 'utf8'))}`,
              loader: 'js',
              watchFiles: [args.path],
            }))
          },
        },
        {
          name: 'host-modules',
          setup(b) {
            b.onResolve({ filter: hostModuleFilter }, (args) => ({
              path: args.path,
              external: true,
            }))
          },
        },
      ],
      legalComments: 'none',
      logLevel: 'warning',
    })
    lowerBlockScoping(file)
    outputs.push({ file, bytes: statSync(file).size })
    for (const id of neededHostModules(metafile)) modules.add(id)
  }
  const hostApi = hostApiOf(resolve(input.entry))
  const manifest: AppBuildManifest = {
    ...(hostApi === undefined ? {} : { hostApi }),
    nativeModules: [...modules].sort(),
  }
  writeFileSync(join(outDir, 'build.json'), `${JSON.stringify(manifest, null, 2)}\n`)
  return outputs
}
