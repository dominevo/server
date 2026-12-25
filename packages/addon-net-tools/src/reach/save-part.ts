import { randomBytes } from 'node:crypto'
import { posix } from 'node:path'

/** Characters of the name a temporary copy keeps, so that it never outgrows a file name. */
const NAME_CHARS = 50

/**
 * The temporary copy of a save, beside `path`: a name nothing else uses, so one left behind by a cut save
 * never blocks the next. The folder is not normalised: `..` after a linked folder is the server's to resolve.
 */
export function savePartPathOf(path: string): string {
  const name = posix.basename(path).slice(0, NAME_CHARS)
  const folder = posix.dirname(path)
  return `${folder === '/' ? '' : folder}/${name}.${randomBytes(4).toString('hex')}.part`
}
