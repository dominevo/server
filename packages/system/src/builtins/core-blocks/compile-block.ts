/**
 * Compiling a core block's TypeScript before it is stored or run.
 *
 * Two callers, one implementation on purpose: the editor asks as the author
 * types, and the store asks before it writes. **The verdict has to be the same
 * one**, or the editor green-lights code the server later refuses — the failure
 * shape where a person is told everything is fine by the thing they are looking
 * at.
 *
 * This is a BUNDLE, not a typecheck: esbuild strips types and reports syntax
 * errors, which is what stops unrunnable source from reaching disk. Type errors
 * are the editor's job (Monaco runs the real compiler against the real `.d.ts`
 * graph); doing it again here would mean shipping tsc into the hub for an
 * answer the author already has.
 *
 * Every block is bundled, single-file ones included (planning#1413). A bare
 * `import … from '@dominevo/types'` left in the output loads the eager 6 MB
 * schema barrel in the block's own process (~350 MB RSS per block, 45 blocks);
 * bundled against the per-module ESM build (`module` export condition) only the
 * symbols the block reaches are kept (~90 MB). What the bundle decides:
 *
 *  - `@dominevo/types` (the root) is INLINED from the RUNNING closure's
 *    `dist/esm`;
 *  - the three process-wide state modules of that package are NOT inlined: a
 *    private copy would be an empty twin of the one the wrapper's `BaseAddon`
 *    reads (instance switches, debug interest, log channels). They are
 *    redirected to `@dominevo/types/addon`, which shares the chunk with the
 *    wrapper and stays light;
 *  - every other bare import (`zod`, node builtins, `@dominevo/types/<subpath>`,
 *    npm packages) stays external, exactly as before: the runner resolves it at
 *    run time.
 */

import { createHash } from 'node:crypto'
import * as fs from 'node:fs/promises'
import { createRequire } from 'node:module'
import * as os from 'node:os'
import * as path from 'node:path'
import {
  type CoreBlockCompileResult,
  DEFAULT_CORE_BLOCK_ENTRY,
  resolveCoreBlockEntry,
} from '@dominevo/types'

/** The esbuild plugin surface this needs, narrow on purpose: the kernel does not
 *  hard-depend on a bundler at import time, and a spec can supply a fake. */
export interface BlockBuildPluginApi {
  onResolve(
    options: { filter: RegExp },
    callback: (args: {
      path: string
      kind: string
    }) => { path: string; external?: boolean } | undefined,
  ): void
  onLoad(
    options: { filter: RegExp },
    callback: (args: { path: string }) => { contents: string; loader: 'js' } | undefined,
  ): void
}

export interface BlockBuildPlugin {
  readonly name: string
  setup(build: BlockBuildPluginApi): void
}

/** The esbuild surface this needs — injected so the compile is testable. */
export interface BlockTranspiler {
  build(options: BlockBundleOptions): Promise<BlockBundleResult>
}

export interface BlockBundleOptions {
  readonly absWorkingDir: string
  readonly entryPoints: readonly string[]
  readonly outfile: string
  readonly bundle: true
  readonly format: 'esm'
  readonly platform: 'node'
  readonly target: string
  readonly write: true
  readonly logLevel: 'silent'
  readonly metafile: true
  readonly plugins: readonly BlockBuildPlugin[]
}

/** The part of esbuild's metafile the guard reads: what the output imports, what went in. */
export interface BlockBundleMetafile {
  readonly inputs: Readonly<Record<string, unknown>>
  readonly outputs: Readonly<
    Record<string, { readonly imports: readonly { path: string; kind: string }[] }>
  >
}

export interface BlockBundleResult {
  readonly errors: readonly { text: string; location?: { line: number; column: number } | null }[]
  /** Present on a real bundle; the output guard cannot judge without it. */
  readonly metafile?: BlockBundleMetafile
}

export interface CompileBlockFilesInput {
  readonly files: Readonly<Record<string, string>>
  readonly entry?: string
}

export type CompileBlockSource = string | CompileBlockFilesInput

export interface CompileBlockResult extends CoreBlockCompileResult {
  /** The emitted JavaScript, when it compiled. */
  readonly js?: string
}

