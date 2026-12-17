/**
 * Per-file module isolation, decided by what a spec does to the module graph.
 *
 * Vitest isolates every spec file in a fresh module registry by default; that
 * costs a full re-import of the package's graph per file (chromecast: import
 * 6.3 s vs tests 0.17 s). With `isolate: false` a worker keeps its modules
 * between files, which is the large saving — but a spec that REPLACES a module
 * (`vi.mock` / `vi.doMock`) is only honoured for modules not yet loaded in that
 * worker, and it leaves its fake behind for the next file. So the specs that
 * mock a module stay isolated and everything else shares modules. A new spec is
 * classified by its own text, nothing to maintain.
 *
 * Vitest 3 reads `poolOptions` from the ROOT config only (a per-project
 * `isolate` is silently ignored: measured, no gain), so the split is two runs of
 * the same config, chosen by `DOMINEVO_VITEST_PART`, chained in the package's
 * `test` script. Unset (a `vitest related`, an IDE run) means every spec, isolated:
 * the safe default.
 *
 * Specs that leak other global state (fake timers, env, singletons) are fixed in
 * the spec, never listed here.
 */
import { readdirSync, readFileSync } from 'node:fs'
import { join, relative } from 'node:path'

const MODULE_REPLACING = /\bvi\s*\.\s*(?:mock|doMock)\s*\(/

function walk(dir: string, out: string[]): void {
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    if (entry.name === 'node_modules' || entry.name === 'dist') continue
    const full = join(dir, entry.name)
    if (entry.isDirectory()) walk(full, out)
    else if (/\.(?:spec|test)\.tsx?$/.test(entry.name)) out.push(full)
  }
}

/** Package-relative paths of the spec files under `srcDir` that replace a module. */
export function moduleReplacingSpecs(packageDir: string, srcDir = 'src'): readonly string[] {
  const files: string[] = []
  walk(join(packageDir, srcDir), files)
  return files
    .filter((f) => MODULE_REPLACING.test(readFileSync(f, 'utf-8')))
    .map((f) => relative(packageDir, f).split('\\').join('/'))
    .sort()
}

export type VitestPart = 'shared' | 'mocking'

export interface IsolationSettings {
  /** Extra `exclude` globs for this part. */
  readonly exclude: readonly string[]
  /** Spec files this part is limited to (empty: the package's own `include`). */
  readonly include: readonly string[]
  /** `false` only for the `shared` part. */
  readonly isolate: boolean
}

/** What the part named by `DOMINEVO_VITEST_PART` runs, and whether its files share modules. */
export function isolationFor(
  packageDir: string,
  env: NodeJS.ProcessEnv = process.env,
  srcDir = 'src',
): IsolationSettings {
  const part = env.DOMINEVO_VITEST_PART
  if (part === 'shared') {
    return { exclude: moduleReplacingSpecs(packageDir, srcDir), include: [], isolate: false }
  }
  if (part === 'mocking') {
    return { exclude: [], include: moduleReplacingSpecs(packageDir, srcDir), isolate: true }
  }
  return { exclude: [], include: [], isolate: true }
}
