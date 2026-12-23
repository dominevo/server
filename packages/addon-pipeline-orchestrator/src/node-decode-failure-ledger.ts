/**
 * Is a node's video decode wedged, and for how long does placement avoid it?
 * (planning#1424)
 *
 * A node can be online, its streams online and its sessions OPEN, and still
 * decode nothing: a Mac agent's hardware decoder stopped answering and every
 * session placed there ended with `no-first-frame` after 45 s, for ~8 h, with
 * no notification. One camera that never decodes is that camera's problem (a
 * long GOP, a dead dial); the same outcome on two DISTINCT cameras with no
 * session decoding a first frame in between is the node's.
 *
 * The node is excluded from placement for a window that grows on each
 * consecutive failure ({@link NODE_DECODE_BACKOFF_MS}, capped), and re-enters
 * when it ends. A placement there that ends `no-first-frame` again starts the
 * next, longer window straight away: re-admission is the retry, so it needs no
 * second camera. A first frame resets everything. The node is reported, never
 * masked by a software decode.
 *
 * Pure and in memory (the clock is injected): it reads no store, so a failed
 * read cannot exclude a node, and an orchestrator restart forgets it and
 * re-learns from the next outcomes. A node never observed is NOT excluded.
 */
import {
  NODE_DECODE_BACKOFF_MS,
  NODE_DECODE_FAILURE_MIN_CAMERAS,
  NODE_DECODE_FAILURE_WINDOW_MS,
} from './orchestrator-types.js'

/**
 * `no-source-data` is a session that ended with NO compressed packet having
 * arrived: the camera's or the stream's fault, never evidence about the node,
 * so the ledger ignores it (and it never extends an episode either).
 */
export type NodeDecodeOutcome = 'first-frame' | 'no-first-frame' | 'no-source-data'

export type NodeDecodeTransition =
  /** The node just left placement for `windowMs`. `firstOfEpisode` is the only one that notifies. */
  | {
      readonly kind: 'excluded'
      readonly windowMs: number
      readonly step: number
      readonly deviceIds: readonly number[]
      readonly firstOfEpisode: boolean
    }
  /** A session decoded a first frame on a node that had been failing. */
  | { readonly kind: 'recovered' }

interface NodeDecodeState {
  /** deviceId -> when it last ended without a first frame, since the last first frame. */
  failures: Map<number, number>
  /** Failed windows so far in this episode (0 = no episode). */
  step: number
  excludedUntil: number
  /** The window ended and the node is back in the candidate set, not yet announced. */
  readmitPending: boolean
}

/** What of a node's open episode the ledger itself owns (the rest lives with the episode book). */
export interface NodeDecodeEpisodeState {
  readonly step: number
  readonly excludedUntil: number
}

export class NodeDecodeFailureLedger {
  private readonly nodes = new Map<string, NodeDecodeState>()

  constructor(private readonly now: () => number) {}

  /** Fold one session outcome in; returns the transition a caller must act on. */
  observe(
    nodeId: string,
    deviceId: number,
    outcome: NodeDecodeOutcome,
  ): NodeDecodeTransition | null {
    if (outcome === 'no-source-data') return null
    const state = this.nodes.get(nodeId)
    if (outcome === 'first-frame') {
      if (state === undefined) return null
      this.nodes.delete(nodeId)
      return state.step > 0 ? { kind: 'recovered' } : null
    }
    const now = this.now()
    const current = state ?? this.fresh()
    this.nodes.set(nodeId, current)
    // A late report from a session placed before the exclusion changes nothing.
    if (now < current.excludedUntil) return null
    for (const [id, at] of current.failures) {
      if (now - at > NODE_DECODE_FAILURE_WINDOW_MS) current.failures.delete(id)
    }
    current.failures.set(deviceId, now)
    const judged = current.step > 0 || current.failures.size >= NODE_DECODE_FAILURE_MIN_CAMERAS
    if (!judged) return null
    const windowMs =
      NODE_DECODE_BACKOFF_MS[Math.min(current.step, NODE_DECODE_BACKOFF_MS.length - 1)]!
    const deviceIds = [...current.failures.keys()]
    const firstOfEpisode = current.step === 0
    current.step += 1
    current.excludedUntil = now + windowMs
    current.readmitPending = true
    current.failures.clear()
    return { kind: 'excluded', windowMs, step: current.step, deviceIds, firstOfEpisode }
  }

  /** Is the node inside an exclusion window? Unknown nodes are never excluded. */
  isExcluded(nodeId: string): boolean {
    const state = this.nodes.get(nodeId)
    return state !== undefined && this.now() < state.excludedUntil
  }