/**
 * The modules of `@dominevo/types` that hold PROCESS-WIDE state `BaseAddon` also
 * reads, with the value names each exports. A second inlined copy would be an
 * empty twin, so the bundle points them at `@dominevo/types/addon` (the same
 * chunk as the wrapper's `BaseAddon`). The `__reset…` test seams are not exported by
 * `/addon`; the bundle gives them a body that throws, so the package's own barrel links
 * and no block can reset a process-wide state it shares with its wrapper.
 *
 * `__tests__/compile-block-state-modules.spec.ts` fails when a name here is
 * missing from the module's exports, when `/addon` does not export it, or when
 * another module of the package gains a process-wide mutable singleton that is
 * neither listed nor known to be a pure cache.
 */
export interface BlockSharedStateModule {
  /** Value exports a block may call: re-exported from `/addon`. */
  readonly shared: readonly string[]
  /** Test seams the package's own barrel re-exports so it links; in a block they throw. */
  readonly seams: readonly string[]
}

export const BLOCK_SHARED_STATE_MODULES: Readonly<Record<string, BlockSharedStateModule>> = {
  'addon/instance-switches': {
    shared: [
      'beginHydration',
      'claimInstance',
      'isHydrationPending',
      'pendingHydrationOwners',
      'isInstanceOn',
      'recordInstanceSwitch',
      'recordRegistrySwitch',
      'hasRegistryRow',
      'statedInstanceSwitch',
      'forgetInstanceSwitch',
      'hydrateInstanceSwitches',
      'settleHydration',
      'clearInstanceSwitches',
      'registerServedInstanceKind',
      'servedInstanceKindsOf',
      'clearServedInstanceKinds',
    ],
    seams: [],
  },
  'logging/debug-watch': {
    shared: [
      'DEBUG_CHANNEL_PREFIX',
      'DEBUG_WATCH_WINDOW_MS',
      'DEBUG_WATCH_REARM_EVERY_MS',
      'DEBUG_WATCH_HARD_CAP_MS',
      'isDebugChannelName',
      'DebugWatchTable',
      'DebugInterest',
      'getDebugInterest',
      'createDebugEmitter',
    ],
    seams: ['__resetDebugInterestForTests'],
  },
  'logging/log-channel.singleton': {
    shared: ['getLogChannelRegistry', 'declareLogChannel'],
    seams: ['__resetLogChannelRegistryForTests'],
  },
}

const STATE_MODULE_FILE = new RegExp(
  `[\\\\/]dist[\\\\/]esm[\\\\/](${Object.keys(BLOCK_SHARED_STATE_MODULES)
    .map((m) => m.replace(/[./]/g, (c) => (c === '/' ? '[\\\\/]' : '\\.')))
    .join('|')})\\.mjs$`,
)

function stateModuleKey(file: string): string | null {
  const m = STATE_MODULE_FILE.exec(file)
  return m === null ? null : (m[1] ?? '').replace(/[\\\\]/g, '/')
}

interface TypesPackageJson {
  readonly version?: string
  readonly exports?: { readonly '.'?: { readonly module?: string } }
}

interface TypesLocation {
  readonly entry: string
  readonly version: string
}

let typesLocation: TypesLocation | undefined

/**
 * Bump when the bundling rules change (what is inlined, what is redirected, the
 * guard), or when stored automations must take a new behaviour of the library a
 * bundle inlines whatever the types version says: a build stamped with an older
 * revision is recompiled at the next start, never reused.
 *
 * 2: conditions are true, false or not known (D1287).
 * 3: an automation runs through `runAutomation` (D1305).
 */
export const BLOCK_COMPILER_REVISION = 3

/**
 * What a compiled block depends on besides its own source: the bundling rules and
 * the types version the bundle inlined. A build whose stamp differs is recompiled.
 */
export async function blockCompilerStamp(): Promise<string> {
  const { version } = await locateTypes()
  return `bundle-${BLOCK_COMPILER_REVISION}|types@${version}`
}

/**
 * The per-module ESM entry of the `@dominevo/types` the RUNNING closure carries,
 * read from its own `exports['.'].module`. Resolved from this file, so a block is
 * always bundled against the version the node runs.
 */
export async function locateTypesEsmEntry(): Promise<string> {
  return (await locateTypes()).entry
}

