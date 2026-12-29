/**
 * The models of this node on their way in: one download per model however many ask, one model at a
 * time, and an outcome that says why when it ends without the model.
 *
 * ## No half file is ever taken for a good one
 *
 * A file is fetched as `<name>.part`, checked against its pinned sha256, and only then given its
 * name. A restart in the middle therefore leaves a `.part` and no model, and the next preparation
 * removes it before it judges the room. A pinned file already under its name counts only at its
 * pinned size.
 *
 * ## The disk is never filled
 *
 * A download leaves `keepFreeOf` free: judged before it starts, when the server says how large the
 * file is, and again while it is written, because others write to the same disk.
 *
 * ## Never in a tight loop
 *
 * After a failure a USE of the model waits before it starts another download, longer each time. An
 * install somebody asked for, and the save of a profile, try at once. A file that is not the pinned
 * one waits for them however long: the same address would serve the same file. That is remembered
 * beside the file, so a restart does not fetch it again either.
 */
import { existsSync, readFileSync, statSync } from 'node:fs'
import { readdir, rename, rm, writeFile } from 'node:fs/promises'
import * as path from 'node:path'
import { downloadFile, isModelDownloadHttpError } from '@dominevo/server/system/addon-utils'
import type {
  AiBuildFit,
  AiEngineId,
  AiModelPreparation,
  AiNodeFacts,
  AiPreparationFailure,
  IScopedLogger,
  LlmDownloadProgress,
  ManagedModelRef,
} from '@dominevo/types'
import { keepFreeOf, planFit } from './build-fit.js'
import { ModelAdoption } from './model-adoption.js'
import { catalogPlanOfFile, type ModelPlan, type PlannedFile, planOf } from './model-plan.js'
import type { DiskSpace } from './node-facts.js'
import { orStop } from './or-stop.js'
import { fileSha256 as defaultFileSha256 } from './sha256.js'

const PART = '.part'
/** What `downloadFile` writes before it renames. */
const PART_SUFFIXES = [PART, `${PART}.downloading`]
/** Beside the file that was fetched and refused; its content is the sha256 that was pinned. */
const REJECTED = '.rejected'
const DISK_CHECK_EVERY_BYTES = 64 * 1024 * 1024
const FIRST_WAIT_MS = 60_000
const LONGEST_WAIT_MS = 60 * 60_000

export interface FetchFileOptions {
  readonly onProgress: (downloadedBytes: number, totalBytes: number) => void
  readonly signal: AbortSignal
  /**
   * Asked before the first byte is written (`written` 0) and again as the file grows. `total`: what
   * the server announced. A throw ends the download.
   */
  readonly beforeWrite: (written: number, total: number | null) => Promise<void>
}
/** Fetch one file whole to `dest`, or throw and leave nothing there. */
export type FetchFile = (url: string, dest: string, options: FetchFileOptions) => Promise<void>

export interface ModelPreparationsDeps {
  readonly nodeId: string
  readonly modelsDir: string
  readonly logger: IScopedLogger
  /** `signal`: nobody waits for it any more. */
  readonly ensureEngine: (engine: AiEngineId, signal: AbortSignal) => Promise<string>
  readonly facts: () => Promise<AiNodeFacts>
  /** The volume of the models now; `null` = it could not be read, which refuses nothing. */
  readonly disk: () => Promise<DiskSpace | null>
  readonly fetchFile?: FetchFile
  readonly fileSha256?: (filePath: string) => Promise<string>
  readonly now?: () => number
  readonly diskCheckEveryBytes?: number
}

interface Job {
  readonly plan: ModelPlan
  readonly controller: AbortController
  /** Settles when the fit is known: `null` = it is being fetched, else why it is not. */
  readonly admitted: Promise<AiModelPreparation | null>
  readonly done: Promise<AiModelPreparation>
}

interface JobProgress {
  readonly progress: number | null
  readonly download?: LlmDownloadProgress
}

