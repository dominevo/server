import { posix } from 'node:path'

/**
 * The absolute server path of `relative` inside a share rooted at `startPath`.
 * `relative` is normalised as if rooted, so `..` can never climb above the
 * share's start folder.
 */
export function resolveSharePath(startPath: string, relative: string): string {
  const root = posix.normalize(`/${startPath}`)
  const inside = posix.normalize(`/${relative}`)
  const joined = posix.join(root, inside)
  return joined.length > 1 && joined.endsWith('/') ? joined.slice(0, -1) : joined
}