async function locateTypes(): Promise<TypesLocation> {
  if (typesLocation !== undefined) return typesLocation
  const pkgJson = createRequire(import.meta.url).resolve('@dominevo/types/package.json')
  const parsed: TypesPackageJson = JSON.parse(await fs.readFile(pkgJson, 'utf-8'))
  const rel = parsed.exports?.['.']?.module
  if (rel === undefined) {
    throw new Error(
      'the installed @dominevo/types has no per-module ESM build (exports["."].module)',
    )
  }
  typesLocation = { entry: path.resolve(path.dirname(pkgJson), rel), version: parsed.version ?? '' }
  return typesLocation
}

/** Exported for the spec that proves the plugin keeps the barrel out. */
export function blockBundlePlugin(typesEntry: string): BlockBuildPlugin {
  return {
    name: 'core-block-bundle',
    setup(build) {
      build.onResolve({ filter: /.*/ }, (args) => {
        if (args.kind === 'entry-point') return undefined
        if (args.path === '@dominevo/types') return { path: typesEntry }
        if (args.path.startsWith('.') || path.isAbsolute(args.path)) return undefined
        // Every other bare specifier stays a run-time import, as it was when the
        // block was only transformed.
        return { path: args.path, external: true }
      })
      build.onLoad({ filter: STATE_MODULE_FILE }, (args) => {
        const key = stateModuleKey(args.path)
        const mod = key === null ? undefined : BLOCK_SHARED_STATE_MODULES[key]
        if (mod === undefined) return undefined
        const seams = mod.seams.map(
          (name) =>
            `export function ${name}() { throw new Error('${name} is a test seam and is not available in a core block') }\n`,
        )
        return {
          contents: `export { ${mod.shared.join(', ')} } from '@dominevo/types/addon'\n${seams.join('')}`,
          loader: 'js',
        }
      })
    },
  }
}

/** An eager types barrel inlined through a relative or absolute path (not the per-module build). */
const EAGER_BARREL_INPUT = /[\\/]types[\\/]dist[\\/]index\.(?:mjs|js)$/

/**
 * Whether the bundle would load the eager types barrel at run time. Judged on the
 * bundler's own import list (real import and export declarations and dynamic
 * imports), never on the emitted text: a block that merely mentions
 * `@dominevo/types` in a string or a comment is fine.
 */
export function importsEagerTypesBarrel(metafile: BlockBundleMetafile): boolean {
  for (const output of Object.values(metafile.outputs)) {
    if (output.imports.some((i) => i.path === '@dominevo/types')) return true
  }
  return Object.keys(metafile.inputs).some((input) => EAGER_BARREL_INPUT.test(input))
}

/** An esbuild error carries the position; the shape is narrow enough to read
 *  defensively rather than to type against the package. */
function positionOf(err: unknown): { line?: number; column?: number } {
  if (err === null || typeof err !== 'object') return {}
  const errors = (err as { errors?: unknown }).errors
  if (!Array.isArray(errors) || errors.length === 0) return {}
  const location = (errors[0] as { location?: unknown }).location
  if (location === null || typeof location !== 'object') return {}
  const l = location as { line?: unknown; column?: unknown }
  return {
    ...(typeof l.line === 'number' ? { line: l.line } : {}),
    ...(typeof l.column === 'number' ? { column: l.column } : {}),
  }
}

function messageOf(err: unknown): string {
  if (err === null || typeof err !== 'object') return String(err)
  const errors = (err as { errors?: unknown }).errors
  if (Array.isArray(errors) && errors.length > 0) {
    const text = (errors[0] as { text?: unknown }).text
    if (typeof text === 'string') return text
  }
  return err instanceof Error ? err.message : String(err)
}

function isFilesInput(source: CompileBlockSource): source is CompileBlockFilesInput {
  return typeof source === 'object' && source !== null && 'files' in source
}

/**
 * A bundle costs ~0.5 s (the per-module types build is ~870 files to read), where
 * the transform it replaced cost ~2 ms. The same source is compiled up to three
 * times in a row (the editor, the store gate, the supervisor's launch), so a
 * successful result is remembered by content, per transpiler. Failures are never
 * remembered: the author is about to change the source.
 */
const COMPILE_MEMO_MAX = 128
const compileMemo = new WeakMap<BlockTranspiler, Map<string, string>>()

