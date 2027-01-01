/**
 * Make the files of one job, from the checks before to the names they take at the end. Whatever
 * fails, nothing half-made is left behind.
 */
import { readFile, rename, rm, stat, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import {
  type IScopedLogger,
  type MediaConversionSource,
  type MediaOfflineFailure,
  mediaRenditionBytes,
  type OfflineCopyJob,
  toWebVtt,
} from '@dominevo/types'
import { type DiskSpace, diskRefusalOf } from '../disk-budget.js'
import { type JobRecord, jobFolder, PART, subtitleFile, VIDEO_FILE } from './job-files.js'
import type { Maker, Making } from './maker.js'

/** Everything offline copies may have on the disk at once, apart from the streams. */
export const OFFLINE_LIMIT_BYTES = 50 * 1024 ** 3

export interface RunJobDeps {
  readonly dir: string
  readonly source: (input: {
    readonly itemId: string
    readonly userId: string
  }) => Promise<MediaConversionSource>
  readonly make: Maker
  readonly space: (dir: string) => Promise<DiskSpace | null>
  readonly logger: IScopedLogger
  readonly limitBytes?: number
}

export type JobResult =
  | { readonly kind: 'ready'; readonly made: JobRecord['made'] }
  | { readonly kind: 'failed'; readonly reason: MediaOfflineFailure }
  /** Not judged now: it waits and is tried again. */
  | { readonly kind: 'later' }
  | { readonly kind: 'cancelled' }

export interface RunningJob {
  /** `null` while nothing is being read yet. */
  readonly making: () => Making | null
  readonly cancel: () => void
  readonly result: Promise<JobResult>
}

const failed = (reason: MediaOfflineFailure): JobResult => ({ kind: 'failed', reason })

export function runJob(
  deps: RunJobDeps,
  record: JobRecord,
  usedBytes: number,
  holders: () => readonly string[],
): RunningJob {
  let making: Making | null = null
  let cancelled = false
  const tags = { itemId: record.itemId, copyId: record.jobId }
  const { plan } = record
  const folder = jobFolder(deps.dir, record.jobId)

  /** The film now, when someone who holds the copy may have it and it did not change. */
  const film = async (): Promise<{ readonly path: string } | JobResult> => {
    let refusal: MediaOfflineFailure = 'source-gone'
    for (const userId of holders()) {
      let source: MediaConversionSource
      try {
        source = await deps.source({ itemId: record.itemId, userId })
      } catch (error) {
        deps.logger.info('offline copy waits: the library does not answer', {
          tags,
          // The code alone: the words of a disk carry the full path.
          meta: { code: error instanceof Error ? error.name : 'unknown' },
        })
        return { kind: 'later' }
      }
      if (source.state === 'visible')
        return source.size === plan.size && source.mtimeMs === plan.mtimeMs
          ? { path: source.path }
          : failed('source-changed')
      if (source.state === 'hidden') refusal = 'not-allowed'
    }
    return failed(refusal)
  }

  const roomFor = async (): Promise<MediaOfflineFailure | null> => {
    if (plan.video === null) return null
    const limitBytes = deps.limitBytes ?? OFFLINE_LIMIT_BYTES
    const { rendition } = plan.video
    // A smaller picture takes at most what its rendition says, with every sound track the copy
    // keeps; of unknown length, the film's size.
    const expectedBytes =
      rendition === undefined || plan.durationSec === null
        ? plan.size
        : Math.min(
            plan.size,
            mediaRenditionBytes(rendition, plan.durationSec, plan.video.audio.length),
          )
    if (expectedBytes > limitBytes) return 'too-large'
    const question = { usedBytes, expectedBytes, space: await deps.space(folder) }
    return diskRefusalOf(question, limitBytes)
  }

  const run = async (): Promise<JobResult> => {
    const before = await film()
    if ('kind' in before) return before
    const full = await roomFor()
    if (full !== null) return failed(full)
    if (cancelled) return { kind: 'cancelled' }

    const raw = plan.subtitles.map((track) => ({
      ...track,
      outputPath: join(folder, `raw-${String(track.stream)}.${track.format}${PART}`),
    }))
    const video = join(folder, `${VIDEO_FILE}${PART}`)
    const job: OfflineCopyJob = {
      path: before.path,
      video: plan.video === null ? null : { ...plan.video, outputPath: video },
      subtitles: raw,
    }
    making = deps.make(job)
    const outcome = await making.done
    if (cancelled) return { kind: 'cancelled' }
    if (!outcome.ok) {
      deps.logger.warn('offline copy could not be made', {
        tags,
        meta: { exitCode: outcome.exitCode, said: outcome.words },
      })
      return failed(outcome.words.includes('No space left') ? 'disk-full' : 'converter-failed')
    }
    // A film replaced while it was read gives files of neither.
    const after = await film()
    if ('kind' in after) return after

    const names: string[] = []
    for (const track of raw) {
      const name = subtitleFile(track.stream)
      const text = toWebVtt(await readFile(track.outputPath, 'utf8'), track.format)
      await writeFile(join(folder, name), text)
      await rm(track.outputPath)
      names.push(name)
    }
    if (plan.video !== null) {
      await rename(video, join(folder, VIDEO_FILE))
      names.unshift(VIDEO_FILE)
    }
    const made = await Promise.all(
      names.map(async (name) => ({ name, size: (await stat(join(folder, name))).size })),
    )
    return { kind: 'ready', made }
  }

  return {
    making: () => making,
    cancel: () => {
      cancelled = true
      making?.kill()
    },
    result: run().catch((error: unknown): JobResult => {
      making?.kill()
      const code = error instanceof Error && 'code' in error ? String(error.code) : 'unknown'
      deps.logger.warn('offline copy could not be made', { tags, meta: { code } })
      return failed(code === 'ENOSPC' ? 'disk-full' : 'converter-failed')
    }),
  }
}
