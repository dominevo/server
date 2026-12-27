/** What can be wrong with the library, as it is told and as it is kept. */
import { z } from 'zod'

export const LibraryProblemSchema = z.discriminatedUnion('kind', [
  z.object({ kind: z.literal('source'), source: z.enum(['series', 'movies']) }),
  /** `empty`: it had something in it on another disk, as when a disk is not mounted any more. */
  z.object({ kind: z.literal('folder'), root: z.string(), why: z.enum(['unreadable', 'empty']) }),
])
export type LibraryProblem = z.infer<typeof LibraryProblemSchema>

/** Why what the library lacks is not known: `unscanned`: the folder is back, and no scan has read it since. */
export const TitlesBlockSchema = z.object({
  root: z.string(),
  why: z.enum(['unreadable', 'empty', 'unscanned']),
})
export type TitlesBlock = z.infer<typeof TitlesBlockSchema>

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
  return problem.why === 'empty' ? `${EMPTY_KEY}${problem.root}` : `folder:${problem.root}`
}

/** An empty folder may have been emptied on purpose: it is told once, not every week. */
export function isToldOnce(key: string): boolean {
  return key.startsWith(EMPTY_KEY)
}
