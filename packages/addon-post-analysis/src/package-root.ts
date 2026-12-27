import { existsSync } from 'node:fs'
import { dirname, join } from 'node:path'

/** The package root above a built file: the nearest directory holding a `package.json`. */
export function packageRootOf(startDir: string): string {
  let dir = startDir
  for (;;) {
    if (existsSync(join(dir, 'package.json'))) return dir
    const parent = dirname(dir)
    if (parent === dir) return startDir
    dir = parent
  }
}