function memoKey(files: Readonly<Record<string, string>>, entry: string, typesEntry: string) {
  const hash = createHash('sha256')
  hash.update(typesEntry).update('\0').update(entry)
  for (const rel of Object.keys(files).sort()) {
    hash
      .update('\0')
      .update(rel)
      .update('\0')
      .update(files[rel] ?? '')
  }
  return hash.digest('hex')
}

const EMPTY_BLOCK = 'the block is empty — it must export a default function'

/**
 * Never throws. A compile failure is an ANSWER — the author needs to read it,
 * and a thrown error at this layer becomes a 500 with the useful part buried.
 * A failed compile writes nothing the supervisor would run: the last good
 * `dist/block.js` stays on disk and its runner keeps running.
 */
export async function compileBlock(
  transpiler: BlockTranspiler,
  source: CompileBlockSource,
): Promise<CompileBlockResult> {
  const files = isFilesInput(source) ? source.files : { [DEFAULT_CORE_BLOCK_ENTRY]: source }
  const entry = isFilesInput(source)
    ? resolveCoreBlockEntry(source.entry)
    : DEFAULT_CORE_BLOCK_ENTRY
  const entrySource = files[entry]
  if (entrySource === undefined) {
    return { ok: false, error: `files must include the entry "${entry}"` }
  }
  // Empty source is not a syntax error to a bundler, but a block that exports
  // nothing can never be started — better answered here than by a runner that
  // forks a process and finds nothing to call.
  if (entrySource.trim().length === 0 && Object.keys(files).length === 1) {
    return { ok: false, error: EMPTY_BLOCK }
  }
  let typesEntry: string
  try {
    typesEntry = await locateTypesEsmEntry()
  } catch (err) {
    return {
      ok: false,
      error: `the block bundler cannot find the types package: ${messageOf(err)}`,
    }
  }
  const memo = compileMemo.get(transpiler) ?? new Map<string, string>()
  compileMemo.set(transpiler, memo)
  const key = memoKey(files, entry, typesEntry)
  const remembered = memo.get(key)
  if (remembered !== undefined) return { ok: true, js: remembered }
  const work = await fs.mkdtemp(path.join(os.tmpdir(), 'core-block-compile-'))
  try {
    for (const [rel, content] of Object.entries(files)) {
      const abs = path.resolve(work, rel)
      if (!abs.startsWith(work + path.sep) && abs !== work) {
        return { ok: false, error: `refusing path outside the block package: ${rel}` }
      }
      await fs.mkdir(path.dirname(abs), { recursive: true })
      await fs.writeFile(abs, content, 'utf-8')
    }
    const outfile = path.join(work, '.bundle', 'block.js')
    await fs.mkdir(path.dirname(outfile), { recursive: true })
    const result = await transpiler.build({
      absWorkingDir: work,
      entryPoints: [entry],
      outfile,
      bundle: true,
      format: 'esm',
      platform: 'node',
      target: 'node22',
      write: true,
      logLevel: 'silent',
      metafile: true,
      plugins: [blockBundlePlugin(typesEntry)],
    })
    if (result.errors.length > 0) {
      const first = result.errors[0]!
      return {
        ok: false,
        error: first.text,
        ...(first.location ? { line: first.location.line, column: first.location.column } : {}),
      }
    }
    const js = await fs.readFile(outfile, 'utf-8')
    if (js.trim().length === 0) return { ok: false, error: EMPTY_BLOCK }
    // The output guard: whatever route got it there, a block that would load the
    // eager barrel in its own process is refused, not shipped.
    if (result.metafile !== undefined && importsEagerTypesBarrel(result.metafile)) {
      return {
        ok: false,
        error:
          'the compiled block would load the whole @dominevo/types barrel (about 300 MB per block) — import from a subpath such as @dominevo/types/addon',
      }
    }
    if (memo.size >= COMPILE_MEMO_MAX) memo.delete(memo.keys().next().value ?? key)
    memo.set(key, js)
    return { ok: true, js }
  } catch (err) {
    return { ok: false, error: messageOf(err), ...positionOf(err) }
  } finally {
    await fs.rm(work, { recursive: true, force: true }).catch(() => undefined)
  }
}

export { DEFAULT_CORE_BLOCK_ENTRY }
