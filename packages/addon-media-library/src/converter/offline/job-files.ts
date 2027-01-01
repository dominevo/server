/**
 * One folder per offline job: `job.json` and what was made. A file being written ends in `.part`,
 * and takes its name only when the whole job is done: a half-made one is never taken for ready.
 */
import { randomBytes } from 'node:crypto'
import { mkdir, readdir, readFile, rename, rm, stat, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import {
  type IScopedLogger,
  MediaOfflineCopyIdSchema,
  MediaOfflineFailureSchema,
  MediaOfflinePlanSchema,
} from '@dominevo/types'
import { z } from 'zod'

const SPEC_FILE = 'job.json'
export const PART = '.part'
export const VIDEO_FILE = 'video.mp4'
export const subtitleFile = (stream: number): string => `subtitle-${String(stream)}.vtt`

export const JobRecordSchema = z.object({
  jobId: MediaOfflineCopyIdSchema,
  itemId: z.string(),
  /** Everyone who holds the copy. */
  userIds: z.array(z.string()),
  plan: MediaOfflinePlanSchema,
  queuedAt: z.number().int(),
  status: z.enum(['waiting', 'ready', 'failed']),
  reason: MediaOfflineFailureSchema.nullable(),
  readyAt: z.number().int().nullable(),
  /** The made files and their sizes, once ready. */
  made: z.array(z.object({ name: z.string(), size: z.number().int().nonnegative() })),
})
export type JobRecord = z.infer<typeof JobRecordSchema>

export const jobFolder = (dir: string, jobId: string): string => join(dir, jobId)

export async function saveJob(dir: string, record: JobRecord): Promise<void> {
  const folder = jobFolder(dir, record.jobId)
  await mkdir(folder, { recursive: true })
  const target = join(folder, SPEC_FILE)
  // Its own name: two saves of one job at once do not take each other's file.
  const part = `${target}.${randomBytes(4).toString('hex')}${PART}`
  await writeFile(part, JSON.stringify(record))
  await rename(part, target)
}

export async function dropJob(dir: string, jobId: string): Promise<void> {
  await rm(jobFolder(dir, jobId), { recursive: true, force: true })
}

/** Delete everything of a job but its record. */
export async function dropOutputs(dir: string, jobId: string): Promise<void> {
  const folder = jobFolder(dir, jobId)
  for (const name of await readdir(folder))
    if (name !== SPEC_FILE) await rm(join(folder, name), { recursive: true, force: true })
}

const sizeOf = async (path: string): Promise<number | null> =>
  stat(path).then(
    (found) => found.size,
    () => null,
  )

/** A ready job whose files are not all there, at their size, waits again. */
async function checked(dir: string, record: JobRecord): Promise<JobRecord> {
  if (record.status === 'failed') return record
  if (record.status === 'ready') {
    const whole = await Promise.all(
      record.made.map(
        async (file) => (await sizeOf(join(jobFolder(dir, record.jobId), file.name))) === file.size,
      ),
    )
    if (whole.every(Boolean)) return record
  }
  await dropOutputs(dir, record.jobId)
  return { ...record, status: 'waiting', readyAt: null, made: [] }
}

const codeOfDisk = (error: unknown): string =>
  error instanceof Error && 'code' in error ? String(error.code) : 'unknown'

/** The text of a record; `''` where there is none. It throws when one is there and cannot be read. */
const specText = (path: string): Promise<string> =>
  readFile(path, 'utf8').catch((error: unknown) => {
    if (['ENOENT', 'ENOTDIR'].includes(codeOfDisk(error))) return ''
    throw error
  })

/**
 * The jobs of the last run. A folder that says nothing readable is deleted; one that cannot be read
 * is left where it is, and said.
 */
export async function loadJobs(dir: string, logger: IScopedLogger): Promise<readonly JobRecord[]> {
  await mkdir(dir, { recursive: true })
  const found: JobRecord[] = []
  for (const name of await readdir(dir)) {
    try {
      const text = await specText(join(dir, name, SPEC_FILE))
      const record = JobRecordSchema.safeParse(parseJson(text)).data
      if (record === undefined || record.jobId !== name) {
        await rm(join(dir, name), { recursive: true, force: true })
        continue
      }
      found.push(await checked(dir, record))
    } catch (error) {
      logger.warn('an offline job folder is skipped: it cannot be read', {
        tags: { copyId: name },
        meta: { code: codeOfDisk(error) },
      })
    }
  }
  return found
}

function parseJson(text: string): unknown {
  try {
    const value: unknown = JSON.parse(text)
    return value
  } catch {
    return null
  }
}
