/**
 * Why placement avoids a node, per node (planning#1424, phase 2).
 *
 * Two facts keep a node out of the candidate set: its video decode produced no
 * frames (an EPISODE with a backoff step and a window, owned by
 * `NodeDecodeFailureLedger`) and it has no inference device a camera can run on
 * (the `no-eligible-device` refusal of planning#1435, which has no window). This
 * class is the one place that answers "why, since when, until when, which
 * cameras", and the one that keeps the decode episode across an orchestrator
 * restart.
 *
 * ## The persisted episode
 *
 * Only the OPEN decode episode is stored (`placementEpisodes`, orchestrator-owned
 * settings): reason, since, step, until, the cameras moved, and the journal
 * position (epoch + newest `seq`) it was judged at. A restart restores the ledger
 * from it, so the step is kept, the node stays excluded until its time, and no
 * second notification is sent. Only a first decoded frame (the ledger forgot the
 * node) or the node's removal closes it. A runner that comes up, an agent that
 * comes back and a new journal epoch (the runner restarted) re-admit the node at
 * once and KEEP the step; a new epoch is folded from its start, so a first frame
 * written before the first census is not lost. `sync` writes the difference
 * after every census and a write that failed is retried at the next one — never
 * dropped, and logged.
 *
 * ## A failed read is not "healthy"
 *
 * `read()` answers `null` when the stored episodes could not be loaded, and `[]`
 * only when they were loaded and no node has an open issue. A failed restore also
 * stops `sync` from writing, so a store that could not be read is never
 * overwritten by an empty one (D49, D393).
 */
import type { NodePlacementHealthEntry, NodePlacementIssue } from '@dominevo/types'
import type {
  DecodeJournalPosition,
  NodeDecodeFailureLedger,
  NodeDecodeTransition,
} from './node-decode-failure-ledger.js'
import {
  type PlacementEpisodesBlob,
  StoredPlacementEpisodeSchema,
} from './orchestrator-store-schemas.js'

/**
 * Where the open episodes live. Both calls may throw; the caller treats that as
 * "unknown". The stored value is read UNPARSED: each entry is validated on its
 * own, so one malformed episode costs that node's step and no other's.
 */
export interface PlacementEpisodeStore {
  readonly read: () => Promise<Readonly<Record<string, unknown>>>
  readonly write: (blob: PlacementEpisodesBlob) => Promise<void>
}

export interface NodePlacementHealthDeps {
  readonly now: () => number
  readonly ledger: NodeDecodeFailureLedger
  readonly store: PlacementEpisodeStore
  /** Newest journal entry folded in per node: restored from, and persisted with, the episode. */
  readonly positions: Map<string, DecodeJournalPosition>
  /** A failed read, a malformed entry or a failed write is never silent. */
  readonly warn: (message: string, detail: Readonly<Record<string, string>>) => void
}

interface EpisodeFacts {
  readonly since: number
  readonly until: number
  readonly step: number
  readonly deviceIds: readonly number[]
  readonly couldNotExclude: boolean
  readonly backend: string | null
}

export class NodePlacementHealth {
  private readonly episodes = new Map<string, EpisodeFacts>()
  /** nodeId -> when it first had no usable inference device (in memory: re-derived within seconds of a restart). */
  private readonly noDevice = new Map<string, number>()
  private restored = false
  private lastWritten = '{}'
  /** Nodes re-admitted before the store was read: applied the moment it is. */
  private readonly readmittedBeforeRestore = new Set<string>()
  /** Nodes removed before the store was read: their stored episode is not brought back. */
  private readonly removedBeforeRestore = new Set<string>()

  constructor(private readonly deps: NodePlacementHealthDeps) {}

  /** Load the stored episodes into the ledger. Idempotent; `false` while the store cannot be read. */
  async restore(): Promise<boolean> {
    if (this.restored) return true
    let raw: Readonly<Record<string, unknown>>
    try {
      raw = await this.deps.store.read()
    } catch (error) {
      this.deps.warn('placement episodes could not be read — the open episodes are unknown', {
        error: String(error),
      })
      return false
    }
    const { ledger, positions } = this.deps
    for (const [nodeId, value] of Object.entries(raw)) {
      const parsed = StoredPlacementEpisodeSchema.safeParse(value)
      if (!parsed.success) {
        this.deps.warn('a stored placement episode is malformed — dropped, the others are kept', {
          nodeId,
          error: parsed.error.message,
        })
        continue
      }
      const stored = parsed.data
      if (this.removedBeforeRestore.has(nodeId)) continue
      // A node already judged live (the store was unreadable at first) is not overwritten by older state.
      if (ledger.snapshot(nodeId) !== null || positions.has(nodeId)) continue
      const until = stored.until
      ledger.restore(nodeId, { step: stored.step, excludedUntil: until })
      this.episodes.set(nodeId, {
        since: stored.since,
        until,
        step: stored.step,
        deviceIds: stored.movedDeviceIds ?? [],
        couldNotExclude: stored.couldNotExclude ?? false,
        backend: stored.backend ?? null,
      })
      if (stored.epoch !== undefined && stored.seq !== undefined) {
        positions.set(nodeId, { epoch: stored.epoch, seq: stored.seq })
      }
    }
    for (const nodeId of this.readmittedBeforeRestore) {
      ledger.readmit(nodeId)
      this.noteReadmitted(nodeId)
    }
    this.readmittedBeforeRestore.clear()
    this.removedBeforeRestore.clear()
    // The raw blob, so the first write after a malformed entry replaces it.
    this.lastWritten = JSON.stringify(raw)
    this.restored = true
    return true
  }