interface Failure {
  /** What failed, so removing one of its files finds it. */
  readonly plan: ModelPlan
  readonly reason: AiPreparationFailure
  readonly message: string
  readonly count: number
  /** `null` = no use tries again. */
  readonly retryAt: number | null
}

/** A failure whose reason is known where it is thrown. */
class PreparationError extends Error {
  constructor(
    readonly reason: AiPreparationFailure,
    message: string,
  ) {
    super(message)
  }
}

const NOT_KNOWN_YET: JobProgress = { progress: null }
const MISSING: AiModelPreparation = { state: 'missing' }
const READY: AiModelPreparation = { state: 'ready' }

const defaultFetchFile: FetchFile = async (url, dest, { onProgress, signal, beforeWrite }) => {
  await downloadFile(url, dest, {
    onProgress,
    beforeWrite,
    fetchImpl: (input, init) => fetch(input, { ...init, signal }),
  })
}

function codeOf(err: unknown): string | undefined {
  if (!(err instanceof Error)) return undefined
  if ('code' in err && typeof err.code === 'string') return err.code
  return codeOf(err.cause)
}

function reasonOf(err: unknown): AiPreparationFailure {
  if (err instanceof PreparationError) return err.reason
  if (isModelDownloadHttpError(err)) return 'http'
  const code = codeOf(err)
  if (code === 'ENOSPC' || code === 'EDQUOT') return 'disk-full'
  // A refused, unresolved or cut connection: `fetch` throws a TypeError for each.
  if (
    err instanceof TypeError ||
    (code !== undefined && /^(ECONN|ENOTFOUND|EAI_|ETIMEDOUT|EPIPE|EHOST|ENET|UND_)/.test(code))
  ) {
    return 'network'
  }
  return 'error'
}

const messageOf = (err: unknown): string => (err instanceof Error ? err.message : String(err))

const gb = (bytes: number): string => `${(bytes / 1_000_000_000).toFixed(1)} GB`

export class ModelPreparations {
  private readonly jobs = new Map<string, Job>()
  private readonly progress = new Map<string, JobProgress>()
  private readonly failures = new Map<string, Failure>()
  /** One model at a time: two multi-GB downloads would fight for the same disk and line. */
  private tail: Promise<unknown> = Promise.resolve()
  /** The partial file being written now: every other one is a leftover. */
  private writing: string | null = null
  private readonly adoption: ModelAdoption

  constructor(private readonly deps: ModelPreparationsDeps) {
    const { nodeId, modelsDir, logger } = deps
    this.adoption = new ModelAdoption({
      nodeId,
      modelsDir,
      logger,
      sha256: (file) => this.sha256(file),
    })
  }

  /** How ready a model is now. Starts nothing. */
  state(ref: ManagedModelRef): AiModelPreparation {
    const plan = planOf(ref)
    if (plan === null) return this.unknownModel()
    if (plan.localPath !== undefined) return READY
    if (this.jobs.has(plan.modelId)) return this.preparing(plan.modelId)
    if (this.missingOf(plan).length === 0) return READY
    const failure = this.failures.get(plan.modelId)
    if (failure !== undefined) {
      return this.failed(failure)
    }
    const rejected = this.missingOf(plan).find((file) => this.wasRejected(file))
    if (rejected !== undefined) {
      return {
        state: 'failed',
        reason: 'checksum',
        message: `the file downloaded for ${rejected.filename} was not the pinned one`,
        retryAfterMs: null,
      }
    }
    if (this.hasLeftover(plan)) {
      return {
        state: 'failed',
        reason: 'interrupted',
        message: `the download of ${plan.modelId} was interrupted`,
        retryAfterMs: 0,
      }
    }
    return MISSING
  }

  /** Takes over the files of the model an earlier version kept under other names. */
  async adopt(ref: ManagedModelRef): Promise<void> {
    const plan = planOf(ref)
    if (plan !== null && !this.jobs.has(plan.modelId)) await this.adoptInto(plan)
  }

