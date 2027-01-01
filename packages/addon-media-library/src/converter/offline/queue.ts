/**
 * The offline copies of this node: one at a time, kept across a restart, and held while a film is
 * being watched or the cameras' detection is slow.
 */
import { join } from 'node:path'
import { setTimeout as sleep } from 'node:timers/promises'
import { type IMediaTranscodeProvider, type MediaOfflineJob } from '@dominevo/types'
import {
  dropJob,
  dropOutputs,
  type JobRecord,
  jobFolder,
  loadJobs,
  saveJob,
  subtitleFile,
  VIDEO_FILE,
} from './job-files.js'
import { type RunJobDeps, type RunningJob, runJob, type JobResult } from './run-job.js'

export const QUEUE_TICK_MS = 1_000
/** A ready job nobody removed goes after this: the library removes it long before. */
export const FORGOTTEN_MS = 7 * 24 * 60 * 60_000
/** Progress is announced when it moved this much. */
const PERCENT_STEP = 5
/** A job that could not be judged is tried again after this. */
const RETRY_MS = 30_000
const SHUTDOWN_WAIT_MS = 1_000

export interface QueueDeps extends RunJobDeps {
  /** Whether conversion is switched on: off, no new file is made. */
  readonly enabled: () => boolean
  /** A film is being watched, or the cameras' detection is slow. */
  readonly mustWait: () => boolean
  readonly announce: (jobId: string) => void
  readonly now: () => number
}

interface Active {
  readonly jobId: string
  readonly run: RunningJob
  readonly done: Promise<void>
  announced: number
}

type MakeInput = Parameters<IMediaTranscodeProvider['makeOffline']>[0]
type MakeResult = Awaited<ReturnType<IMediaTranscodeProvider['makeOffline']>>

export class OfflineQueue {
  private readonly jobs = new Map<string, JobRecord>()
  private readonly retryAt = new Map<string, number>()
  private active: Active | null = null
  private timer: NodeJS.Timeout | null = null
  private down = false
  private starting: Promise<void> | null = null

  constructor(private readonly deps: QueueDeps) {}

  /** Reads what the last run left, once; a failed read is tried again at the next call. */
  start(): Promise<void> {
    if (this.timer !== null || this.down) return Promise.resolve()
    this.starting ??= this.load().finally(() => {
      this.starting = null
    })
    return this.starting
  }

  private async load(): Promise<void> {
    for (const record of await loadJobs(this.deps.dir, this.deps.logger))
      this.jobs.set(record.jobId, record)
    this.timer = setInterval(() => void this.tick(), QUEUE_TICK_MS)
    this.timer.unref()
  }

  /** Whether a child is reading a film now. */
  get working(): boolean {
    const making = this.active?.run.making()
    return making !== undefined && making !== null && !making.held
  }

  async make(input: MakeInput): Promise<MakeResult> {
    const held = this.jobs.get(input.jobId)
    if (held !== undefined && held.status !== 'failed') {
      // The library says who holds it now: they are who the source is asked about.
      if (held.userIds.join() !== input.userIds.join())
        await this.put({ ...held, userIds: input.userIds })
      return { ok: true }
    }
    if (!this.deps.enabled()) return { ok: false, reason: 'conversion-off' }
    await this.put({
      ...input,
      queuedAt: this.deps.now(),
      status: 'waiting',
      reason: null,
      readyAt: null,
      made: [],
    })
    this.retryAt.delete(input.jobId)
    this.deps.logger.info('offline copy queued', {
      tags: { itemId: input.itemId, copyId: input.jobId },
      meta: { video: input.plan.video !== null, subtitles: input.plan.subtitles.length },
    })
    this.deps.announce(input.jobId)
    return { ok: true }
  }

  states(jobIds: readonly string[]): MediaOfflineJob[] {
    return jobIds.flatMap((jobId) => {
      const record = this.jobs.get(jobId)
      return record === undefined ? [] : [this.stateOf(record)]
    })
  }

  async remove(jobId: string): Promise<boolean> {
    const record = this.jobs.get(jobId)
    if (record === undefined) return false
    this.jobs.delete(jobId)
    this.retryAt.delete(jobId)
    if (this.active?.jobId === jobId) {
      this.active.run.cancel()
      await this.active.done
    }
    await dropJob(this.deps.dir, jobId)
    return true
  }