  /** Nodes whose window has just ended: each is returned once, then the node is a candidate again. */
  takeReadmitted(): readonly string[] {
    const now = this.now()
    const out: string[] = []
    for (const [nodeId, state] of this.nodes) {
      if (state.readmitPending && now >= state.excludedUntil) {
        state.readmitPending = false
        out.push(nodeId)
      }
    }
    return out
  }

  /** Nodes currently inside a window — for the placement log. */
  excludedNodeIds(): readonly string[] {
    return [...this.nodes.keys()].filter((id) => this.isExcluded(id)).toSorted()
  }

  /** Wholly forget a node: its episode is over (a removed node). */
  forget(nodeId: string): void {
    this.nodes.delete(nodeId)
  }

  /**
   * Put the node back in placement NOW but keep the episode: a runner that comes
   * up (or a node that blinks offline) is not proof it decodes, so the next
   * failure is the next, longer window and does not notify again. Only a first
   * frame or a removed node ends the episode.
   */
  readmit(nodeId: string): void {
    const state = this.nodes.get(nodeId)
    if (state === undefined) return
    if (state.step === 0) {
      this.nodes.delete(nodeId)
      return
    }
    state.excludedUntil = 0
    state.readmitPending = false
    state.failures.clear()
  }

  /** The open episode of a node, as it is persisted; `null` when it has none. */
  snapshot(nodeId: string): NodeDecodeEpisodeState | null {
    const state = this.nodes.get(nodeId)
    if (state === undefined || state.step === 0) return null
    return { step: state.step, excludedUntil: state.excludedUntil }
  }

  /** Every node with an open episode (sorted). */
  episodeNodeIds(): readonly string[] {
    return [...this.nodes.keys()].filter((id) => this.snapshot(id) !== null).toSorted()
  }

  /**
   * Re-open a persisted episode after an orchestrator restart. A window that
   * already ended is not announced again as re-admitted.
   */
  restore(nodeId: string, episode: NodeDecodeEpisodeState): void {
    this.nodes.set(nodeId, {
      failures: new Map(),
      step: episode.step,
      excludedUntil: episode.excludedUntil,
      readmitPending: episode.excludedUntil > this.now(),
    })
  }

  private fresh(): NodeDecodeState {
    return { failures: new Map(), step: 0, excludedUntil: 0, readmitPending: false }
  }
}

/** One runner's journal as the load census carries it. */
export interface DecodeJournalAnswer {
  /** Random per runner boot; a changed epoch is a restarted runner. */
  readonly epoch: string
  readonly headSeq: number
  readonly recent: readonly {
    readonly seq: number
    readonly deviceId: number
    readonly outcome: NodeDecodeOutcome
    readonly backend: string | null
  }[]
}

export interface FoldedDecodeTransition {
  /** The journal entry the transition came from. */
  readonly seq: number
  readonly deviceId: number
  readonly backend: string | null
  readonly transition: NodeDecodeTransition
}

/** How far one node's journal has been read: its boot epoch and the newest `seq` folded in. */
export interface DecodeJournalPosition {
  readonly epoch: string
  readonly seq: number
}

/**
 * Fold the entries of `journal` newer than the node's position into the ledger,
 * in order, and remember the new head. The FIRST answer from a node only seeds
 * the position: history from before the orchestrator was looking is not
 * evidence about now. A different EPOCH is a restarted runner: the node is
 * re-admitted (its step is kept) and every entry of the new journal is new, read
 * from its start.
 * A missed census loses nothing: the journal keeps the entries.
 */
export function foldDecodeJournal(
  ledger: NodeDecodeFailureLedger,
  positions: Map<string, DecodeJournalPosition>,
  nodeId: string,
  journal: DecodeJournalAnswer,
): readonly FoldedDecodeTransition[] {
  const seen = positions.get(nodeId)
  positions.set(nodeId, { epoch: journal.epoch, seq: journal.headSeq })
  if (seen === undefined) return []
  const restarted = seen.epoch !== journal.epoch
  // A restarted runner is not proof it decodes: the node is re-admitted with its
  // step kept, and only a first frame in the new journal (read from its start)
  // closes the episode.
  if (restarted) ledger.readmit(nodeId)
  const after = restarted ? 0 : seen.seq
  const out: FoldedDecodeTransition[] = []
  for (const entry of journal.recent) {
    if (entry.seq <= after) continue
    const transition = ledger.observe(nodeId, entry.deviceId, entry.outcome)
    if (transition !== null) {
      out.push({ seq: entry.seq, deviceId: entry.deviceId, backend: entry.backend, transition })
    }
  }
  return out
}
