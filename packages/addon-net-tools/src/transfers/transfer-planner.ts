/**
 * The walk that turns "copy these into that" into items (planning#1182). It only LISTS: no byte
 * moves and nothing is created here. Folders precede what they hold; a move that stays on one
 * share and meets no namesake becomes one rename; a move's folders get a trailing prune item,
 * deepest first, that deletes them once everything under them moved.
 */
import { posix } from 'node:path'
import type {
  NetFileEntry,
  NetFilesRefusal,
  NetReachListResult,
  NetTransferFailureReason,
  NetTransferItemFailure,
} from '@dominevo/types'
import type { RouteResolver, ShareRoute } from '../hub/files-provider.js'
import { resolveSharePath } from '../hosts/share-path.js'
import type { ReachPort } from '../reach-port.js'
import { TRANSFER_MAX_DEPTH, TRANSFER_MAX_ITEMS_PER_JOB } from './limits.js'
import type { TransferItemBody } from './record-kinds.js'
import type { StartTransferInput, TransferAddress } from './transfer-api.js'

export type PlanOutcome =
  | {
      readonly kind: 'planned'
      readonly items: readonly TransferItemBody[]
      /** `null` when any file's size was not reported (D393). */
      readonly bytesTotal: number | null
      readonly files: number
      readonly folders: number
      readonly unsupported: number
    }
  | { readonly kind: 'failed'; readonly failure: NetTransferItemFailure }
  | { readonly kind: 'cancelled' }

export interface PlanRequest {
  readonly jobId: string
  readonly owner: string
  readonly input: StartTransferInput
  readonly reach: ReachPort
  readonly router: RouteResolver
  readonly isCancelled: () => boolean
}

/** Whether `inner` is `outer` or lies under it (same share is the caller's check). */
export function isInside(outer: string, inner: string): boolean {
  const a = posix.normalize(`/${outer}`).replace(/\/+$/, '')
  const b = posix.normalize(`/${inner}`).replace(/\/+$/, '')
  return b === a || b.startsWith(`${a}/`)
}

export const sameShare = (a: TransferAddress, b: TransferAddress): boolean =>
  a.hostId === b.hostId && a.shareId === b.shareId

const failureOf = (reason: NetTransferFailureReason, detail: string): NetTransferItemFailure => ({
  reason,
  detail,
})

/** A refusal as the failure it is. */
export function failureOfFilesRefusal(refusal: {
  readonly reason: NetTransferFailureReason
  readonly detail?: string
}): NetTransferItemFailure {
  return failureOf(refusal.reason, refusal.detail ?? refusal.reason)
}

const refusalDetail = (
  refusal: NetFilesRefusal | Extract<NetReachListResult, { kind: 'refused' }>,
): string => ('detail' in refusal ? refusal.detail : refusal.reason)

interface Walk {
  readonly items: TransferItemBody[]
  readonly pruneFolders: { sourcePath: string; destPath: string; sourceIndex: number }[]
  unsupported: number
  files: number
  folders: number
  sizeKnown: boolean
  bytes: number
  overflow: boolean
}

function blank(
  jobId: string,
  seq: number,
  fields: Pick<TransferItemBody, 'kind' | 'sourcePath' | 'destPath' | 'mode'> &
    Partial<TransferItemBody>,
): TransferItemBody {
  return {
    itemId: String(seq),
    state: 'pending',
    attempts: 0,
    bytesTotal: null,
    bytesDone: null,
    failure: null,
    conflict: null,
    sourceRemoved: null,
    partial: null,
    jobId,
    seq,
    resolution: null,
    sourceModifiedAt: null,
    sourceIndex: 0,
    ...fields,
  }
}

