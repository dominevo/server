/**
 * One item's work: what a single copy, folder, rename or prune does against the shares, and how
 * it ends. Pure with respect to the job's bookkeeping: it returns an {@link ItemOutcome} and the
 * engine records it. Every refusal keeps its name; nothing is thrown past here.
 */
import { posix } from 'node:path'
import type {
  IScopedLogger,
  NetFileEntry,
  NetTransferFailureReason,
  NetTransferItemFailure,
} from '@dominevo/types'
import { resolveSharePath } from '../hosts/share-path.js'
import type { RouteResolver, ShareRoute } from '../hub/files-provider.js'
import type { ReachPort } from '../reach-port.js'
import { type PipeEnvironment, type PipePlace, pipeFile } from './byte-pipe.js'
import {
  TRANSFER_KEEP_BOTH_MAX_TRIES,
  TRANSFER_NODE_BREAKER_THRESHOLD,
  TRANSFER_STREAM_CUT_RETRIES,
} from './limits.js'
import type { TransferItemBody } from './record-kinds.js'
import type { TransferAddress } from './transfer-api.js'
import { keepBothName, type LiveJob, parentOf } from './transfer-live.js'
import { failureOfFilesRefusal, sameShare } from './transfer-planner.js'

export type ItemOutcome =
  | { readonly kind: 'done'; readonly patch: Partial<TransferItemBody> }
  | { readonly kind: 'skipped'; readonly failure: NetTransferItemFailure }
  | {
      readonly kind: 'failed'
      readonly failure: NetTransferItemFailure
      readonly patch?: Partial<TransferItemBody>
    }
  | { readonly kind: 'conflict'; readonly patch: Partial<TransferItemBody> }
  | { readonly kind: 'cancelled'; readonly patch: Partial<TransferItemBody> }
  /** A cut stream, once more. */
  | { readonly kind: 'again' }
  /** The transport had no room: ask again after `delayMs`. */
  | { readonly kind: 'backoff'; readonly delayMs: number }

export interface ItemContext {
  readonly job: LiveJob
  readonly signal: AbortSignal
  readonly router: RouteResolver
  readonly reach: ReachPort
  readonly nodeOf: (owner: string, hostId: string) => Promise<string | null>
  readonly pipe: PipeEnvironment
  readonly backoffMs: readonly number[]
  readonly now: () => number
  readonly progress: (itemId: string, bytes: number) => void
  readonly logger: IScopedLogger
}

const fail = (
  reason: NetTransferFailureReason,
  detail: string,
  patch?: Partial<TransferItemBody>,
): ItemOutcome => ({ kind: 'failed', failure: { reason, detail }, ...(patch ? { patch } : {}) })

const detailOf = (err: unknown): string => (err instanceof Error ? err.message : String(err))

/** Reasons that mean "this node will not help": the rest of the job stops asking it. */
const STOPS_NODE: ReadonlySet<string> = new Set([
  'host-key-changed',
  'host-key-unknown',
  'node-outdated',
])

/** The share a source path came from: items carry paths, the job carries the share addresses. */
function sourceShare(job: LiveJob, item: TransferItemBody): TransferAddress {
  const source = job.body.sources[item.sourceIndex] ?? job.body.destination
  return { ...source, path: item.sourcePath }
}

function strike(ctx: ItemContext, node: string): void {
  const { job } = ctx
  const n = (job.strikes.get(node) ?? 0) + 1
  job.strikes.set(node, n)
  if (n >= TRANSFER_NODE_BREAKER_THRESHOLD && !job.dead.has(node)) {
    job.dead.set(node, {
      reason: 'node-offline',
      detail: `${node} did not answer ${n} times in a row; the rest of this transfer is not attempted on it`,
    })
  }
}

function stopNode(ctx: ItemContext, node: string, failure: NetTransferItemFailure): void {
  if (!ctx.job.dead.has(node)) ctx.job.dead.set(node, failure)
}

