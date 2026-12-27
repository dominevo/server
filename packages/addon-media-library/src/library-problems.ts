/** What can be wrong with the library, as it is told and as it is kept. */
import { z } from 'zod'

export const LibraryProblemSchema = z.discriminatedUnion('kind', [
  z.object({ kind: z.literal('source'), source: z.enum(['series', 'movies']) }),
  /**
   * It had something in it and is empty. `gone`: the disk has clearly another size, as when one is not
   * mounted any more. `empty`: only the number of the disk changed, or a size is not known.
   */
  z.object({
    kind: z.literal('folder'),
    root: z.string(),
    why: z.enum(['unreadable', 'gone', 'empty']),
  }),
])
export type LibraryProblem = z.infer<typeof LibraryProblemSchema>

/**
 * Why what the library lacks is not known. `unscanned`: the folder is back, and no scan has read it since.
 * `unwalked`: the last scan could not read all of it, and so kept nothing it found in any folder.
 * `failed`: that scan failed as a whole. The last three: it read the folders, but not a source it asks.
 */
export const TitlesBlockSchema = z.object({
  /** `null` where it is not one folder. */
  root: z.string().nullable(),
  why: z.enum([
    'unreadable',
    'gone',
    'empty',
    'unscanned',
    'unwalked',
    'failed',
    'seriesUnread',
    'moviesUnread',
    'titlesUnnamed',
  ]),
})
export type TitlesBlock = z.infer<typeof TitlesBlockSchema>

/**
 * Whether a scan read every folder it walks. `unread`: not all of `root`, and then nothing found in any
 * folder was kept; `dir` is the first one that failed, `root` itself or one inside it. `failed`: the
 * scan failed as a whole.
 */
export const ScanFoldersSchema = z.discriminatedUnion('kind', [
  z.object({ kind: z.literal('read') }),
  z.object({ kind: z.literal('unread'), root: z.string(), dir: z.string() }),
  z.object({ kind: z.literal('failed') }),
])
export type ScanFolders = z.infer<typeof ScanFoldersSchema>

/**
 * What a scan asks beside the folders. `metadata`: a service that names the titles did not answer for one
 * that has no id yet, so a file of a followed title may not be known as its own.
 */
export const ScanSourceSchema = z.enum(['series', 'movies', 'metadata'])
export type ScanSource = z.infer<typeof ScanSourceSchema>

/** What a scan could read. */
export const ScanReadingSchema = z.object({
  folders: ScanFoldersSchema,
  /** Asked, and with no answer the scan could use. */
  unread: z.array(ScanSourceSchema).readonly(),
})
export type ScanReading = z.infer<typeof ScanReadingSchema>

/** One disk, named by the first folder of the library that is on it. */
export const LibraryDiskSchema = z.object({
  root: z.string(),
  freeBytes: z.number(),
  totalBytes: z.number(),
})
export type LibraryDisk = z.infer<typeof LibraryDiskSchema>

/** A problem as a message names it: a disk is one when it is nearly full. */
export const ToldProblemSchema = z.discriminatedUnion('kind', [
  ...LibraryProblemSchema.options,
  LibraryDiskSchema.extend({ kind: z.literal('disk') }),
])
export type ToldProblem = z.infer<typeof ToldProblemSchema>

const EMPTY_KEY = 'empty:'

/** What a problem is remembered by. */
export function problemKey(problem: ToldProblem): string {
  if (problem.kind === 'source') return `source:${problem.source}`
  if (problem.kind === 'disk') return `disk:${problem.root}`
  if (problem.why === 'empty') return `${EMPTY_KEY}${problem.root}`
  return `${problem.why === 'gone' ? 'gone' : 'folder'}:${problem.root}`
}

/** A folder that may have been emptied on purpose is told once, not every week. */
export function isToldOnce(key: string): boolean {
  return key.startsWith(EMPTY_KEY)
}
