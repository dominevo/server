/**
 * One folder per offline job: `job.json` and what was made. A file being written ends in `.part`,
 * and takes its name only when the whole job is done: a half-made one is never taken for ready.
 */
import { mkdir, readdir, readFile, rename, rm, stat, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import {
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
  userId: z.string(),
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
  await writeFile(`${target}${PART}`, JSON.stringify(record))
  await rename(`${target}${PART}`, target)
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

/** The jobs of the last run; a folder that says nothing readable is deleted. */
export async function loadJobs(dir: string): Promise<readonly JobRecord[]> {
  await mkdir(dir, { recursive: true })
  const found: JobRecord[] = []
  for (const name of await readdir(dir)) {
    const record = await readFile(join(dir, name, SPEC_FILE), 'utf8').then(
      (text): JobRecord | null => JobRecordSchema.safeParse(parseJson(text)).data ?? null,
      () => null,
    )
    if (record === null || record.jobId !== name) {
      await rm(join(dir, name), { recursive: true, force: true })
      continue
    }
    found.push(await checked(dir, record))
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