/** Nodes the item touches; a dead one is refused without a call, an offline one is asked first (D60). */
async function gate(ctx: ItemContext, nodes: readonly string[]): Promise<ItemOutcome | null> {
  const { job } = ctx
  for (const node of nodes) {
    const dead = job.dead.get(node)
    if (dead !== undefined) {
      job.neverAttempted.set(node, (job.neverAttempted.get(node) ?? 0) + 1)
      return { kind: 'failed', failure: dead }
    }
  }
  for (const node of new Set(nodes)) {
    let offline: boolean
    try {
      offline = await ctx.reach.nodeOffline(node)
    } catch (err) {
      strike(ctx, node)
      return fail('node-unreachable', detailOf(err))
    }
    if (offline) {
      strike(ctx, node)
      return fail('node-offline', `${node} is offline`)
    }
  }
  return null
}

const ok = (ctx: ItemContext, nodes: readonly string[]): void => {
  for (const node of nodes) ctx.job.strikes.delete(node)
}

async function nodesOf(
  ctx: ItemContext,
  addresses: readonly TransferAddress[],
): Promise<readonly string[] | ItemOutcome> {
  const out: string[] = []
  for (const address of addresses) {
    const node = await ctx.nodeOf(ctx.job.owner, address.hostId)
    if (node === null) return fail('unknown-host', 'no such host')
    out.push(node)
  }
  return out
}

async function placeOf(
  ctx: ItemContext,
  address: TransferAddress,
  intent: 'read' | 'write',
): Promise<ShareRoute | ItemOutcome> {
  const resolved = await ctx.router(
    ctx.job.owner,
    address.hostId,
    address.shareId,
    address.path,
    intent,
  )
  if (resolved.kind === 'route') return resolved
  const failure = failureOfFilesRefusal(resolved)
  if (STOPS_NODE.has(failure.reason)) {
    const node = await ctx.nodeOf(ctx.job.owner, address.hostId)
    if (node !== null) stopNode(ctx, node, failure)
  }
  return { kind: 'failed', failure }
}

const OUTCOME_KINDS: ReadonlySet<string> = new Set([
  'done',
  'skipped',
  'failed',
  'conflict',
  'cancelled',
  'again',
  'backoff',
])

const isOutcome = (value: object): value is ItemOutcome =>
  'kind' in value && typeof value.kind === 'string' && OUTCOME_KINDS.has(value.kind)

/** Names in a destination folder, from this job's own cache unless `fresh`. */
async function namesIn(
  ctx: ItemContext,
  route: ShareRoute,
  folderAbs: string,
  fresh: boolean,
): Promise<Map<string, NetFileEntry> | ItemOutcome> {
  const cached = ctx.job.listings.get(folderAbs)
  if (cached !== undefined && !fresh) return cached
  const listed = await ctx.reach.shareList(route.reachNodeId, route.route, folderAbs)
  if (listed.kind === 'refused') {
    const failure = failureOfFilesRefusal(listed)
    if (STOPS_NODE.has(failure.reason)) stopNode(ctx, route.reachNodeId, failure)
    return { kind: 'failed', failure }
  }
  const names = new Map(listed.entries.map((entry) => [entry.name, entry]))
  ctx.job.listings.set(folderAbs, names)
  return names
}

const remember = (
  names: Map<string, NetFileEntry>,
  name: string,
  size: number | null,
  kind: 'file' | 'folder',
  now: number,
): void => {
  names.set(name, { name, kind, size, modifiedAt: now, permissions: null })
}

async function runFolder(ctx: ItemContext, item: TransferItemBody): Promise<ItemOutcome> {
  const dest = { ...ctx.job.body.destination, path: item.destPath }
  const nodes = await nodesOf(ctx, [dest])
  if (isOutcome(nodes)) return nodes
  const blocked = await gate(ctx, nodes)
  if (blocked !== null) return blocked
  const route = await placeOf(ctx, dest, 'write')
  if (isOutcome(route)) return route
  const made = await ctx.reach.shareMkdir(route.reachNodeId, route.route, route.path)
  const names = ctx.job.listings.get(posix.dirname(route.path))
  if (made.kind === 'done') {
    ok(ctx, nodes)
    if (names !== undefined) remember(names, posix.basename(route.path), null, 'folder', ctx.now())
    return { kind: 'done', patch: {} }
  }
  if (made.reason !== 'exists') return { kind: 'failed', failure: failureOfFilesRefusal(made) }
  // A folder that is already there is a merge, never a conflict: unless it is not a folder.
  const sibling = await namesIn(ctx, route, posix.dirname(route.path), true)
  if (isOutcome(sibling)) return sibling
  ok(ctx, nodes)
  return sibling.get(posix.basename(route.path))?.kind === 'folder'
    ? { kind: 'done', patch: {} }
    : fail('type-mismatch', 'a file with this name is where the folder should go')
}

