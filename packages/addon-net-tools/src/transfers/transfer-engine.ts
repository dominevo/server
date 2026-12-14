/**
 * The transfer engine (planning#1182): jobs and their items, the scheduler that gives the hub's
 * byte lanes out round-robin, and the six cap methods. State lives in `ctx.records`, written on
 * transitions only; the byte counters of a running copy live in memory and are merged into every
 * `listTransfers` answer. Nothing resumes by itself after a restart: a copy that was in flight is
 * `interrupted` and waits for `retryFailed`.
 */
import { randomUUID } from 'node:crypto'
import type {
  IScopedLogger,
  NetTransferDoneResult,
  NetTransferItemFailure,
  NetTransferJob,
  NetTransferListResult,
  NetTransferRefusal,
  NetTransferRetryResult,
  NetTransferStartResult,
} from '@dominevo/types'
import type { RouteResolver } from '../hub/files-provider.js'
import type { ReachPort } from '../reach-port.js'
import type { PipeEnvironment } from './byte-pipe.js'
import {
  TRANSFER_BYTE_LANES,
  TRANSFER_EVENT_MIN_INTERVAL_MS,
  TRANSFER_MAX_ACTIVE_JOBS_PER_OWNER,
  TRANSFER_MAX_RETAINED_JOBS_PER_OWNER,
  TRANSFER_PRESSURE_BACKOFF_MS,
  TRANSFER_RETENTION_MS,
} from './limits.js'
import type { TransferItemBody, TransferJobBody } from './record-kinds.js'
import type { ListTransfersInput, StartTransferInput, TransferApi } from './transfer-api.js'
import { type ItemOutcome, runItem } from './transfer-items.js'
import {
  ACTIVE_STATES,
  bytesDoneOf,
  countsOf,
  isTerminal,
  type LiveJob,
  newLive,
  NO_COUNTS,
  publicItem,
  publicJob,
} from './transfer-live.js'
import { isInside, planTransfer, sameShare } from './transfer-planner.js'
import type { TransferStore } from './transfer-store.js'
import { posix } from 'node:path'

export interface TransferEngineDeps {
  readonly store: TransferStore
  readonly router: RouteResolver
  readonly reach: ReachPort
  readonly pipe: PipeEnvironment
  /** The node a host's share is reached from, or `null` for a host that is not the owner's. */
  readonly nodeOf: (owner: string, hostId: string) => Promise<string | null>
  readonly logger: IScopedLogger
  /** A hint that a transfer changed; losing it changes nothing (D8). */
  readonly emitChanged: (jobId: string, rev: number) => void
  readonly now?: () => number
  readonly newId?: () => string
  readonly backoffMs?: readonly number[]
}

export interface TransferEngine extends TransferApi {
  /** Restart: what was copying is interrupted, and nothing starts. */
  reconcile(): Promise<void>
  /** Abort every running copy and stop the timers. */
  dispose(): void
  /** Resolves when nothing is running, planning or waiting to be asked again. */
  idle(): Promise<void>
}

const refuse = (reason: NetTransferRefusal['reason'], detail: string): NetTransferRefusal => ({
  kind: 'refused',
  reason,
  detail,
})

const detailOf = (err: unknown): string => (err instanceof Error ? err.message : String(err))

