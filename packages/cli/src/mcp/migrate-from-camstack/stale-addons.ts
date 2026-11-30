/**
 * Installed addon copies whose compiled `dist/` still names the old scope.
 *
 * apply renames `addons/@camstack/<addon>` and rewrites its package.json, but
 * a bundle cannot be rewritten safely: the copy has to be replaced by one built
 * against the new scope. Nothing here changes a file; the list tells the
 * operator exactly which addons are still to redeploy, on every run, so a
 * node that reinstalled only the addons it loads cannot pass as migrated.
 */
import { readdirSync, readFileSync, statSync } from 'node:fs'
import path from 'node:path'
import { NEW_SCOPE_PREFIX, OLD_SCOPE_DIR, OLD_SCOPE_PREFIX } from './names.js'

const NEW_SCOPE_DIR = NEW_SCOPE_PREFIX.slice(0, -1)
const BUNDLE_FILE = /\.(?:js|mjs|cjs)$/
/** A bound on one addon's walk; a dist is a few hundred files. */
const MAX_DIST_ENTRIES = 20_000

function entriesOf(dir: string): string[] {
  try {
    return readdirSync(dir)
  } catch {
    return []
  }
}

function isDirectory(target: string): boolean {
  try {
    return statSync(target).isDirectory()
  } catch {
    return false
  }
}

function namesOldScope(file: string): boolean {
  try {
    return readFileSync(file, 'utf8').includes(OLD_SCOPE_PREFIX)
  } catch {
    return false
  }
}

function distNamesOldScope(dist: string): boolean {
  const stack = [dist]
  let seen = 0
  while (stack.length > 0 && seen < MAX_DIST_ENTRIES) {
    const current = stack.pop()
    if (current === undefined) break
    for (const name of entriesOf(current)) {
      seen += 1
      if (name === 'node_modules') continue
      const full = path.join(current, name)
      if (isDirectory(full)) stack.push(full)
      else if (BUNDLE_FILE.test(name) && namesOldScope(full)) return true
    }
  }
  return false
}

/** The addons to redeploy, by the id they have after apply (`@dominevo/<addon>`), sorted. */
export function addonsWithOldImports(root: string): string[] {
  const found = new Set<string>()
  for (const scope of [OLD_SCOPE_DIR, NEW_SCOPE_DIR]) {
    const scopeDir = path.join(root, 'addons', scope)
    for (const addon of entriesOf(scopeDir)) {
      if (distNamesOldScope(path.join(scopeDir, addon, 'dist'))) {
        found.add(`${NEW_SCOPE_PREFIX}${addon}`)
      }
    }
  }
  return [...found].toSorted()
}