async function runRename(ctx: ItemContext, item: TransferItemBody): Promise<ItemOutcome> {
  const source = sourceShare(ctx.job, item)
  const nodes = await nodesOf(ctx, [source])
  if (isOutcome(nodes)) return nodes
  const blocked = await gate(ctx, nodes)
  if (blocked !== null) return blocked
  const from = await placeOf(ctx, source, 'write')
  if (isOutcome(from)) return from
  const toAbs = resolveSharePath(from.startPath, item.destPath)
  const result = await ctx.reach.shareRename(from.reachNodeId, from.route, from.path, toAbs)
  if (result.kind === 'refused') return { kind: 'failed', failure: failureOfFilesRefusal(result) }
  ok(ctx, nodes)
  ctx.job.listings.delete(posix.dirname(toAbs))
  return { kind: 'done', patch: { sourceRemoved: true } }
}

async function runPrune(ctx: ItemContext, item: TransferItemBody): Promise<ItemOutcome> {
  const { job } = ctx
  const under = `${item.sourcePath}/`
  const unfinished = job.items.filter(
    (other) =>
      other.itemId !== item.itemId &&
      other.sourcePath.startsWith(under) &&
      !(other.state === 'done' && (other.kind === 'folder' || other.sourceRemoved === true)),
  )
  const skip = (detail: string): ItemOutcome => ({
    kind: 'skipped',
    failure: { reason: 'remove-failed', detail },
  })
  if (unfinished.length > 0)
    return skip(`${unfinished.length} entries under it did not move, so the folder stays`)
  const source = sourceShare(job, item)
  const nodes = await nodesOf(ctx, [source])
  if (isOutcome(nodes)) return nodes
  const blocked = await gate(ctx, nodes)
  if (blocked !== null) return blocked
  const route = await placeOf(ctx, source, 'write')
  if (isOutcome(route)) return route
  const left = await ctx.reach.shareList(route.reachNodeId, route.route, route.path)
  if (left.kind === 'refused') return fail('remove-failed', `could not look: ${left.reason}`)
  if (left.entries.length > 0) return skip(`it still holds ${left.entries.length} entries`)
  const removed = await ctx.reach.shareRemove(route.reachNodeId, route.route, route.path, false)
  if (removed.kind === 'refused')
    return fail(
      'remove-failed',
      removed.reason === 'host-key-changed' ? removed.reason : removed.detail,
    )
  ok(ctx, nodes)
  return { kind: 'done', patch: { sourceRemoved: true } }
}

interface Decided {
  readonly mode: 'create' | 'replace'
  readonly destRel: string
  readonly destAbs: string
}

/** Where this file goes, or why it waits, is skipped or cannot go. */
async function decideDestination(
  ctx: ItemContext,
  item: TransferItemBody,
  dstRoute: ShareRoute,
  source: TransferAddress,
  fresh: boolean,
): Promise<Decided | ItemOutcome> {
  const { job } = ctx
  const parentAbs = posix.dirname(dstRoute.path)
  const names = await namesIn(ctx, dstRoute, parentAbs, fresh)
  if (isOutcome(names)) return names
  const name = posix.basename(dstRoute.path)
  const existing = names.get(name)
  const plain = (): Decided => ({
    mode: 'create',
    destRel: item.destPath,
    destAbs: dstRoute.path,
  })
  if (existing === undefined) return plain()
  if (existing.kind !== 'file')
    return fail('type-mismatch', `a ${existing.kind} with this name is already there`)
  const dest = job.body.destination
  const sameEntry =
    sameShare(source, dest) && resolveSharePath(dstRoute.startPath, source.path) === dstRoute.path
  const chosen = item.resolution ?? (job.body.policy === 'ask' ? null : job.body.policy)
  const resolution = sameEntry ? (chosen === 'skip' ? 'skip' : 'keep-both') : chosen
  if (resolution === null)
    return {
      kind: 'conflict',
      patch: {
        conflict: {
          existing: { kind: 'file', size: existing.size, modifiedAt: existing.modifiedAt },
          incoming: { size: item.bytesTotal, modifiedAt: item.sourceModifiedAt },
        },
      },
    }
  if (resolution === 'skip')
    return {
      kind: 'skipped',
      failure: { reason: 'policy-skip', detail: 'a file with this name was there' },
    }
  if (resolution === 'replace')
    return { mode: 'replace', destRel: item.destPath, destAbs: dstRoute.path }
  const free = keepBothName(name, new Set(names.keys()))
  return {
    mode: 'create',
    destRel: posix.join(parentOf(item.destPath), free),
    destAbs: posix.join(parentAbs, free),
  }
}