export async function planTransfer(request: PlanRequest): Promise<PlanOutcome> {
  const { jobId, owner, input, reach, router } = request
  const move = input.operation === 'move'
  const dest = input.destination
  const destRoute = await router(owner, dest.hostId, dest.shareId, dest.path, 'write')
  if (destRoute.kind !== 'route')
    return { kind: 'failed', failure: failureOfFilesRefusal(destRoute) }
  const destListing = await reach.shareList(destRoute.reachNodeId, destRoute.route, destRoute.path)
  if (destListing.kind === 'refused')
    return {
      kind: 'failed',
      failure: failureOf(destListing.reason, `destination folder: ${refusalDetail(destListing)}`),
    }
  const destNames = new Set(destListing.entries.map((entry) => entry.name))

  const walk: Walk = {
    items: [],
    pruneFolders: [],
    unsupported: 0,
    files: 0,
    folders: 0,
    sizeKnown: true,
    bytes: 0,
    overflow: false,
  }
  let current = 0
  const add = (
    fields: Pick<TransferItemBody, 'kind' | 'sourcePath' | 'destPath' | 'mode'> &
      Partial<TransferItemBody>,
  ): TransferItemBody => {
    const item = blank(jobId, walk.items.length, { sourceIndex: current, ...fields })
    walk.items.push(item)
    if (walk.items.length > TRANSFER_MAX_ITEMS_PER_JOB) walk.overflow = true
    return item
  }
  const addFailed = (
    kind: 'file' | 'folder',
    sourcePath: string,
    destPath: string,
    failure: NetTransferItemFailure,
  ): void => {
    if (failure.reason === 'unsupported-entry') walk.unsupported += 1
    add({ kind, sourcePath, destPath, mode: 'copy', state: 'failed', failure })
  }
  const addFile = (src: string, dst: string, entry: NetFileEntry): void => {
    walk.files += 1
    if (entry.size === null) walk.sizeKnown = false
    else walk.bytes += entry.size
    add({
      kind: 'file',
      sourcePath: src,
      destPath: dst,
      mode: 'copy',
      bytesTotal: entry.size,
      sourceModifiedAt: entry.modifiedAt,
    })
  }

  const walkFolder = async (
    route: ShareRoute,
    srcRel: string,
    dstRel: string,
    depth: number,
  ): Promise<void> => {
    walk.folders += 1
    const folder = add({ kind: 'folder', sourcePath: srcRel, destPath: dstRel, mode: 'copy' })
    if (depth >= TRANSFER_MAX_DEPTH) {
      Object.assign(folder, {
        state: 'failed',
        failure: failureOf('too-deep', `deeper than ${TRANSFER_MAX_DEPTH} folders`),
      })
      return
    }
    const listed = await reach.shareList(
      route.reachNodeId,
      route.route,
      resolveSharePath(route.startPath, srcRel),
    )
    if (listed.kind === 'refused') {
      Object.assign(folder, {
        state: 'failed',
        failure: failureOf(listed.reason, refusalDetail(listed)),
      })
      return
    }
    if (move) walk.pruneFolders.push({ sourcePath: srcRel, destPath: dstRel, sourceIndex: current })
    const entries = [...listed.entries].sort((a, b) => a.name.localeCompare(b.name))
    for (const entry of entries) {
      if (walk.overflow || request.isCancelled()) return
      const childSrc = posix.join(srcRel, entry.name)
      const childDst = posix.join(dstRel, entry.name)
      if (entry.kind === 'file') addFile(childSrc, childDst, entry)
      else if (entry.kind === 'folder') await walkFolder(route, childSrc, childDst, depth + 1)
      else
        addFailed(
          'file',
          childSrc,
          childDst,
          failureOf('unsupported-entry', `${entry.kind}: only files and folders are copied`),
        )
    }
  }

  for (const [index, source] of input.sources.entries()) {
    current = index
    if (walk.overflow || request.isCancelled()) break
    const name = posix.basename(source.path)
    const destRel = posix.join(dest.path, name)
    const srcRoute = await router(
      owner,
      source.hostId,
      source.shareId,
      source.path,
      move ? 'write' : 'read',
    )
    if (srcRoute.kind !== 'route') {
      addFailed('file', source.path, destRel, failureOfFilesRefusal(srcRoute))
      continue
    }
    const parent = await reach.shareList(
      srcRoute.reachNodeId,
      srcRoute.route,
      posix.dirname(srcRoute.path),
    )
    if (parent.kind === 'refused') {
      addFailed('file', source.path, destRel, failureOf(parent.reason, refusalDetail(parent)))
      continue
    }
    const entry = parent.entries.find((candidate) => candidate.name === name)
    if (entry === undefined) {
      addFailed('file', source.path, destRel, failureOf('not-found', 'the source is gone'))
      continue
    }
    if (entry.kind !== 'file' && entry.kind !== 'folder') {
      addFailed(
        'file',
        source.path,
        destRel,
        failureOf('unsupported-entry', `${entry.kind}: only files and folders are copied`),
      )
      continue
    }
    if (move && sameShare(source, dest) && !destNames.has(name)) {
      if (entry.kind === 'file') {
        walk.files += 1
        if (entry.size === null) walk.sizeKnown = false
        else walk.bytes += entry.size
      } else walk.folders += 1
      add({
        kind: entry.kind,
        sourcePath: source.path,
        destPath: destRel,
        mode: 'rename',
        bytesTotal: entry.kind === 'file' ? entry.size : null,
        sourceModifiedAt: entry.modifiedAt,
      })
      continue
    }
    if (
      entry.kind === 'folder' &&
      sameShare(source, dest) &&
      posix.normalize(destRel) === posix.normalize(source.path)
    ) {
      addFailed(
        'folder',
        source.path,
        destRel,
        failureOf('exists', 'a folder cannot be copied onto itself'),
      )
      continue
    }
    if (entry.kind === 'file') addFile(source.path, destRel, entry)
    else await walkFolder(srcRoute, source.path, destRel, 0)
  }
  if (request.isCancelled()) return { kind: 'cancelled' }
  // Deepest first: a folder was discovered before everything it holds.
  for (const folder of [...walk.pruneFolders].reverse())
    add({
      kind: 'folder',
      sourcePath: folder.sourcePath,
      destPath: folder.destPath,
      mode: 'prune',
      sourceIndex: folder.sourceIndex,
    })
  if (walk.overflow)
    return {
      kind: 'failed',
      failure: failureOf(
        'too-many-items',
        `more than ${TRANSFER_MAX_ITEMS_PER_JOB} files and folders; nothing was copied`,
      ),
    }
  return {
    kind: 'planned',
    items: walk.items,
    bytesTotal: walk.sizeKnown ? walk.bytes : null,
    files: walk.files,
    folders: walk.folders,
    unsupported: walk.unsupported,
  }
}