  /**
   * Somebody uses the model. A missing one starts its download, unless one failed a moment ago, and
   * the answer comes at once: it never waits for the files.
   */
  async forUse(ref: ManagedModelRef): Promise<AiModelPreparation> {
    const plan = planOf(ref)
    if (plan === null) return this.unknownModel()
    await this.adopt(ref)
    const now = this.state(ref)
    if (now.state === 'ready' || now.state === 'preparing' || now.state === 'refused') return now
    if (now.state === 'failed' && now.retryAfterMs !== 0) return now
    // A fit that could not be read ends the job, which keeps why.
    const refused = await this.start(plan, false).admitted.catch(() => null)
    return refused ?? this.state(ref)
  }

  /** Fetch the model and its engine and wait for the outcome. Joins a download already running. */
  async install(ref: ManagedModelRef, verifyExisting = false): Promise<AiModelPreparation> {
    const plan = planOf(ref)
    if (plan === null) return this.unknownModel()
    return this.start(plan, verifyExisting).done
  }

  /** What is being fetched now, for the status of the node. */
  current(): JobProgress | null {
    const running = [...this.progress.values()]
    return running.find(({ download }) => download !== undefined) ?? running[0] ?? null
  }

  /** The last failure still standing, for the status of the node. */
  lastFailure(): string | undefined {
    return [...this.failures.values()].at(-1)?.message
  }

  /** Remove a file, with everything of the built-in model it belongs to, and stop fetching it. */
  async remove(file: string): Promise<void> {
    const name = path.basename(file)
    const running = [...this.jobs.values()].filter(({ plan }) =>
      plan.files.some(({ filename }) => filename === name),
    )
    for (const job of running) job.controller.abort()
    await Promise.all(running.map(({ done }) => done))
    const failed = [...this.failures.values()].flatMap(({ plan }) =>
      plan.files.some(({ filename }) => filename === name) ? [plan] : [],
    )
    const known = catalogPlanOfFile(name) ?? running[0]?.plan ?? failed[0]
    const names = new Set([name, ...(known?.files.map(({ filename }) => filename) ?? [])])
    for (const each of names) {
      await rm(this.pathOf(each), { force: true })
      await this.dropParts(each)
      await rm(this.rejectedPathOf(each), { force: true })
    }
    for (const { modelId } of failed) this.failures.delete(modelId)
    this.deps.logger.info('model removed from the node', {
      meta: { nodeId: this.deps.nodeId, files: [...names], stopped: running.length > 0 },
    })
  }

  private unknownModel(): AiModelPreparation {
    return { state: 'failed', reason: 'error', message: 'unknown model reference', retryAfterMs: 0 }
  }

  private preparing(modelId: string): AiModelPreparation {
    return { state: 'preparing', ...(this.progress.get(modelId) ?? NOT_KNOWN_YET) }
  }

  private start(plan: ModelPlan, verifyExisting: boolean): Job {
    const running = this.jobs.get(plan.modelId)
    if (running !== undefined) return running
    const controller = new AbortController()
    this.progress.set(plan.modelId, NOT_KNOWN_YET)
    const admitted = this.admit(plan)
    const turn = this.tail
    const done = this.run(plan, controller.signal, admitted, turn, verifyExisting).finally(() => {
      this.jobs.delete(plan.modelId)
      this.progress.delete(plan.modelId)
    })
    this.tail = Promise.all([turn, done])
    const job: Job = { plan, controller, admitted, done }
    this.jobs.set(plan.modelId, job)
    return job
  }

