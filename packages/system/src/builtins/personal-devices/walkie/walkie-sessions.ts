import {
  type IScopedLogger,
  WALKIE_ATTACH_MS,
  WALKIE_FRAME_BYTES,
  WALKIE_IDLE_MS,
  WALKIE_MAX_MS,
  WALKIE_REPLAY_MAX_FRAMES,
  type WalkieEndReason,
  type WalkieTarget,
} from '@dominevo/types'

/** What a listener of one session is told. */
export type WalkieEvent =
  | { readonly kind: 'frame'; readonly frame: Buffer }
  | { readonly kind: 'ended'; readonly reason: WalkieEndReason }

export type WalkieListener = (event: WalkieEvent) => void

export interface WalkieSession {
  readonly id: string
  readonly sender: { readonly deviceId: number; readonly name: string }
  readonly target: WalkieTarget
  /** Personal device ids woken for this session; each holds one listen token. */
  readonly receivers: readonly number[]
  readonly startedAt: number
}

/** The state of a session as the plane reads it (frames, end, replay). */
interface Live {
  readonly session: WalkieSession
  /** The last {@link WALKIE_REPLAY_MAX_FRAMES} frames: everything from the first one while the session is short. */
  readonly ring: Buffer[]
  readonly listenTokens: Map<string, number>
  readonly listeners: Set<WalkieListener>
  lastFrameAt: number
  /** Whether the sender's socket is on: one per session. */
  senderAttached: boolean
  frames: number
  endedAt: number | null
  endReason: WalkieEndReason | null
}

export type WalkieOpenResult =
  | { readonly kind: 'opened'; readonly session: WalkieSession }
  | { readonly kind: 'busy' }

export interface WalkieOpenInput {
  readonly sender: { readonly deviceId: number; readonly name: string }
  readonly target: WalkieTarget
  readonly receivers: readonly number[]
}

export interface WalkieSessionsPorts {
  readonly now: () => number
  readonly newId: () => string
  readonly logger: IScopedLogger
}

/** How long an ended session stays answerable (a late listener is told `ended`, not "unknown"). */
const ENDED_KEEP_MS = 10_000

function floorKey(target: WalkieTarget): string {
  return target.kind === 'device' ? `device:${target.deviceId}` : `group:${target.groupId}`
}

/**
 * The floors of the walkie plane: one live session per target, the replay ring, the one-shot
 * listen tokens, and the two clocks (idle {@link WALKIE_IDLE_MS}, max {@link WALKIE_MAX_MS}).
 * Pure bookkeeping: time comes in through `now`, and {@link sweep} is what the addon's timer calls.
 */
export class WalkieSessions {
  private readonly byId = new Map<string, Live>()
  private readonly floors = new Map<string, string>()

  constructor(private readonly ports: WalkieSessionsPorts) {}

  open(input: WalkieOpenInput): WalkieOpenResult {
    const key = floorKey(input.target)
    const holder = this.floors.get(key)
    const sending = this.liveOfSender(input.sender.deviceId)
    if (sending !== undefined) {
      // One floor per speaker: a device that is already talking cannot take a second one.
      this.ports.logger.info('walkie refused: the sender already holds a floor', {
        tags: { deviceId: input.sender.deviceId },
        meta: { reason: 'busy', target: key, heldBy: sending },
      })
      return { kind: 'busy' }
    }
    if (holder !== undefined) {
      this.ports.logger.info('walkie refused: the floor is held', {
        tags: { deviceId: input.sender.deviceId },
        meta: { reason: 'busy', target: key, heldBy: holder },
      })
      return { kind: 'busy' }
    }
    const now = this.ports.now()
    const session: WalkieSession = {
      id: this.ports.newId(),
      sender: input.sender,
      target: input.target,
      receivers: input.receivers,
      startedAt: now,
    }
    this.byId.set(session.id, {
      session,
      ring: [],
      listenTokens: new Map(),
      listeners: new Set(),
      lastFrameAt: now,
      senderAttached: false,
      frames: 0,
      endedAt: null,
      endReason: null,
    })
    this.floors.set(key, session.id)
    return { kind: 'opened', session }
  }

  /** The id of the live session this device speaks in, if any. */
  private liveOfSender(deviceId: number): string | undefined {
    for (const [id, live] of this.byId) {
      if (live.endReason === null && live.session.sender.deviceId === deviceId) return id
    }
    return undefined
  }

  /** The sender's socket joins; false when one already did (a second one is refused). */
  attachSender(sessionId: string): boolean {
    const live = this.byId.get(sessionId)
    if (live === undefined || live.endReason !== null || live.senderAttached) return false
    live.senderAttached = true
    return true
  }

