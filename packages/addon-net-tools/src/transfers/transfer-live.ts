/** The in-memory side of a running transfer: what the scheduler and the item runners share. */
import { posix } from 'node:path'
import type {
  NetFileEntry,
  NetTransferCounts,
  NetTransferItem,
  NetTransferItemFailure,
  NetTransferJob,
} from '@dominevo/types'
import type { TransferItemBody, TransferJobBody } from './record-kinds.js'

export const ACTIVE_STATES: ReadonlySet<NetTransferJob['state']> = new Set([
  'planning',
  'running',
  'waiting',
  'cancelling',
])

/** A transfer nothing more will happen to without the person's word. */
export const isTerminal = (state: NetTransferJob['state']): boolean => !ACTIVE_STATES.has(state)

export interface LiveJob {
  readonly owner: string
  body: TransferJobBody
  /** Walk order; replaced, never edited in place. */
  items: TransferItemBody[]
  /** An item of this job is being worked on (one at a time per job). */
  busy: boolean
  /** The busy item holds one of the hub's byte lanes. */
  lane: boolean
  controller: AbortController | null
  cancelled: boolean
  destNodeId: string | null
  /** Nodes this job stopped asking: the answer every remaining item gets without a call. */
  dead: Map<string, NetTransferItemFailure>
  strikes: Map<string, number>
  /** Items that never reached a call because their node was dead, by node. */
  neverAttempted: Map<string, number>
  /** Names in a destination folder, by its absolute path; kept in step with what this job wrote. */
  listings: Map<string, Map<string, NetFileEntry>>
  /** Transport-pressure retries so far, by item. */
  pressure: Map<string, number>
  notBefore: Map<string, number>
  lastEmit: number
  emitTimer: ReturnType<typeof setTimeout> | null
}

export function newLive(owner: string, body: TransferJobBody, items: TransferItemBody[]): LiveJob {
  return {
    owner,
    body,
    items,
    busy: false,
    lane: false,
    controller: null,
    cancelled: false,
    destNodeId: null,
    dead: new Map(),
    strikes: new Map(),
    neverAttempted: new Map(),
    listings: new Map(),
    pressure: new Map(),
    notBefore: new Map(),
    lastEmit: 0,
    emitTimer: null,
  }
}

export const NO_COUNTS: NetTransferCounts = {
  pending: 0,
  copying: 0,
  conflict: 0,
  done: 0,
  skipped: 0,
  failed: 0,
  cancelled: 0,
}

export function countsOf(items: readonly TransferItemBody[]): NetTransferCounts {
  const counts = { ...NO_COUNTS }
  for (const item of items) counts[item.state] += 1
  return counts
}

/** Bytes moved so far: finished files plus what the running one has pushed. */
export function bytesDoneOf(items: readonly TransferItemBody[]): number {
  let sum = 0
  for (const item of items) if (item.kind === 'file') sum += item.bytesDone ?? 0
  return sum
}

export const parentOf = (rel: string): string => {
  const parent = posix.dirname(rel)
  return parent === '.' ? '' : parent
}

/** The cap's view of an item: the engine's own bookkeeping stays on the hub. */
export function publicItem(item: TransferItemBody): NetTransferItem {
  const {
    jobId: _jobId,
    seq: _seq,
    mode: _mode,
    resolution: _resolution,
    sourceModifiedAt: _at,
    ...shown
  } = item
  return shown
}

export function publicJob(body: TransferJobBody): NetTransferJob {
  const { owner: _owner, planned: _planned, ...shown } = body
  return shown
}

/** `name.ext` → `name (2).ext`, the first number whose name is free. */
export function keepBothName(name: string, taken: ReadonlySet<string>): string {
  const dot = name.lastIndexOf('.')
  const hasExt = dot > 0
  const stem = hasExt ? name.slice(0, dot) : name
  const ext = hasExt ? name.slice(dot) : ''
  for (let n = 2; ; n += 1) {
    const candidate = `${stem} (${n})${ext}`
    if (!taken.has(candidate)) return candidate
  }
}
