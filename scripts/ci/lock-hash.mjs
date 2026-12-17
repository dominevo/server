#!/usr/bin/env node
// The install key: a hash of what `npm ci` would INSTALL, not of the file.
//
// `chore: publish packages` bumps a workspace package's own `version` in
// package-lock.json several times a day. Hashing the file made every such bump
// a cold node_modules and a cold Nx cache for every shard of every run until
// the nightly re-saved them (planning#319: 18 of 21 jobs ran `npm ci` on
// 2026-12-17, none on 2026-12-15). A workspace member (`packages/x`,
// `server/x`, the root) carries its own version and nothing a registry install
// depends on; everything under `node_modules/` is hashed whole.
//
// Usage: node scripts/ci/lock-hash.mjs [package-lock.json]   -> 16 hex chars
import { createHash } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { pathToFileURL } from 'node:url'

/** The lockfile with the fields that do not change an install removed. */
export function normalizeLock(lock) {
  const packages = {}
  for (const [key, entry] of Object.entries(lock.packages ?? {})) {
    if (key.includes('node_modules/')) {
      packages[key] = entry
      continue
    }
    const { version: _version, ...rest } = entry
    packages[key] = rest
  }
  return { lockfileVersion: lock.lockfileVersion, packages }
}

export function lockHash(lock) {
  return createHash('sha256').update(JSON.stringify(normalizeLock(lock))).digest('hex').slice(0, 16)
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) {
  const file = process.argv[2] ?? 'package-lock.json'
  process.stdout.write(`${lockHash(JSON.parse(readFileSync(file, 'utf8')))}\n`)
}