const isDecided = (value: Decided | ItemOutcome): value is Decided => 'mode' in value

async function runFile(ctx: ItemContext, item: TransferItemBody): Promise<ItemOutcome> {
  const { job } = ctx
  const source = sourceShare(job, item)
  const dest: TransferAddress = { ...job.body.destination, path: item.destPath }
  const nodes = await nodesOf(ctx, [source, dest])
  if (isOutcome(nodes)) return nodes
  const [srcNode, dstNode] = nodes
  const blocked = await gate(ctx, nodes)
  if (blocked !== null) return blocked
  const srcRoute = await placeOf(ctx, source, job.body.operation === 'move' ? 'write' : 'read')
  if (isOutcome(srcRoute)) return srcRoute
  const dstRoute = await placeOf(ctx, dest, 'write')
  if (isOutcome(dstRoute)) return dstRoute
  let fresh = false
  for (let tries = 0; tries < TRANSFER_KEEP_BOTH_MAX_TRIES; tries += 1) {
    if (ctx.signal.aborted) return { kind: 'cancelled', patch: {} }
    const decided = await decideDestination(ctx, item, dstRoute, source, fresh)
    if (!isDecided(decided)) return decided
    const sinkRoute: ShareRoute = { ...dstRoute, path: decided.destAbs }
    const piped = await pipeFile(ctx.pipe, {
      source: placeFor(source.hostId, srcRoute),
      sink: placeFor(dest.hostId, sinkRoute),
      mode: decided.mode,
      signal: ctx.signal,
      onBytes: (bytes) => ctx.progress(item.itemId, bytes),
    })
    if (piped.kind === 'cancelled')
      return { kind: 'cancelled', patch: { partial: piped.partial, bytesDone: piped.bytes } }
    if (piped.kind === 'failed') {
      if (piped.reason === 'exists' && decided.mode === 'create') {
        fresh = true
        continue
      }
      const patch = { partial: piped.partial, bytesDone: piped.bytes }
      if (piped.pressure) {
        const asked = job.pressure.get(item.itemId) ?? 0
        job.pressure.set(item.itemId, asked + 1)
        const delay = ctx.backoffMs[asked]
        if (delay !== undefined) return { kind: 'backoff', delayMs: delay }
        return { kind: 'failed', failure: { reason: 'busy', detail: piped.detail }, patch }
      }
      if (piped.reason === 'stream-cut' && item.attempts <= TRANSFER_STREAM_CUT_RETRIES)
        return { kind: 'again' }
      if (piped.reason === 'node-offline' || piped.reason === 'node-unreachable')
        strike(ctx, dstNode ?? srcNode ?? '')
      if (STOPS_NODE.has(piped.reason))
        stopNode(ctx, dstNode ?? srcNode ?? '', { reason: piped.reason, detail: piped.detail })
      return {
        kind: 'failed',
        failure: { reason: piped.reason, detail: piped.detail },
        patch,
      }
    }
    ok(ctx, nodes)
    if (piped.lostAccess !== null)
      ctx.logger.warn('net-transfer: a replace took a file away from someone who could read it', {
        tags: { hostId: dest.hostId, ...(dstNode === undefined ? {} : { nodeId: dstNode }) },
        meta: { jobId: job.body.jobId, itemId: item.itemId, lostAccess: piped.lostAccess },
      })
    const names = job.listings.get(posix.dirname(decided.destAbs))
    if (names !== undefined)
      remember(names, posix.basename(decided.destAbs), piped.bytes, 'file', ctx.now())
    const done: Partial<TransferItemBody> = {
      destPath: decided.destRel,
      bytesDone: piped.bytes,
      bytesTotal: piped.size,
      ...(piped.lostAccess === null ? {} : { lostAccess: piped.lostAccess }),
    }
    if (job.body.operation !== 'move') return { kind: 'done', patch: done }
    return secondReadAndRemove(ctx, item, {
      source,
      srcRoute,
      dstRoute: sinkRoute,
      destRel: decided.destRel,
      written: piped.bytes,
      size: piped.size,
      done,
    })
  }
  return fail('exists', `no free name after ${TRANSFER_KEEP_BOTH_MAX_TRIES} tries`)
}