  /** Hold or let go the running job, drop the forgotten ones, start the next. */
  async tick(): Promise<void> {
    if (this.down) return
    const wait = this.deps.mustWait()
    const active = this.active
    if (active !== null) {
      const making = active.run.making()
      if (making !== null) {
        if (wait) making.hold()
        else making.release()
      }
      const percent = this.percentOf(active.jobId)
      if (percent !== null && percent - active.announced >= PERCENT_STEP) {
        active.announced = percent
        this.deps.announce(active.jobId)
      }
      return
    }
    const now = this.deps.now()
    for (const record of [...this.jobs.values()])
      if (record.readyAt !== null && now - record.readyAt >= FORGOTTEN_MS)
        await this.remove(record.jobId)
    if (wait || this.active !== null) return
    const [next] = [...this.jobs.values()]
      .filter((job) => job.status === 'waiting' && (this.retryAt.get(job.jobId) ?? 0) <= now)
      .toSorted((a, b) => a.queuedAt - b.queuedAt)
    if (next !== undefined) this.begin(next)
  }

  async shutdown(): Promise<void> {
    this.down = true
    if (this.timer !== null) clearInterval(this.timer)
    this.timer = null
    this.active?.run.cancel()
    // A child stuck on a disk cannot be killed: the next start deletes what it leaves.
    await Promise.race([this.active?.done, sleep(SHUTDOWN_WAIT_MS, undefined, { ref: false })])
  }

  // ── internals ──────────────────────────────────────────────────────────

  private begin(record: JobRecord): void {
    const usedBytes = [...this.jobs.values()]
      .flatMap((job) => job.made)
      .reduce((sum, file) => sum + file.size, 0)
    const holders = (): readonly string[] => this.jobs.get(record.jobId)?.userIds ?? record.userIds
    const run = runJob(this.deps, record, usedBytes, holders)
    const done = run.result
      .then((result) => this.finish(record.jobId, result))
      .catch((error: unknown) => {
        this.deps.logger.warn('offline copy state could not be kept', {
          tags: { itemId: record.itemId, copyId: record.jobId },
          meta: { code: error instanceof Error && 'code' in error ? error.code : 'unknown' },
        })
      })
      .finally(() => {
        this.active = null
      })
    this.active = { jobId: record.jobId, run, done, announced: 0 }
    this.deps.announce(record.jobId)
  }

  private async finish(jobId: string, result: JobResult): Promise<void> {
    const record = this.jobs.get(jobId)
    // Removed, or the addon is ending: the next start finds it waiting.
    if (record === undefined || result.kind === 'cancelled') return
    if (result.kind === 'later') {
      this.retryAt.set(jobId, this.deps.now() + RETRY_MS)
      return
    }
    const tags = { itemId: record.itemId, copyId: jobId }
    if (result.kind === 'failed') {
      await dropOutputs(this.deps.dir, jobId)
      // Removed while its files were deleted: writing it down would bring it back.
      const current = this.jobs.get(jobId)
      if (current === undefined) return
      await this.put({ ...current, status: 'failed', reason: result.reason, made: [] })
      this.deps.logger.info('offline copy failed', { tags, meta: { reason: result.reason } })
    } else {
      await this.put({
        ...record,
        status: 'ready',
        readyAt: this.deps.now(),
        made: result.made,
      })
      this.deps.logger.info('offline copy ready', { tags, meta: { files: result.made.length } })
    }
    this.deps.announce(jobId)
  }

  private async put(record: JobRecord): Promise<void> {
    this.jobs.set(record.jobId, record)
    await saveJob(this.deps.dir, record)
  }

  private percentOf(jobId: string): number | null {
    if (this.active?.jobId !== jobId) return null
    const record = this.jobs.get(jobId)
    const readSec = this.active.run.making()?.readSec ?? null
    const total = record?.plan.video === null ? null : (record?.plan.durationSec ?? null)
    if (readSec === null || total === null) return null
    return Math.min(99, Math.max(0, Math.round((readSec / total) * 100)))
  }

  private stateOf(record: JobRecord): MediaOfflineJob {
    const ready = record.status === 'ready'
    const running = this.active?.jobId === record.jobId && this.working
    const folder = jobFolder(this.deps.dir, record.jobId)
    const video = record.made.find((file) => file.name === VIDEO_FILE)
    return {
      jobId: record.jobId,
      state: running ? 'preparing' : record.status,
      percent: running ? this.percentOf(record.jobId) : null,
      reason: record.reason,
      readyAt: record.readyAt,
      video:
        ready && video !== undefined ? { path: join(folder, VIDEO_FILE), size: video.size } : null,
      subtitles: ready
        ? record.plan.subtitles.map(({ stream }) => ({
            stream,
            path: join(folder, subtitleFile(stream)),
          }))
        : [],
    }
  }
}