export function createTransferEngine(deps: TransferEngineDeps): TransferEngine {
  const { store, router, reach, logger } = deps
  const now = deps.now ?? Date.now
  const newId = deps.newId ?? randomUUID
  const backoffMs = deps.backoffMs ?? TRANSFER_PRESSURE_BACKOFF_MS
  const live = new Map<string, LiveJob>()
  const inflight = new Set<Promise<void>>()
  const timers = new Set<ReturnType<typeof setTimeout>>()
  let rr = 0
  let disposed = false

  // ---- logging (D391): destination tags, source and ids in meta -------------------------------
  const tagsOf = (job: LiveJob): Record<string, string> => ({
    hostId: job.body.destination.hostId,
    ...(job.destNodeId === null ? {} : { nodeId: job.destNodeId }),
  })
  const metaOf = (job: LiveJob, item?: TransferItemBody): Record<string, unknown> => ({
    jobId: job.body.jobId,
    ...(item === undefined
      ? {}
      : {
          itemId: item.itemId,
          srcHostId: (job.body.sources[item.sourceIndex] ?? job.body.destination).hostId,
        }),
  })
  const log = (
    level: 'info' | 'warn',
    job: LiveJob,
    message: string,
    item?: TransferItemBody,
    extra: Record<string, unknown> = {},
  ): void => {
    logger[level](`net-transfer: ${message}`, {
      tags: tagsOf(job),
      meta: { ...metaOf(job, item), ...extra },
    })
  }

  // ---- state ----------------------------------------------------------------------------------
  // A disposed engine is a process that is gone: it writes nothing more, so a restart's reconcile is the last word.
  const persistJob = (job: LiveJob): void => {
    if (disposed) return
    store.putJob(job.body).catch((err: unknown) => {
      log('warn', job, 'could not save the transfer', undefined, { detail: detailOf(err) })
    })
  }
  const persistItems = (job: LiveJob, items: readonly TransferItemBody[]): Promise<void> =>
    disposed
      ? Promise.resolve()
      : store.putItems(items).catch((err: unknown) => {
          log('warn', job, 'could not save transfer items', undefined, { detail: detailOf(err) })
        })

  const hint = (job: LiveJob): void => {
    if (job.emitTimer !== null) return
    const wait = job.lastEmit + TRANSFER_EVENT_MIN_INTERVAL_MS - now()
    const send = (): void => {
      job.emitTimer = null
      job.lastEmit = now()
      try {
        deps.emitChanged(job.body.jobId, job.body.rev)
      } catch {
        // A lost hint changes nothing: the list is the authority.
      }
    }
    if (wait <= 0) return send()
    const timer = setTimeout(send, wait)
    timer.unref()
    job.emitTimer = timer
  }

  /** Record a change of state: counts, rev, one write, one hint. */
  const touch = (job: LiveJob, patch: Partial<TransferJobBody> = {}): void => {
    job.body = {
      ...job.body,
      ...patch,
      counts: countsOf(job.items),
      bytesDone: bytesDoneOf(job.items),
      rev: job.body.rev + 1,
    }
    persistJob(job)
    hint(job)
  }

  const setItem = (
    job: LiveJob,
    itemId: string,
    patch: Partial<TransferItemBody>,
  ): TransferItemBody => {
    const at = job.items.findIndex((item) => item.itemId === itemId)
    const current = job.items[at]
    if (current === undefined) throw new Error(`no item ${itemId}`)
    const next = { ...current, ...patch }
    job.items = job.items.map((item, index) => (index === at ? next : item))
    return next
  }

  const wakeAt = (delay: number): void => {
    const timer = setTimeout(() => {
      timers.delete(timer)
      pump()
    }, delay)
    timer.unref()
    timers.add(timer)
  }

  // ---- the end of a job -----------------------------------------------------------------------
  const finish = async (job: LiveJob): Promise<void> => {
    const { counts } =
      countsOf(job.items) === undefined ? { counts: NO_COUNTS } : { counts: countsOf(job.items) }
    const state: NetTransferJob['state'] = job.cancelled
      ? 'cancelled'
      : counts.failed > 0 || job.body.failure !== null
        ? 'failed'
        : 'completed'
    touch(job, { state, finishedAt: now() })
    for (const [node, count] of job.neverAttempted)
      log('warn', job, 'items never attempted, their node stopped answering', undefined, {
        node,
        count,
      })
    log('info', job, 'transfer finished', undefined, { state, ...countsOf(job.items) })
    if (job.emitTimer !== null) clearTimeout(job.emitTimer)
    job.emitTimer = null
    deps.emitChanged(job.body.jobId, job.body.rev)
    if (!disposed) await store.putJob(job.body).catch(() => undefined)
    live.delete(job.body.jobId)
    await sweep(job.owner)
  }

  const sweep = async (owner: string): Promise<void> => {
    try {
      const mine = (await store.jobsOf(owner)).filter((body) => isTerminal(body.state))
      const old = mine.filter(
        (body) => body.finishedAt !== null && now() - body.finishedAt > TRANSFER_RETENTION_MS,
      )
      const rest = mine
        .filter((body) => !old.includes(body))
        .sort((a, b) => (b.finishedAt ?? 0) - (a.finishedAt ?? 0))
      const over = rest.slice(TRANSFER_MAX_RETAINED_JOBS_PER_OWNER)
      for (const body of [...old, ...over]) await store.deleteJob(body.jobId)
    } catch (err) {
      logger.warn('net-transfer: could not sweep finished transfers', {
        meta: { detail: detailOf(err) },
      })
    }
  }

  // ---- the scheduler --------------------------------------------------------------------------
  const lanesInUse = (): number => [...live.values()].filter((job) => job.lane).length

  const nextRunnable = (job: LiveJob): TransferItemBody | null => {
    const t = now()
    for (const item of job.items)
      if (item.state === 'pending' && (job.notBefore.get(item.itemId) ?? 0) <= t) return item
    return null
  }

  /** Nothing is left to start: wait for conflicts, or end the job. */
  const settleJob = (job: LiveJob): void => {
    if (job.busy || job.body.state === 'planning') return
    const counts = countsOf(job.items)
    if (counts.pending > 0 || counts.copying > 0) {
      // A wait that already ran out between nextRunnable and here still needs a wake-up (1 ms):
      // filtering it away left a pending item with no timer and the job stalled.
      const waits = job.items
        .filter((item) => item.state === 'pending')
        .flatMap((item) => job.notBefore.get(item.itemId) ?? [])
      if (waits.length > 0) wakeAt(Math.max(1, Math.min(...waits) - now()))
      return
    }
    if (counts.conflict > 0 && !job.cancelled) {
      if (job.body.state !== 'waiting') touch(job, { state: 'waiting' })
      return
    }
    const ending: Promise<void> = finish(job)
      .catch(() => undefined)
      .finally(() => inflight.delete(ending))
    inflight.add(ending)
  }

  function pump(): void {
    if (disposed) return
    const jobs = [...live.values()].filter(
      (job) => job.body.state === 'running' || job.body.state === 'cancelling',
    )
    if (jobs.length === 0) return
    for (let step = 0; step < jobs.length; step += 1) {
      const job = jobs[(rr + step) % jobs.length]
      if (job === undefined || job.busy) continue
      const item = job.cancelled ? null : nextRunnable(job)
      if (item === null) {
        settleJob(job)
        continue
      }
      const needsLane = item.kind === 'file' && item.mode === 'copy'
      if (needsLane && lanesInUse() >= TRANSFER_BYTE_LANES) continue
      rr = (rr + step + 1) % Math.max(jobs.length, 1)
      launch(job, item, needsLane)
    }
  }

  const launch = (job: LiveJob, item: TransferItemBody, lane: boolean): void => {
    job.busy = true
    job.lane = lane
    job.controller = new AbortController()
    const started = setItem(job, item.itemId, {
      state: 'copying',
      attempts: item.attempts + 1,
      failure: null,
      conflict: null,
      bytesDone: item.kind === 'file' ? 0 : null,
    })
    const run = (async (): Promise<void> => {
      await persistItems(job, [started])
      const t0 = now()
      const outcome = await runItem(
        {
          job,
          signal: (job.controller ?? new AbortController()).signal,
          router,
          reach,
          nodeOf: deps.nodeOf,
          pipe: deps.pipe,
          backoffMs,
          now,
          progress: (itemId, bytes) => {
            const current = job.items.find((candidate) => candidate.itemId === itemId)
            if (current !== undefined) setItem(job, itemId, { bytesDone: bytes })
          },
          logger,
        },
        started,
      )
      await apply(job, started.itemId, outcome, now() - t0)
    })()
      .catch((err: unknown) => {
        log('warn', job, 'a transfer step threw', started, { detail: detailOf(err) })
      })
      .finally(() => {
        job.busy = false
        job.lane = false
        job.controller = null
        inflight.delete(run)
        pump()
      })
    inflight.add(run)
  }

  const failDescendants = (
    job: LiveJob,
    folder: TransferItemBody,
    failure: NetTransferItemFailure,
  ): void => {
    const under = `${folder.sourcePath}/`
    for (const item of job.items)
      if (
        item.state === 'pending' &&
        item.mode !== 'prune' &&
        item.sourceIndex === folder.sourceIndex &&
        item.sourcePath.startsWith(under)
      )
        setItem(job, item.itemId, {
          state: 'failed',
          failure: {
            reason: 'failed',
            detail: `its folder could not be created (${failure.reason})`,
          },
        })
  }

  const apply = async (
    job: LiveJob,
    itemId: string,
    outcome: ItemOutcome,
    ms: number,
  ): Promise<void> => {
    let item: TransferItemBody
    switch (outcome.kind) {
      case 'done':
        item = setItem(job, itemId, {
          ...outcome.patch,
          state: 'done',
          failure: null,
          conflict: null,
        })
        log('info', job, 'item done', item, { bytes: item.bytesDone, ms, mode: item.mode })
        break
      case 'skipped':
        item = setItem(job, itemId, { state: 'skipped', failure: outcome.failure, conflict: null })
        log('info', job, 'item skipped', item, { reason: outcome.failure.reason })
        break
      case 'conflict':
        item = setItem(job, itemId, { ...outcome.patch, state: 'conflict', attempts: 0 })
        log('info', job, 'item waits on a conflict', item)
        break
      case 'cancelled':
        item = setItem(job, itemId, { ...outcome.patch, state: 'cancelled' })
        break
      case 'again':
        item = setItem(job, itemId, { state: 'pending' })
        log('warn', job, 'the stream was cut, trying once more', item)
        break
      case 'backoff': {
        job.notBefore.set(itemId, now() + outcome.delayMs)
        item = setItem(job, itemId, { state: 'pending' })
        log('info', job, 'the transport is full, asking again later', item, {
          delayMs: outcome.delayMs,
        })
        break
      }
      case 'failed': {
        item = setItem(job, itemId, { ...outcome.patch, state: 'failed', failure: outcome.failure })
        log('warn', job, 'item failed', item, {
          reason: outcome.failure.reason,
          bytes: item.bytesDone,
          partial: item.partial,
          detail: outcome.failure.detail,
          ...(item.sourceRemoved === false ? { sourceKept: true } : {}),
        })
        if (item.kind === 'folder' && item.mode === 'copy') {
          failDescendants(job, item, outcome.failure)
          await persistItems(
            job,
            job.items.filter((candidate) => candidate.state === 'failed'),
          )
        }
        break
      }
    }
    await persistItems(job, [item])
    if (outcome.kind !== 'again' && outcome.kind !== 'backoff') touch(job)
  }

  // ---- planning -------------------------------------------------------------------------------
  const runPlan = (job: LiveJob, input: StartTransferInput): void => {
    const work = (async (): Promise<void> => {
      const outcome = await planTransfer({
        jobId: job.body.jobId,
        owner: job.owner,
        input,
        reach,
        router,
        isCancelled: () => job.cancelled,
      })
      if (outcome.kind === 'cancelled' || job.cancelled) {
        await finish(job)
        return
      }
      if (outcome.kind === 'failed') {
        job.body = { ...job.body, failure: outcome.failure, planned: true }
        log('warn', job, 'the plan could not be made', undefined, {
          reason: outcome.failure.reason,
          detail: outcome.failure.detail,
        })
        await finish(job)
        return
      }
      job.items = [...outcome.items]
      job.body = { ...job.body, planned: true }
      await persistItems(job, job.items)
      touch(job, { state: 'running', bytesTotal: outcome.bytesTotal })
      log('info', job, 'plan done', undefined, {
        files: outcome.files,
        folders: outcome.folders,
        bytesTotal: outcome.bytesTotal,
        unsupported: outcome.unsupported,
      })
      if (outcome.files === 0)
        log('warn', job, 'the plan holds no file to copy', undefined, {
          items: outcome.items.length,
        })
      pump()
    })()
      .catch(async (err: unknown) => {
        job.body = {
          ...job.body,
          failure: { reason: 'failed', detail: detailOf(err) },
          planned: true,
        }
        log('warn', job, 'planning threw', undefined, { detail: detailOf(err) })
        await finish(job)
      })
      .finally(() => inflight.delete(work))
    inflight.add(work)
  }

  const inputOf = (job: LiveJob): StartTransferInput => ({
    operation: job.body.operation,
    sources: job.body.sources,
    destination: job.body.destination,
    conflictPolicy: job.body.policy,
  })

  // ---- loading a job the way a person is allowed to see it ------------------------------------
  const own = async (owner: string, jobId: string): Promise<LiveJob | null> => {
    const cached = live.get(jobId)
    if (cached !== undefined) return cached.owner === owner ? cached : null
    const body = await store.getJob(jobId)
    if (body === null || body.owner !== owner) return null
    const items = [...(await store.itemsOf(jobId))]
    const job = newLive(owner, body, items)
    job.destNodeId = await deps.nodeOf(owner, body.destination.hostId).catch(() => null)
    return job
  }

  const adopt = (job: LiveJob): void => {
    live.set(job.body.jobId, job)
  }

  // ---- the cap methods -------------------------------------------------------------------------
  const start = async (
    owner: string,
    input: StartTransferInput,
  ): Promise<NetTransferStartResult> => {
    const open = [...live.values()].filter(
      (job) => job.owner === owner && ACTIVE_STATES.has(job.body.state),
    ).length
    if (open >= TRANSFER_MAX_ACTIVE_JOBS_PER_OWNER)
      return refuse(
        'too-many-transfers',
        `${TRANSFER_MAX_ACTIVE_JOBS_PER_OWNER} transfers are already running`,
      )
    const { destination, operation } = input
    for (const source of input.sources) {
      if (sameShare(source, destination) && isInside(source.path, destination.path))
        return refuse('into-itself', 'a folder cannot be copied or moved into itself')
      if (
        operation === 'move' &&
        sameShare(source, destination) &&
        posix.normalize(`/${posix.dirname(source.path)}`) ===
          posix.normalize(`/${destination.path}`)
      )
        return refuse('same-place', 'the destination is the folder it already is in')
    }
    const destRoute = await router(
      owner,
      destination.hostId,
      destination.shareId,
      destination.path,
      'write',
    )
    if (destRoute.kind !== 'route') return destRoute
    const nodes = new Set([destRoute.reachNodeId])
    for (const source of input.sources) {
      const route = await router(
        owner,
        source.hostId,
        source.shareId,
        source.path,
        operation === 'move' ? 'write' : 'read',
      )
      if (route.kind !== 'route') return route
      nodes.add(route.reachNodeId)
    }
    for (const node of nodes)
      if (await reach.nodeOffline(node)) return refuse('node-offline', `${node} is offline`)
    const body: TransferJobBody = {
      jobId: newId(),
      owner,
      operation,
      policy: input.conflictPolicy,
      sources: input.sources,
      destination,
      state: 'planning',
      rev: 0,
      counts: { ...NO_COUNTS },
      bytesDone: 0,
      bytesTotal: null,
      createdAt: now(),
      finishedAt: null,
      failure: null,
      planned: false,
    }
    const job = newLive(owner, body, [])
    job.destNodeId = destRoute.reachNodeId
    adopt(job)
    touch(job)
    log('info', job, 'transfer accepted', undefined, {
      operation,
      sources: input.sources.length,
      policy: input.conflictPolicy,
    })
    runPlan(job, input)
    return { kind: 'started', jobId: body.jobId }
  }

  const page = <T>(rows: readonly T[], cursor: string | undefined, limit: number) => {
    const from = cursor === undefined ? 0 : Math.max(0, Number.parseInt(cursor, 10) || 0)
    const slice = rows.slice(from, from + limit)
    return { slice, next: from + limit < rows.length ? String(from + limit) : null }
  }

  const list = async (owner: string, input: ListTransfersInput): Promise<NetTransferListResult> => {
    if (input.jobId !== undefined) {
      const job = await own(owner, input.jobId)
      if (job === null) return refuse('unknown-job', 'no such transfer')
      const wanted = input.itemStates
      const rows = job.items.filter((item) => wanted === undefined || wanted.includes(item.state))
      const shown = page(rows, input.cursor, input.limit)
      const body = { ...job.body, counts: countsOf(job.items), bytesDone: bytesDoneOf(job.items) }
      return {
        kind: 'listed',
        jobs: [publicJob(body)],
        items: shown.slice.map(publicItem),
        nextCursor: shown.next,
      }
    }
    const stored = await store.jobsOf(owner)
    const byId = new Map<string, TransferJobBody>(stored.map((body) => [body.jobId, body]))
    for (const job of live.values())
      if (job.owner === owner)
        byId.set(job.body.jobId, {
          ...job.body,
          counts: countsOf(job.items),
          bytesDone: bytesDoneOf(job.items),
        })
    const rows = [...byId.values()].sort(
      (a, b) => b.createdAt - a.createdAt || a.jobId.localeCompare(b.jobId),
    )
    const shown = page(rows, input.cursor, input.limit)
    return { kind: 'listed', jobs: shown.slice.map(publicJob), items: [], nextCursor: shown.next }
  }

  const resolveConflict: TransferApi['resolveConflict'] = async (owner, input) => {
    const job = await own(owner, input.jobId)
    if (job === null) return refuse('unknown-job', 'no such transfer')
    if (isTerminal(job.body.state) && job.body.state !== 'interrupted')
      return refuse('already-finished', 'this transfer is over')
    const waiting = job.items.filter((item) => item.state === 'conflict')
    // `applyToRest` answers every conflict already waiting too, and the ones still to come.
    const targets =
      input.itemId === undefined || input.applyToRest
        ? waiting
        : waiting.filter((item) => item.itemId === input.itemId)
    if (input.itemId !== undefined && !job.items.some((item) => item.itemId === input.itemId))
      return refuse('unknown-item', 'no such item')
    if (targets.length === 0) return refuse('not-waiting', 'no conflict is waiting for an answer')
    for (const item of targets)
      setItem(job, item.itemId, { state: 'pending', resolution: input.resolution, conflict: null })
    await persistItems(
      job,
      job.items.filter((item) => targets.some((target) => target.itemId === item.itemId)),
    )
    const resumes = job.body.state === 'waiting' || job.body.state === 'running'
    touch(job, {
      ...(input.applyToRest ? { policy: input.resolution } : {}),
      ...(resumes ? { state: 'running' as const } : {}),
    })
    adopt(job)
    if (resumes) pump()
    return { kind: 'done' }
  }

  const cancel = async (owner: string, jobId: string): Promise<NetTransferDoneResult> => {
    const job = await own(owner, jobId)
    if (job === null) return refuse('unknown-job', 'no such transfer')
    if (isTerminal(job.body.state) && job.body.state !== 'interrupted')
      return refuse('already-finished', 'this transfer is over')
    job.cancelled = true
    const changed: TransferItemBody[] = []
    for (const item of job.items)
      if (item.state === 'pending' || item.state === 'conflict')
        changed.push(setItem(job, item.itemId, { state: 'cancelled' }))
    await persistItems(job, changed)
    const counts = countsOf(job.items)
    log('info', job, 'cancel requested', undefined, {
      cancelledNow: changed.length,
      copying: counts.copying,
    })
    adopt(job)
    touch(job, { state: 'cancelling' })
    job.controller?.abort()
    if (!job.busy && job.body.state !== 'planning') {
      await finish(job)
    }
    return { kind: 'done' }
  }

  const retryFailed = async (
    owner: string,
    input: { readonly jobId: string; readonly itemIds?: readonly string[] | undefined },
  ): Promise<NetTransferRetryResult> => {
    const job = await own(owner, input.jobId)
    if (job === null) return refuse('unknown-job', 'no such transfer')
    if (ACTIVE_STATES.has(job.body.state))
      return refuse('not-finished', 'this transfer is still going')
    if (input.itemIds !== undefined) {
      const missing = input.itemIds.find((id) => !job.items.some((item) => item.itemId === id))
      if (missing !== undefined) return refuse('unknown-item', `no item ${missing}`)
    }
    const replan = !job.body.planned || (job.body.failure !== null && job.items.length === 0)
    adopt(job)
    job.dead.clear()
    job.strikes.clear()
    job.neverAttempted.clear()
    job.pressure.clear()
    job.notBefore.clear()
    job.cancelled = false
    if (replan) {
      job.items = []
      await store.deleteJob(job.body.jobId).catch(() => undefined)
      touch(job, { state: 'planning', failure: null, finishedAt: null, planned: false })
      runPlan(job, inputOf(job))
      return { kind: 'retrying', count: job.body.sources.length }
    }
    const chosen = input.itemIds
    const failed = job.items.filter(
      (item) => item.state === 'failed' && (chosen === undefined || chosen.includes(item.itemId)),
    )
    if (failed.length === 0) return refuse('nothing-to-retry', 'no item failed')
    const reset: Partial<TransferItemBody> = {
      state: 'pending',
      failure: null,
      attempts: 0,
      bytesDone: null,
      conflict: null,
      sourceRemoved: null,
      partial: null,
      resolution: null,
    }
    const changed: TransferItemBody[] = []
    for (const item of job.items) {
      const again =
        failed.some((f) => f.itemId === item.itemId) ||
        (item.mode === 'prune' && item.state !== 'done' && item.state !== 'pending')
      if (again) changed.push(setItem(job, item.itemId, reset))
    }
    await persistItems(job, changed)
    touch(job, { state: 'running', finishedAt: null, failure: null })
    log('info', job, 'retrying failed items', undefined, { count: failed.length })
    pump()
    return { kind: 'retrying', count: failed.length }
  }

  const dismiss = async (owner: string, jobId: string): Promise<NetTransferDoneResult> => {
    const job = await own(owner, jobId)
    if (job === null) return refuse('unknown-job', 'no such transfer')
    if (ACTIVE_STATES.has(job.body.state))
      return refuse('not-finished', 'this transfer is still going')
    live.delete(jobId)
    await store.deleteJob(jobId)
    return { kind: 'done' }
  }

  const reconcile = async (): Promise<void> => {
    const bodies = await store.allJobs()
    let jobs = 0
    let copying = 0
    for (const body of bodies) {
      if (!ACTIVE_STATES.has(body.state)) continue
      const job = newLive(body.owner, body, [...(await store.itemsOf(body.jobId))])
      jobs += 1
      const cancelling = body.state === 'cancelling'
      const changed: TransferItemBody[] = []
      for (const item of job.items) {
        if (item.state === 'copying') {
          copying += 1
          changed.push(
            setItem(job, item.itemId, {
              state: 'failed',
              failure: {
                reason: 'interrupted',
                detail: 'the hub restarted while this was copying',
              },
            }),
          )
        } else if (cancelling && (item.state === 'pending' || item.state === 'conflict'))
          changed.push(setItem(job, item.itemId, { state: 'cancelled' }))
      }
      await store.putItems(changed)
      job.body = {
        ...job.body,
        state: cancelling ? 'cancelled' : 'interrupted',
        finishedAt: now(),
        counts: countsOf(job.items),
        rev: job.body.rev + 1,
      }
      await store.putJob(job.body)
    }
    if (jobs > 0)
      logger.warn('net-transfer: transfers left running by a restart were interrupted', {
        meta: { jobs, copying },
      })
    const owners = new Set(bodies.map((body) => body.owner))
    for (const owner of owners) await sweep(owner)
  }

  return {
    start,
    list,
    resolveConflict,
    cancel,
    retryFailed,
    dismiss,
    reconcile,
    dispose: () => {
      disposed = true
      for (const timer of timers) clearTimeout(timer)
      timers.clear()
      for (const job of live.values()) {
        job.controller?.abort()
        if (job.emitTimer !== null) clearTimeout(job.emitTimer)
      }
    },
    idle: async () => {
      for (;;) {
        if (inflight.size > 0) {
          await Promise.allSettled([...inflight])
          continue
        }
        if (timers.size > 0) {
          await new Promise((resolve) => setTimeout(resolve, 5))
          continue
        }
        await new Promise((resolve) => setImmediate(resolve))
        if (inflight.size === 0 && timers.size === 0) return
      }
    },
  }
}