  /** Never rejects, and ends at once when the model is removed, whatever it was waiting for. */
  private async run(
    plan: ModelPlan,
    signal: AbortSignal,
    admitted: Promise<AiModelPreparation | null>,
    turn: Promise<unknown>,
    verifyExisting: boolean,
  ): Promise<AiModelPreparation> {
    const { logger, nodeId } = this.deps
    const meta = { nodeId, modelId: plan.modelId }
    const startedAt = this.now()
    try {
      const refused = await orStop(signal, admitted)
      if (refused !== null) return refused
      await orStop(signal, turn)
      // The disk and the memory were judged before the models ahead of this one took theirs.
      const refusedNow = await orStop(signal, this.admit(plan))
      if (refusedNow !== null) return refusedNow
      logger.info('model preparation started', {
        meta: { ...meta, files: this.missingOf(plan).map(({ filename }) => filename) },
      })
      await this.ensureEngine(plan.engine, signal)
      await this.fetchMissing(plan, signal, verifyExisting)
      this.failures.delete(plan.modelId)
      logger.info('model ready', { meta: { ...meta, elapsedMs: this.now() - startedAt } })
      return READY
    } catch (err) {
      if (signal.aborted) {
        logger.info('model preparation stopped: the model was removed', { meta })
        return MISSING
      }
      const failure = this.noteFailure(plan, err)
      logger.error('model preparation failed', {
        meta: { ...meta, reason: failure.reason, attempt: failure.count, error: failure.message },
      })
      return this.failed(failure)
    }
  }

  private failed({ reason, message, retryAt }: Failure): AiModelPreparation {
    const retryAfterMs = retryAt === null ? null : Math.max(0, retryAt - this.now())
    return { state: 'failed', reason, message, retryAfterMs }
  }

  /** `null` = go on. A model whose files are all here is never judged again. */
  private async admit(plan: ModelPlan): Promise<AiModelPreparation | null> {
    await this.adoptInto(plan)
    const missing = this.missingOf(plan)
    if (missing.length === 0) return null
    await this.dropLeftovers()
    const fit = planFit(plan, await this.deps.facts(), missing)
    if (fit.fits) return null
    const message = refusalOf(plan.modelId, this.deps.nodeId, fit)
    this.deps.logger.warn('model not fetched: it does not fit this node', {
      meta: { nodeId: this.deps.nodeId, modelId: plan.modelId, reason: fit.reason, message },
    })
    return { state: 'refused', ...sizesOf(fit), reason: fit.reason, message }
  }

  private async adoptInto(plan: ModelPlan): Promise<void> {
    const missing = this.missingOf(plan)
    if (missing.length > 0) await this.adoption.adopt(plan, missing)
  }

  /** What a crash left of any model takes room nobody will use. */
  private async dropLeftovers(): Promise<void> {
    const names = await readdir(this.deps.modelsDir).catch((): string[] => [])
    const leftovers = names.filter(
      (name) =>
        PART_SUFFIXES.some((suffix) => name.endsWith(suffix)) &&
        (this.writing === null || !name.startsWith(this.writing)),
    )
    if (leftovers.length === 0) return
    for (const name of leftovers) await rm(this.pathOf(name), { force: true })
    this.deps.logger.info('what interrupted downloads left was removed', {
      meta: { nodeId: this.deps.nodeId, files: leftovers },
    })
  }

  private async ensureEngine(engine: AiEngineId, signal: AbortSignal): Promise<void> {
    try {
      await orStop(signal, this.deps.ensureEngine(engine, signal))
    } catch (err) {
      throw new PreparationError('engine', messageOf(err))
    }
  }

  private async fetchMissing(
    plan: ModelPlan,
    signal: AbortSignal,
    verifyExisting: boolean,
  ): Promise<void> {
    if (verifyExisting) await orStop(signal, this.dropBadFiles(plan))
    const missing = this.missingOf(plan)
    const known = missing.every(({ sizeBytes }) => sizeBytes !== null)
    const total = known ? missing.reduce((sum, f) => sum + (f.sizeBytes ?? 0), 0) : undefined
    let carried = 0
    for (const [index, file] of missing.entries()) {
      signal.throwIfAborted()
      const at = { file: file.filename, fileIndex: index + 1, fileCount: missing.length }
      const note = this.reporter(plan.modelId, at)
      const part = `${this.pathOf(file.filename)}${PART}`
      note(carried, total)
      await rm(this.rejectedPathOf(file.filename), { force: true })
      this.writing = path.basename(part)
      try {
        await (this.deps.fetchFile ?? defaultFetchFile)(file.url, part, {
          signal,
          beforeWrite: this.diskGuard(file),
          onProgress: (bytes, contentLength) =>
            note(
              carried + bytes,
              total ?? (missing.length === 1 && contentLength > 0 ? contentLength : undefined),
            ),
        })
        await orStop(signal, this.checkPart(plan.modelId, file, part, at))
      } finally {
        this.writing = null
      }
      carried += statSync(part).size
      await rename(part, this.pathOf(file.filename))
    }
  }

