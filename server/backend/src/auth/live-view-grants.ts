/**
 * The live-view grants that are live (D1336): the ALLOW list behind a token that carries a
 * `grantRef`.
 *
 * A live-view token is stateless. One that carries a ref is valid only while this list holds the
 * ref, so whoever minted it can end it before its clock does. The list is in memory: a restarted
 * hub refuses every such token. A ref that was ended is not allowed again while a token of it
 * could still be alive, so a mint that lands after the end cannot bring it back. Whatever a token
 * opened and keeps open is registered with `hold`, and closed when its grant ends.
 *
 * Bounded, swept on use, no timer per entry.
 */
import type { IScopedLogger } from '@dominevo/types'
import { LIVE_VIEW_TOKEN_TTL_SEC } from './live-view-token-ttl.js'

export const LIVE_VIEW_GRANTS_MAX = 1024
/** Ended refs remembered; the oldest is forgotten past it. */
export const LIVE_VIEW_ENDED_MAX = 4096
/** Open things followed under one grant; past it the oldest is closed. */
export const LIVE_VIEW_HOLDS_PER_GRANT = 32

export type GrantCloser = () => unknown

interface Grant {
  expiresAtMs: number
  /** The personal device that asked, so a withdrawn credential ends what it got. */
  readonly holderDeviceId: number | undefined
  readonly holds: Map<string, GrantCloser>
}

export interface LiveViewGrantsOptions {
  readonly now?: () => number
  readonly logger?: IScopedLogger
}

export class LiveViewGrants {
  private readonly live = new Map<string, Grant>()
  /** Ref → until when it is refused: the longest a token minted with it can still verify. */
  private readonly ended = new Map<string, number>()
  private readonly now: () => number
  private logger: IScopedLogger | null

  constructor(options: LiveViewGrantsOptions = {}) {
    this.now = options.now ?? Date.now
    this.logger = options.logger ?? null
  }

  setLogger(logger: IScopedLogger | null): void {
    this.logger = logger
  }

  get size(): number {
    return this.live.size
  }

  /** `false`: not allowed (the ref was ended, or the list is full). */
  allow(ref: string, expiresAtMs: number, holderDeviceId?: number): boolean {
    this.sweep()
    if (this.ended.has(ref)) return false
    const grant = this.live.get(ref)
    if (grant !== undefined) {
      grant.expiresAtMs = Math.max(grant.expiresAtMs, expiresAtMs)
      return true
    }
    if (this.live.size >= LIVE_VIEW_GRANTS_MAX) {
      this.logger?.warn('live view grant refused: too many are live', {
        meta: { grants: this.live.size },
      })
      return false
    }
    this.live.set(ref, { expiresAtMs, holderDeviceId, holds: new Map() })
    return true
  }

  holds(ref: string): boolean {
    const grant = this.live.get(ref)
    return grant !== undefined && grant.expiresAtMs > this.now()
  }

  /**
   * Follow something opened under `ref`; answers how to forget it. Under a ref that is not held
   * it is closed at once.
   */
  hold(ref: string, key: string, close: GrantCloser): () => void {
    const grant = this.live.get(ref)
    if (grant === undefined || !this.holds(ref)) {
      this.run(close)
      return () => {}
    }
    grant.holds.delete(key)
    grant.holds.set(key, close)
    if (grant.holds.size > LIVE_VIEW_HOLDS_PER_GRANT) {
      const oldest = grant.holds.entries().next()
      if (oldest.done !== true) {
        grant.holds.delete(oldest.value[0])
        this.run(oldest.value[1])
      }
    }
    return () => {
      if (grant.holds.get(key) === close) grant.holds.delete(key)
    }
  }

  /** Forget what was followed under `ref` by `key`: it closed by itself. */
  release(ref: string, key: string): void {
    this.live.get(ref)?.holds.delete(key)
  }

  /** End these refs, held or not yet registered; answers how many were held. */
  end(refs: readonly string[]): number {
    this.sweep()
    const until = this.now() + LIVE_VIEW_TOKEN_TTL_SEC * 1000
    let count = 0
    for (const ref of refs) {
      this.ended.delete(ref)
      this.ended.set(ref, until)
      if (this.drop(ref)) count += 1
    }
    while (this.ended.size > LIVE_VIEW_ENDED_MAX) {
      const first = this.ended.keys().next()
      if (first.done === true) break
      this.ended.delete(first.value)
    }
    return count
  }

  endAll(): number {
    return this.end([...this.live.keys()])
  }

  endHeldBy(holderDeviceId: number): number {
    return this.end(
      [...this.live].flatMap(([ref, grant]) =>
        grant.holderDeviceId === holderDeviceId ? [ref] : [],
      ),
    )
  }

  private drop(ref: string): boolean {
    const grant = this.live.get(ref)
    if (grant === undefined) return false
    this.live.delete(ref)
    for (const close of grant.holds.values()) this.run(close)
    return true
  }

  /** A close that fails is logged and never stops the others. */
  private run(close: GrantCloser): void {
    const failed = (error: unknown): void => {
      this.logger?.warn('closing what an ended live view grant had opened failed', {
        meta: { error: error instanceof Error ? error.message : String(error) },
      })
    }
    try {
      void Promise.resolve(close()).catch(failed)
    } catch (error) {
      failed(error)
    }
  }

  private sweep(): void {
    const at = this.now()
    for (const [ref, grant] of this.live) if (grant.expiresAtMs <= at) this.drop(ref)
    for (const [ref, until] of this.ended) if (until <= at) this.ended.delete(ref)
  }
}

const shared = new LiveViewGrants()

/** The hub's one list: the mint writes it, the verifier and the reviews read it. */
export function getLiveViewGrants(): LiveViewGrants {
  return shared
}
