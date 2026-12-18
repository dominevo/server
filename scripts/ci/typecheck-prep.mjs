#!/usr/bin/env node
/**
 * typecheck-prep — the declarations a TypeScript 7 typecheck reads, and nothing else.
 *
 * `scripts/typecheck-tsgo.ts` resolves every `@dominevo/*` import through a
 * package's `exports`, which point at `dist/*.d.ts`. It needs no bundle, no
 * widget build, no runner entry and no asset copy, yet the full `npm run build`
 * (vite bundles of ~70 packages) ran in front of it: ~150 s in `verify:stage`,
 * more in CI. This script emits only the `.d.ts` files, with the same commands
 * the package builds use for that part:
 *
 *   types       tsc7 -p tsconfig.json --emitDeclarationOnly       (the type graph)
 *   sdk         emit-isolated-dts (oxc, per file, no program)
 *   ui-library  emit-isolated-dts
 *   system      emit-isolated-dts, then the .d.ts mirrored into
 *               server/backend/system/dist, which is where `@dominevo/server/system`
 *               resolves (sync-system-into-server.mjs copies the whole dist; here only
 *               declarations, and it does not wipe the folder)
 *   develop     tsc7 -p tsconfig.build.json --emitDeclarationOnly
 *   mcp-develop tsc7 -p tsconfig.build.json --emitDeclarationOnly (the cli imports it; it reads develop)
 *   node-root   tsc7 -p tsconfig.json --emitDeclarationOnly
 *
 * (`viewer-kit` ships a hand-written `index.d.ts`; nothing to emit.)
 *
 * What still needs the full build: tests (they import bundled dist), the addon
 * footprint guard, the D28 barrel guards over dist, the canary. Run
 * `npm run build` before those; this script is for the typecheck only.
 *
 * Usage: node scripts/ci/typecheck-prep.mjs [--quiet]
 */
import { spawn } from 'node:child_process'
import * as fs from 'node:fs'
import * as path from 'node:path'
import { fileURLToPath } from 'node:url'

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..')
const QUIET = process.argv.includes('--quiet')
const TSC7 = path.join(ROOT, 'scripts', 'tsc7')
const ISOLATED_DTS = path.join(ROOT, 'scripts', 'emit-isolated-dts.ts')

/** Run a command, resolve with its output; reject with it on a non-zero exit. */
function run(label, command, args, cwd) {
  return new Promise((resolve, reject) => {
    const started = Date.now()
    const child = spawn(command, args, {
      cwd,
      stdio: ['ignore', 'pipe', 'pipe'],
    })
    let output = ''
    child.stdout.on('data', (chunk) => (output += chunk))
    child.stderr.on('data', (chunk) => (output += chunk))
    child.on('error', reject)
    child.on('close', (code) => {
      const seconds = ((Date.now() - started) / 1000).toFixed(1)
      if (code !== 0) {
        reject(new Error(`typecheck-prep: ${label} failed (exit ${code})\n${output}`))
        return
      }
      if (!QUIET) console.log(`typecheck-prep: ${label} ${seconds}s`)
      resolve()
    })
  })
}

const pkg = (name) => path.join(ROOT, 'packages', name)

const isolated = (name) =>
  run(
    `${name} (isolated declarations)`,
    process.execPath,
    [
      path.join(ROOT, 'node_modules', 'tsx', 'dist', 'cli.mjs'),
      ISOLATED_DTS,
      '--root',
      '.',
      '--src',
      'src',
      '--out',
      'dist',
    ],
    pkg(name),
  )

const tsc = (name, project) =>
  run(
    `${name} (tsc7 --emitDeclarationOnly)`,
    TSC7,
    ['-p', project, '--emitDeclarationOnly'],
    pkg(name),
  )

/** Mirror `packages/system/dist/**\/*.d.ts` into `server/backend/system/dist` (merge, never wipe). */
function mirrorSystemDeclarations() {
  const from = path.join(pkg('system'), 'dist')
  const to = path.join(ROOT, 'server', 'backend', 'system', 'dist')
  let copied = 0
  const walk = (dir) => {
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
      const source = path.join(dir, entry.name)
      if (entry.isDirectory()) walk(source)
      else if (entry.name.endsWith('.d.ts')) {
        const target = path.join(to, path.relative(from, source))
        fs.mkdirSync(path.dirname(target), { recursive: true })
        fs.copyFileSync(source, target)
        copied += 1
      }
    }
  }
  walk(from)
  if (copied === 0) throw new Error('typecheck-prep: system emitted no declarations')
  if (!QUIET) console.log(`typecheck-prep: system -> server/backend/system/dist (${copied} .d.ts)`)
}

async function main() {
  const started = Date.now()
  // develop, mcp-develop and node-root are full tsc programs that import `@dominevo/types`, so they wait for
  // its declarations: on a clean checkout (CI) `packages/types/dist` does not exist before this
  // emit. The oxc emits read no other package and start at once.
  const types = tsc('types', 'tsconfig.json')
  await Promise.all([
    types
      .then(() => tsc('develop', 'tsconfig.build.json'))
      .then(() => tsc('mcp-develop', 'tsconfig.build.json')),
    types.then(() => tsc('node-root', 'tsconfig.json')),
    isolated('sdk'),
    isolated('ui-library'),
    isolated('system').then(mirrorSystemDeclarations),
  ])
  if (!QUIET) console.log(`typecheck-prep: done in ${((Date.now() - started) / 1000).toFixed(1)}s`)
}

main().catch((error) => {
  console.error(error instanceof Error ? error.message : error)
  process.exit(1)
})