  get(sessionId: string): WalkieSession | null {
    return this.byId.get(sessionId)?.session ?? null
  }

  /** Why a session ended, or null while it is live or unknown. */
  endReason(sessionId: string): WalkieEndReason | null {
    return this.byId.get(sessionId)?.endReason ?? null
  }

  /** One token for one receiver of a live session. `token` is what the wake push carries. */
  issueListenToken(sessionId: string, receiverDeviceId: number, token: string): void {
    this.byId.get(sessionId)?.listenTokens.set(token, receiverDeviceId)
  }

  /** A token whose wake did not leave is worthless: it must not open a listener later. */
  revokeListenToken(sessionId: string, token: string): void {
    this.byId.get(sessionId)?.listenTokens.delete(token)
  }

  /** The receiver a token belongs to; a token works ONCE, whatever the answer. */
  redeemListenToken(sessionId: string, token: string): number | null {
    const live = this.byId.get(sessionId)
    if (live === undefined) return null
    const receiver = live.listenTokens.get(token)
    live.listenTokens.delete(token)
    return receiver ?? null
  }

  /** The replay a joining listener hears first, then every live event through `listener`. */
  listen(
    sessionId: string,
    listener: WalkieListener,
  ): { readonly replay: readonly Buffer[]; readonly unsubscribe: () => void } | null {
    const live = this.byId.get(sessionId)
    if (live === undefined) return null
    live.listeners.add(listener)
    return { replay: [...live.ring], unsubscribe: () => live.listeners.delete(listener) }
  }

  /** One frame from the sender; false when it was dropped (ended, or not one frame). */
  pushFrame(sessionId: string, frame: Buffer): boolean {
    const live = this.byId.get(sessionId)
    if (live === undefined || live.endReason !== null) return false
    if (frame.length !== WALKIE_FRAME_BYTES) {
      this.ports.logger.warn('walkie frame dropped: not one 20 ms frame', {
        tags: { deviceId: live.session.sender.deviceId },
        meta: { bytes: frame.length, expected: WALKIE_FRAME_BYTES, sessionId },
      })
      return false
    }
    live.lastFrameAt = this.ports.now()
    live.frames += 1
    live.ring.push(frame)
    if (live.ring.length > WALKIE_REPLAY_MAX_FRAMES) live.ring.shift()
    for (const listener of live.listeners) listener({ kind: 'frame', frame })
    return true
  }

  end(sessionId: string, reason: WalkieEndReason): boolean {
    const live = this.byId.get(sessionId)
    if (live === undefined || live.endReason !== null) return false
    live.endReason = reason
    live.endedAt = this.ports.now()
    if (this.floors.get(floorKey(live.session.target)) === sessionId) {
      this.floors.delete(floorKey(live.session.target))
    }
    live.listenTokens.clear()
    this.ports.logger.info('walkie session ended', {
      tags: { deviceId: live.session.sender.deviceId },
      meta: { sessionId, reason, frames: live.frames, ms: live.endedAt - live.session.startedAt },
    })
    for (const listener of live.listeners) listener({ kind: 'ended', reason })
    live.listeners.clear()
    return true
  }

  /** The device left (removed, credential revoked): every session it sends in or is woken for ends. */
  revoke(deviceId: number): number {
    let ended = 0
    for (const [id, live] of this.byId) {
      if (live.endReason !== null) continue
      if (live.session.sender.deviceId === deviceId || live.session.receivers.includes(deviceId)) {
        if (this.end(id, 'revoked')) ended += 1
      }
    }
    return ended
  }

  /** Ends what ran out of time, forgets what ended long ago. The addon's timer calls it. */
  sweep(): void {
    const now = this.ports.now()
    for (const [id, live] of this.byId) {
      if (live.endReason === null) {
        if (now - live.session.startedAt >= WALKIE_MAX_MS) this.end(id, 'max')
        else if (live.frames === 0) {
          // Nobody spoke yet: the sender is still attaching, so the 3 s idle rule waits.
          if (now - live.session.startedAt >= WALKIE_ATTACH_MS) this.end(id, 'idle')
        } else if (now - live.lastFrameAt >= WALKIE_IDLE_MS) this.end(id, 'idle')
      } else if (live.endedAt !== null && now - live.endedAt >= ENDED_KEEP_MS) {
        this.byId.delete(id)
      }
    }
  }

  /** End everything (shutdown). */
  dispose(): void {
    for (const id of [...this.byId.keys()]) this.end(id, 'revoked')
    this.byId.clear()
    this.floors.clear()
  }
}
