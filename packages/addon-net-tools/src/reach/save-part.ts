import { randomBytes } from 'node:crypto'
import { posix } from 'node:path'

/** Characters of the name a temporary copy keeps, so that it never outgrows a file name. */
const NAME_CHARS = 50

/** What a copy of ours is called after the name of the person's file: `.<id>.part`, `.part` or `.bak-<id>`. */
const MARK = /(?:\.[0-9a-f]{8})?\.part|\.bak-[0-9a-f]{8}/
const MARK_AT_END = new RegExp(`(?:${MARK.source})$`)
const PATH_WITH_MARK = new RegExp(`(?<=^|\\s)/.*?(${MARK.source})(?![\\w.-])`, 'g')

/** A leftover copy as a log line names it: the part we made up, never the person's folder or file name. */
export const leftoverMarkOf = (path: string): string => `*${MARK_AT_END.exec(path)?.[0] ?? ''}`

/** A refusal's detail for the log: every path of a copy of ours becomes its mark. */
export const withoutLeftoverPaths = (detail: string): string =>
  detail.replace(PATH_WITH_MARK, (_whole, mark: string) => `*${mark}`)

/**
 * The temporary copy of a save, beside `path`: a name nothing else uses, so one left behind by a cut save
 * never blocks the next. The folder is not normalised: `..` after a linked folder is the server's to resolve.
 */
export function savePartPathOf(path: string): string {
  const name = posix.basename(path).slice(0, NAME_CHARS)
  const folder = posix.dirname(path)
  return `${folder === '/' ? '' : folder}/${name}.${randomBytes(4).toString('hex')}.part`
}
