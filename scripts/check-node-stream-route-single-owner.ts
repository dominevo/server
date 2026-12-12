#!/usr/bin/env tsx
/**
 * Single-owner guard — a node stream's route and service name have ONE owner.
 *
 * ## The bug class this prevents
 *
 * A node stream (D1172) is a duplex byte session between two nodes, spliced by
 * the hub. Its two identifiers are the hub's upgrade route
 * (`/_kernel/node-stream`) and the kernel Moleculer service that receives the
 * hub's dial instruction (`$node-streams`). If an addon, or a second server
 * module, spelled either one in its own code, it would stand up a private
 * socket or a private dial receiver beside the kernel one: a route that skips
 * the certificate pin, the one-use ticket or the splice, and a service that
 * answers a dial nobody offered. Nothing else in review would notice, because
 * each copy looks like a plausible wiring of the same name.
 *
 * ## What this enforces
 *
 * 1. **Production code** (not specs, not `__tests__`, not comments) may spell
 *    either literal as a string only under the two owner trees:
 *    `packages/system/src/kernel/node-streams/` (the kernel service and the
 *    dial router) and `server/backend/src/api/node-streams/` (the hub route).
 *    Comments are exempt because the dial action is named in prose across
 *    the kernel; a comment cannot open a socket.
 * 2. **No addon package** (`packages/addon-*`) contains either literal at all,
 *    comments included. An addon reaches a node stream only through
 *    `ctx.nodeStreams`.
 *
 * What this does NOT check: an addon that builds its own WebSocket to the hub
 * port without naming the route. Devices legitimately use `ws`, so that is a
 * review item (D1172), not a grep.
 *
 * Usage: npx tsx scripts/check-node-stream-route-single-owner.ts
 */
import * as fs from 'node:fs'
import * as path from 'node:path'

const ROOT = path.resolve(import.meta.dirname ?? __dirname, '..')

/** The two identifiers this guard owns. */
const GUARDED: readonly string[] = ['/_kernel/node-stream', '$node-streams']

/** The only production trees allowed to spell them as code strings. */
const OWNER_TREES: readonly string[] = [
  'packages/system/src/kernel/node-streams/',
  'server/backend/src/api/node-streams/',
]

/** Trees scanned for the production-code rule. */
const SCAN_ROOTS: readonly string[] = ['packages', 'server']

/** A quoted string whose body contains a guarded literal. */
const QUOTED_GUARDED = new RegExp(
  `(['"\`])[^'"\`\\n]*(?:${GUARDED.map((g) => g.replace(/[$/]/g, '\\$&')).join('|')})[^'"\`\\n]*\\1`,
)

const SOURCE = /\.(?:ts|tsx|mts|cts|js|mjs|cjs)$/
const SKIP_DIRS = new Set(['node_modules', 'dist', '__tests__'])

interface Problem {
  readonly where: string
  readonly what: string
}

function walk(dir: string, out: string[]): void {
  if (!fs.existsSync(dir)) return
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name)
    if (entry.isDirectory()) {
      if (!SKIP_DIRS.has(entry.name)) walk(full, out)
      continue
    }
    if (!SOURCE.test(entry.name)) continue
    if (/\.(?:spec|test)\.[mc]?[jt]sx?$/.test(entry.name)) continue
    out.push(full)
  }
}

function relative(file: string): string {
  return path.relative(ROOT, file).split(path.sep).join('/')
}

function isOwner(rel: string): boolean {
  return OWNER_TREES.some((tree) => rel.startsWith(tree))
}

function isAddon(rel: string): boolean {
  return rel.startsWith('packages/addon-')
}

function main(): void {
  const files: string[] = []
  for (const root of SCAN_ROOTS) walk(path.join(ROOT, root), files)

  const problems: Problem[] = []
  let addonFiles = 0

  for (const file of files) {
    const rel = relative(file)
    const text = fs.readFileSync(file, 'utf8')

    if (isAddon(rel)) {
      addonFiles += 1
      const hit = GUARDED.find((g) => text.includes(g))
      if (hit !== undefined) {
        problems.push({
          where: rel,
          what: `an addon package names \`${hit}\``,
        })
      }
      continue
    }

    if (isOwner(rel)) continue

    const lines = text.split('\n')
    lines.forEach((line, index) => {
      const trimmed = line.trimStart()
      if (trimmed.startsWith('//') || trimmed.startsWith('*') || trimmed.startsWith('/*')) return
      if (QUOTED_GUARDED.test(line)) {
        problems.push({
          where: `${rel}:${(index + 1).toString()}`,
          what: 'spells the node-stream route or service as a string outside its owner trees',
        })
      }
    })
  }

  // The owner must still exist. A guard that only forbids copies would pass a
  // repo where the kernel service had been deleted.
  for (const tree of OWNER_TREES) {
    if (!fs.existsSync(path.join(ROOT, tree))) {
      problems.push({ where: tree, what: 'the owner tree is GONE' })
    }
  }

  if (problems.length > 0) {
    console.error('\n❌ node-stream route single-owner guard failed:\n')
    for (const p of problems) {
      console.error(`  ${p.where}`)
      console.error(`    ${p.what}`)
    }
    console.error(
      '\n  → The route `/_kernel/node-stream` and the service `$node-streams` are owned by the ' +
        'kernel node-streams tree and the hub api/node-streams tree (D1172). Use ' +
        '`ctx.nodeStreams` from an addon; do not spell either name yourself.\n',
    )
    process.exit(1)
  }

  console.log(
    `✅ node-stream route single-owner guard: ${files.length.toString()} source files scanned, ` +
      `${addonFiles.toString()} addon files checked; the route and service have one owner each`,
  )
}

main()
