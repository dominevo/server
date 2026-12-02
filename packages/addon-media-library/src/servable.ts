import { realpath } from 'node:fs/promises'
import { isAbsolute, sep } from 'node:path'

/**
 * A file is servable only when its REAL path (symlinks resolved) is inside a configured root.
 * The path itself comes from the catalogue by item id; this is the second lock on the same door,
 * so a catalogue row that names `/etc/passwd`, or a symlink that points out of the library, serves nothing.
 */
export async function resolveServable(
  path: string,
  roots: readonly string[],
): Promise<string | null> {
  if (!isAbsolute(path) || path.includes('\0')) return null
  let real: string
  try {
    real = await realpath(path)
  } catch {
    return null
  }
  for (const root of roots) {
    if (root === '') continue
    let realRoot: string
    try {
      realRoot = await realpath(root)
    } catch {
      continue
    }
    const prefix = realRoot.endsWith(sep) ? realRoot : `${realRoot}${sep}`
    if (real.startsWith(prefix)) return real
  }
  return null
}