  /** The ledger put the node in a window: open or extend its episode. */
  noteExcluded(
    nodeId: string,
    transition: Extract<NodeDecodeTransition, { kind: 'excluded' }>,
    context: { readonly couldNotExclude: boolean; readonly backend: string | null },
  ): void {
    const now = this.deps.now()
    const open = this.episodes.get(nodeId)
    const before = open !== undefined && !transition.firstOfEpisode ? open : undefined
    this.episodes.set(nodeId, {
      since: before?.since ?? now,
      until: now + transition.windowMs,
      step: transition.step,
      deviceIds: [...new Set([...(before?.deviceIds ?? []), ...transition.deviceIds])],
      couldNotExclude: context.couldNotExclude,
      backend: context.backend,
    })
  }

  /** The node went back into placement ahead of its window (a runner start, a blink): the window ends now. */
  noteReadmitted(nodeId: string): void {
    if (!this.restored) this.readmittedBeforeRestore.add(nodeId)
    const open = this.episodes.get(nodeId)
    if (open === undefined) return
    this.episodes.set(nodeId, { ...open, until: Math.min(open.until, this.deps.now()) })
  }

  /** Can the node run a camera at all (the refusal of planning#1435)? Tracks since when it cannot. */
  noteInferenceUsable(nodeId: string, usable: boolean): void {
    if (usable) this.noDevice.delete(nodeId)
    else if (!this.noDevice.has(nodeId)) this.noDevice.set(nodeId, this.deps.now())
  }

  /** The node left: nothing about its devices or its episode is known any more. */
  noteRemoved(nodeId: string): void {
    this.noDevice.delete(nodeId)
    this.episodes.delete(nodeId)
    if (!this.restored) this.removedBeforeRestore.add(nodeId)
  }

  /** The node's runner no longer reports devices: it has no `no-eligible-device` state. */
  forgetInference(nodeId: string): void {
    this.noDevice.delete(nodeId)
  }

  /** The node's open episode found no other runner to move to (so it never left placement). */
  couldNotExclude(nodeId: string): boolean {
    return this.episodes.get(nodeId)?.couldNotExclude === true
  }

  /** Whether the stored episodes were loaded. */
  isRestored(): boolean {
    return this.restored
  }

  private writing: Promise<void> = Promise.resolve()

  /**
   * Write the difference between the ledger's open episodes and what is stored
   * (one write at a time). `false` when the store was not written: unreadable, or
   * the write failed; the next call retries it. Never throws.
   */
  sync(): Promise<boolean> {
    const run = this.writing.then(() => this.writeDifference())
    this.writing = run.then(() => undefined)
    return run
  }

  private async writeDifference(): Promise<boolean> {
    if (!(await this.restore())) return false
    const { ledger, positions } = this.deps
    const open = new Set(ledger.episodeNodeIds())
    for (const nodeId of [...this.episodes.keys()])
      if (!open.has(nodeId)) this.episodes.delete(nodeId)
    const blob: PlacementEpisodesBlob = {}
    for (const nodeId of open) {
      const facts = this.episodes.get(nodeId)
      const state = ledger.snapshot(nodeId)
      if (facts === undefined || state === null) continue
      const position = positions.get(nodeId)
      blob[nodeId] = {
        reason: 'decode-failed',
        since: facts.since,
        step: state.step,
        until: facts.until,
        movedDeviceIds: [...facts.deviceIds],
        couldNotExclude: facts.couldNotExclude,
        backend: facts.backend,
        ...(position === undefined ? {} : { epoch: position.epoch, seq: position.seq }),
      }
    }
    const serialised = JSON.stringify(blob)
    if (serialised === this.lastWritten) return true
    try {
      await this.deps.store.write(blob)
      this.lastWritten = serialised
      return true
    } catch (error) {
      // Kept as unwritten: the next census retries it.
      this.deps.warn('placement episodes could not be written — retried at the next census', {
        error: String(error),
      })
      return false
    }
  }

  /** Per node, why placement avoids it. `null` when the stored episodes could not be read. */
  async read(): Promise<readonly NodePlacementHealthEntry[] | null> {
    if (!(await this.restore())) return null
    const { ledger } = this.deps
    const issues = new Map<string, NodePlacementIssue[]>()
    const add = (nodeId: string, issue: NodePlacementIssue): void => {
      issues.set(nodeId, [...(issues.get(nodeId) ?? []), issue])
    }
    for (const nodeId of ledger.episodeNodeIds()) {
      const facts = this.episodes.get(nodeId)
      if (facts === undefined) continue
      add(nodeId, {
        kind: 'decode-failed',
        since: facts.since,
        until: facts.until,
        excluded: ledger.isExcluded(nodeId) && !facts.couldNotExclude,
        step: facts.step,
        couldNotExclude: facts.couldNotExclude,
        deviceIds: facts.deviceIds,
      })
    }
    for (const [nodeId, since] of this.noDevice) {
      add(nodeId, {
        kind: 'no-eligible-device',
        since,
        until: null,
        excluded: true,
        step: null,
        couldNotExclude: false,
        deviceIds: [],
      })
    }
    return [...issues.entries()]
      .toSorted(([a], [b]) => a.localeCompare(b))
      .map(([nodeId, list]) => ({ nodeId, issues: list }))
  }
}

/** What the per-camera log line says will happen to a camera whose session ended on a decode-failed node. */
export function decodeFailedCameraLine(input: {
  readonly couldNotExclude: boolean
  readonly pinned: boolean
  readonly pinnedPolicy: 'leave-pinned' | 'unpin-and-migrate'
}): string {
  const base = 'camera session ended without a first frame on a decode-failed node'
  if (input.couldNotExclude) return `${base} — it stays, no other runner`
  if (input.pinned && input.pinnedPolicy === 'leave-pinned') {
    return `${base} — it is pinned to the node and stays (pinnedOnDisconnect: leave-pinned)`
  }
  return `${base} — moving it`
}
