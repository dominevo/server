#!/usr/bin/env tsx
/**
 * `npm run typecheck:root -- <addon dir>` (or `--root <dir>`) — tsgo on an
 * addon developed in its OWN repository, using the addon's OWN
 * `tsconfig.json` (the repo base is only the fallback for an addon without one);
 * packages resolve from the addon's own `node_modules`. Prints the errors only; exit 1
 * when there are any (a pre-existing debt is not pinned for an external addon).
 */
import { spawnSync } from 'node:child_process'
import * as fs from 'node:fs'
import * as os from 'node:os'
import * as path from 'node:path'
import { resolveTsgoBinary } from './lib/tsgo-typecheck.ts'
import { parseRootFlag, RootFlagError } from './lib/root-flag.ts'

const REPO = path.resolve(import.meta.dirname, '..')

/**
 * The throwaway config. An addon with its own `tsconfig.json` is checked with
 * THAT config (lib, jsx, moduleResolution, include): the throwaway only extends
 * it and turns emit off. The workspace base is the fallback for an addon with
 * none. `typeRoots` is pinned to the addon's node_modules because the default
 * walk starts at the throwaway's own directory.
 */
export function externalTsconfig(root: string): string {
  const own = path.join(root, 'tsconfig.json')
  const typeRoots = [path.join(root, 'node_modules', '@types')]
  if (fs.existsSync(own)) {
    return JSON.stringify({ extends: own, compilerOptions: { noEmit: true, typeRoots } }, null, 2)
  }
  return JSON.stringify(
    {
      extends: path.join(REPO, 'tsconfig.base.json'),
      compilerOptions: { noEmit: true, jsx: 'react-jsx', typeRoots },
      include: [path.join(root, 'src')],
      exclude: [path.join(root, 'node_modules'), path.join(root, 'dist')],
    },
    null,
    2,
  )
}

/** The diagnostic lines of tsgo output; nothing else. */
export function errorLines(output: string): readonly string[] {
  return output.split('\n').filter((l) => /\berror TS\d+/.test(l))
}

/** Type-check `<root>/src` with the repo strictness; the tsgo error lines. */
export function typecheckRoot(root: string): readonly string[] {
  const tsgo = resolveTsgoBinary(REPO)
  if (tsgo === null) throw new Error('no tsgo binary in this checkout (npm install)')
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'typecheck-root-'))
  const config = path.join(dir, 'tsconfig.json')
  fs.writeFileSync(config, externalTsconfig(root))
  try {
    const r = spawnSync(tsgo, ['--noEmit', '-p', config], {
      encoding: 'utf8',
      maxBuffer: 64 * 1024 * 1024,
    })
    return errorLines(`${r.stdout}${r.stderr}`)
  } finally {
    fs.rmSync(dir, { recursive: true, force: true })
  }
}

function main(): void {
  let root: string | undefined
  try {
    const flag = parseRootFlag(process.argv.slice(2))
    root = flag.root ?? (flag.rest[0] === undefined ? undefined : path.resolve(flag.rest[0]))
  } catch (err) {
    if (!(err instanceof RootFlagError)) throw err
    console.error(err.message)
    process.exit(2)
  }
  if (root === undefined || !fs.existsSync(path.join(root, 'package.json'))) {
    console.error('usage: npm run typecheck:root -- <addon dir>   (the dir holds package.json)')
    process.exit(2)
  }
  const errors = typecheckRoot(root)
  for (const line of errors) console.log(line)
  console.log(`typecheck:root — ${errors.length} error(s) in ${root}`)
  if (errors.length > 0) process.exit(1)
}

if (process.argv[1] && import.meta.url === `file://${process.argv[1]}`) main()