const placeFor = (hostId: string, route: ShareRoute): PipePlace => ({
  hostId,
  reachNodeId: route.reachNodeId,
  route: route.route,
  path: route.path,
})

interface MoveProof {
  readonly source: TransferAddress
  readonly srcRoute: ShareRoute
  readonly dstRoute: ShareRoute
  readonly destRel: string
  readonly written: number
  readonly size: number
  readonly done: Partial<TransferItemBody>
}

/**
 * D49: the source is deleted only when a SECOND READ agrees with the first. The sink counted what it
 * was sent, the destination shows the name at that size, and the source still has the size and
 * time the plan saw. Anything less keeps both copies and says so.
 */
async function secondReadAndRemove(
  ctx: ItemContext,
  item: TransferItemBody,
  proof: MoveProof,
): Promise<ItemOutcome> {
  const keep = (reason: NetTransferFailureReason, detail: string): ItemOutcome =>
    fail(reason, `the copy is complete and the source was kept: ${detail}`, {
      ...proof.done,
      sourceRemoved: false,
    })
  if (proof.written !== proof.size)
    return keep('source-changed', `${proof.written} bytes written of ${proof.size}`)
  const { srcRoute, dstRoute } = proof
  const there = await ctx.reach.shareList(
    dstRoute.reachNodeId,
    dstRoute.route,
    posix.dirname(dstRoute.path),
  )
  if (there.kind === 'refused')
    return keep('remove-failed', `could not look at the destination (${there.reason})`)
  const landed = there.entries.find((entry) => entry.name === posix.basename(dstRoute.path))
  if (landed === undefined || landed.size !== proof.written)
    return keep('remove-failed', 'the destination does not show the file at its full size')
  const here = await ctx.reach.shareList(
    srcRoute.reachNodeId,
    srcRoute.route,
    posix.dirname(srcRoute.path),
  )
  if (here.kind === 'refused')
    return keep('remove-failed', `could not look at the source (${here.reason})`)
  const still = here.entries.find((entry) => entry.name === posix.basename(srcRoute.path))
  if (still === undefined) return keep('source-changed', 'the source is gone')
  if (still.size !== item.bytesTotal || still.modifiedAt !== item.sourceModifiedAt)
    return keep('source-changed', 'the source changed while it was copied')
  const removed = await ctx.reach.shareRemove(
    srcRoute.reachNodeId,
    srcRoute.route,
    srcRoute.path,
    false,
  )
  if (removed.kind === 'refused')
    return keep(
      'remove-failed',
      removed.reason === 'host-key-changed' ? removed.reason : removed.detail,
    )
  return { kind: 'done', patch: { ...proof.done, sourceRemoved: true } }
}

export async function runItem(ctx: ItemContext, item: TransferItemBody): Promise<ItemOutcome> {
  try {
    if (item.mode === 'prune') return await runPrune(ctx, item)
    if (item.mode === 'rename') return await runRename(ctx, item)
    return item.kind === 'folder' ? await runFolder(ctx, item) : await runFile(ctx, item)
  } catch (err) {
    ctx.logger.warn('net-transfer: an item threw', {
      meta: { itemId: item.itemId, detail: detailOf(err) },
    })
    return fail('failed', detailOf(err))
  }
}
