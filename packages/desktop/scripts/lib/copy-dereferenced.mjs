import { copyFileSync, mkdirSync, readdirSync, statSync } from 'node:fs'
import { join } from 'node:path'

/**
 * Recursive copy that follows symlinks and writes REAL files, so nothing in the
 * staged bundle points outside it. (`cpSync({ dereference: true })` still copies
 * a nested symlink as a link on Node 24, and rewrites its target to an absolute
 * path of the build machine, which macOS refuses to sign.)
 */
export function copyDereferenced(from, to) {
  mkdirSync(to, { recursive: true })
  for (const name of readdirSync(from)) {
    const source = join(from, name)
    const target = join(to, name)
    if (statSync(source).isDirectory()) copyDereferenced(source, target)
    else copyFileSync(source, target)
  }
}
