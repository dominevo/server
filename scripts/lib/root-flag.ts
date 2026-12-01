/**
 * `--root <dir>` — point a repo dev tool at an addon developed in its OWN
 * repository (never linked into this checkout: npm workspaces would pick it
 * up). The root is the external addon's package root (its `package.json`).
 */
import * as fs from 'node:fs'
import * as path from 'node:path'

export interface RootFlag {
  /** Absolute external root, or undefined when the flag is absent. */
  readonly root: string | undefined
  /** The arguments with the flag (and its value) removed. */
  readonly rest: readonly string[]
}

export class RootFlagError extends Error {}

export function parseRootFlag(argv: readonly string[]): RootFlag {
  const rest: string[] = []
  let root: string | undefined
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i] ?? ''
    if (arg === '--root' || arg.startsWith('--root=')) {
      const value = arg === '--root' ? argv[i + 1] : arg.slice('--root='.length)
      if (value === undefined || value === '' || value.startsWith('--')) {
        throw new RootFlagError('missing --root value')
      }
      if (arg === '--root') i += 1
      root = path.resolve(value)
      continue
    }
    rest.push(arg)
  }
  if (root !== undefined && !fs.existsSync(path.join(root, 'package.json'))) {
    throw new RootFlagError(`--root ${root} has no package.json`)
  }
  return { root, rest }
}