  /** Ends a download that would leave less than `keepFreeOf` on the volume. */
  private diskGuard({ filename, sizeBytes }: PlannedFile): FetchFileOptions['beforeWrite'] {
    const every = this.deps.diskCheckEveryBytes ?? DISK_CHECK_EVERY_BYTES
    let nextCheck = 0
    return async (written, announced) => {
      if (written < nextCheck) return
      nextCheck = written + every
      const disk = await this.deps.disk()
      if (disk === null) return
      const total = announced ?? sizeBytes
      const remaining = total === null ? 0 : Math.max(0, total - written)
      const keepFree = keepFreeOf(disk.totalBytes)
      if (remaining + keepFree <= disk.freeBytes) return
      const room = roomOf(remaining, keepFree, disk.freeBytes)
      throw new PreparationError(
        'disk-full',
        `no room for ${filename} on node ${this.deps.nodeId}: ${room}`,
      )
    }
  }

  private async checkPart(
    modelId: string,
    file: PlannedFile,
    part: string,
    at: Pick<LlmDownloadProgress, 'file' | 'fileIndex' | 'fileCount'>,
  ): Promise<void> {
    if (file.sha256 === null) return
    // Minutes on a large file: said, because a bar standing at 100 % looks like a hang.
    this.progress.set(modelId, {
      progress: null,
      download: { phase: 'verifying', ...at, downloadedBytes: 0 },
    })
    const digest = await this.sha256(part)
    if (digest === file.sha256) return
    await rm(part, { force: true })
    await this.noteRejected(file.filename, file.sha256)
    throw new PreparationError(
      'checksum',
      `sha256 mismatch for ${file.filename}: expected ${file.sha256}, got ${digest}`,
    )
  }

  /** A pinned file under its final name that is not what was pinned is not the model. */
  private async dropBadFiles(plan: ModelPlan): Promise<void> {
    for (const file of plan.files) {
      if (file.sha256 === null || !this.isInstalled(file)) continue
      if ((await this.sha256(this.pathOf(file.filename))) === file.sha256) continue
      this.deps.logger.error('a model file on the node is not the pinned one; dropped', {
        meta: { nodeId: this.deps.nodeId, modelId: plan.modelId, file: file.filename },
      })
      await rm(this.pathOf(file.filename), { force: true })
    }
  }

  /** Keeps the progress of a job, and one log line per 10 %. */
  private reporter(
    modelId: string,
    at: Pick<LlmDownloadProgress, 'file' | 'fileIndex' | 'fileCount'>,
  ): (downloadedBytes: number, totalBytes: number | undefined) => void {
    let lastDecile = -1
    return (downloadedBytes, totalBytes) => {
      const progress =
        totalBytes !== undefined && totalBytes > 0
          ? Math.min(1, downloadedBytes / totalBytes)
          : null
      this.progress.set(modelId, {
        progress,
        download: {
          phase: 'downloading',
          ...at,
          downloadedBytes,
          ...(totalBytes !== undefined ? { totalBytes } : {}),
        },
      })
      const decile = progress === null ? -1 : Math.floor(progress * 10)
      if (decile <= lastDecile) return
      lastDecile = decile
      this.deps.logger.info('model download progress', {
        meta: {
          nodeId: this.deps.nodeId,
          modelId,
          ...at,
          downloaded: gb(downloadedBytes),
          ...(totalBytes !== undefined ? { total: gb(totalBytes) } : {}),
        },
      })
    }
  }

  private rejectedPathOf(filename: string): string {
    return `${this.pathOf(filename)}${REJECTED}`
  }

