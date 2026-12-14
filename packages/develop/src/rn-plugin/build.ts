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
 * external in both; the web host maps it to react-native-web.
 *
 *   dominevo-develop build-rn-plugin <entry> <outDir>
 */
import { transformSync } from '@babel/core'
import { build } from 'esbuild'
import { mkdirSync, readFileSync, statSync, writeFileSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { createRequire } from 'node:module'
import { fileURLToPath } from 'node:url'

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
 * The modules the host registry provides (host API 4 adds no module over API 2: only kit exports; a plugin of an older API uses a subset). Never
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
}

export interface RnPluginOutput {
  readonly file: string
  readonly bytes: number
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
  writeFileSync(file, result.code)
}

export async function buildRnPlugin(input: BuildRnPluginInput): Promise<readonly RnPluginOutput[]> {
  const outDir = resolve(input.outDir)
  mkdirSync(outDir, { recursive: true })
  const outputs: RnPluginOutput[] = []
  for (const target of ['native', 'web'] as const) {
    const file = join(outDir, `index.${target}.js`)
    await build({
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
  }
  return outputs
}