  private async noteRejected(filename: string, sha256: string): Promise<void> {
    try {
      await writeFile(this.rejectedPathOf(filename), sha256)
    } catch (err) {
      this.deps.logger.warn('a refused download could not be noted; a restart may repeat it', {
        meta: { nodeId: this.deps.nodeId, file: filename, error: messageOf(err) },
      })
    }
  }

  /** Whether the file was fetched and was not the one pinned NOW: a new pin is worth a new try. */
  private wasRejected({ filename, sha256 }: PlannedFile): boolean {
    const note = this.rejectedPathOf(filename)
    return sha256 !== null && existsSync(note) && readFileSync(note, 'utf8') === sha256
  }

  private noteFailure(plan: ModelPlan, err: unknown): Failure {
    const { modelId } = plan
    const count = (this.failures.get(modelId)?.count ?? 0) + 1
    const wait = Math.min(FIRST_WAIT_MS * 2 ** (count - 1), LONGEST_WAIT_MS)
    const reason = reasonOf(err)
    const failure: Failure = {
      plan,
      reason,
      message: messageOf(err),
      count,
      retryAt: reason === 'checksum' ? null : this.now() + wait,
    }
    this.failures.delete(modelId)
    this.failures.set(modelId, failure)
    return failure
  }

  private missingOf(plan: ModelPlan): readonly PlannedFile[] {
    return plan.files.filter((file) => !this.isInstalled(file))
  }

  private isInstalled({ filename, sizeBytes, sha256 }: PlannedFile): boolean {
    const size = statSync(this.pathOf(filename), { throwIfNoEntry: false })?.size ?? 0
    if (size === 0) return false
    return sha256 === null || sizeBytes === null || size === sizeBytes
  }

  private hasLeftover(plan: ModelPlan): boolean {
    return plan.files.some(({ filename }) =>
      PART_SUFFIXES.some((suffix) => existsSync(`${this.pathOf(filename)}${suffix}`)),
    )
  }

  private async dropParts(filename: string): Promise<void> {
    for (const suffix of PART_SUFFIXES) {
      await rm(`${this.pathOf(filename)}${suffix}`, { force: true })
    }
  }

  private pathOf(filename: string): string {
    return path.join(this.deps.modelsDir, filename)
  }

  private sha256(filePath: string): Promise<string> {
    return (this.deps.fileSha256 ?? defaultFileSha256)(filePath)
  }

  private now(): number {
    return (this.deps.now ?? Date.now)()
  }
}

type Refusal = Extract<AiBuildFit, { fits: false }>

function sizesOf({
  needBytes,
  keepFreeBytes,
  haveBytes,
}: Refusal): Pick<Refusal, 'needBytes' | 'keepFreeBytes' | 'haveBytes'> {
  return {
    ...(needBytes !== undefined ? { needBytes } : {}),
    ...(keepFreeBytes !== undefined ? { keepFreeBytes } : {}),
    ...(haveBytes !== undefined ? { haveBytes } : {}),
  }
}

const roomOf = (missing: number, keepFree: number, free: number): string =>
  `${gb(missing)} to fetch, ${gb(keepFree)} kept free, ${gb(free)} available`

function refusalOf(modelId: string, nodeId: string, fit: Refusal): string {
  const sizes = `${gb(fit.needBytes ?? 0)} needed, ${gb(fit.haveBytes ?? 0)} available`
  switch (fit.reason) {
    case 'platform':
    case 'accelerator':
      return `model ${modelId} has no build for node ${nodeId}`
    case 'engine':
      return `node ${nodeId} has no engine that runs model ${modelId}`
    case 'memory':
      return `model ${modelId} does not fit the memory of node ${nodeId}: ${sizes}`
    case 'disk':
      return `model ${modelId} does not fit the disk of node ${nodeId}: ${roomOf(
        fit.needBytes ?? 0,
        fit.keepFreeBytes ?? 0,
        fit.haveBytes ?? 0,
      )}`
  }
}
