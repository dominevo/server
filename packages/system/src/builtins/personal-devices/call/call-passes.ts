import type { IScopedLogger } from '@dominevo/types'

/**
 * What a call leaves behind for its passes (D1336): one grant ref per (call, phone), and the
 * record of an ANSWERED call, which has to outlive the answer.
 *
 * A ref that was ended is never used again: a phone that may still ask gets a new one. The hub is
 * told the end; a call to it that fails is repeated while a token of the grant could still live.
 */

/** An answered call ends so long after the last pass it gave. */
export const ANSWERED_CALL_IDLE_MS: number = 10 * 60_000
/** And never later than this after the answer. */
export const ANSWERED_CALL_MAX_MS: number = 60 * 60_000
export const GRANT_END_RETRY_MS = 5_000
/** How long the addon's stop waits for the hub to take the ends. */
export const DISPOSE_GRANT_WAIT_MS: number = 3_000
/** A token lives ten minutes: past this there is nothing left to end. */
export const GRANT_END_GIVE_UP_MS: number = 10 * 60_000

export interface CallPassPorts {
  readonly logger: IScopedLogger
  /** `live-view-link.endGrants`. */
  endGrants(refs: readonly string[]): Promise<void>
  newGrantRef(): string
  schedule(ms: number, run: () => Promise<void>): () => void
  now(): number
}

export interface AnsweredCall {
  readonly callId: string
  readonly cameraId: number
  readonly doorbellDeviceId: number
  readonly answeredBy: number
}

interface AnsweredRecord {
  readonly call: AnsweredCall
  readonly ceilingMs: number
  cancel: () => void
}

export class CallPasses {
  private readonly refs = new Map<string, Map<number, string>>()
  private readonly records = new Map<string, AnsweredRecord>()
  private readonly retries = new Set<() => void>()
  /** Per ref: the mints still in flight, and whether it has ever given a token. */
  private readonly uses = new Map<string, { asking: number; given: boolean }>()

  constructor(private readonly ports: CallPassPorts) {}

  /** The grant of this phone for this call, made when it has none. */
  refFor(callId: string, phoneId: number): string {
    const phones = this.refs.get(callId) ?? new Map<number, string>()
    this.refs.set(callId, phones)
    const ref = phones.get(phoneId) ?? this.ports.newGrantRef()
    phones.set(phoneId, ref)
    const use = this.uses.get(ref) ?? { asking: 0, given: false }
    this.uses.set(ref, { ...use, asking: use.asking + 1 })
    return ref
  }

  /** A token was handed out under `ref`: from now on only the call ends it. */
  gave(ref: string): void {
    const use = this.uses.get(ref)
    if (use !== undefined) this.uses.set(ref, { asking: use.asking - 1, given: true })
  }

  /**
   * A mint under `ref` gave no token. The ref is ended when it never gave one and no other mint of
   * it is in flight: a phone that holds a token keeps it.
   */
  unused(callId: string, phoneId: number, ref: string): Promise<void> {
    if (!this.holds(callId, phoneId, ref)) return this.endStale(ref)
    const use = this.uses.get(ref)
    if (use === undefined) return Promise.resolve()
    this.uses.set(ref, { ...use, asking: use.asking - 1 })
    if (use.given || use.asking > 1) return Promise.resolve()
    return this.end(callId, (id) => id === phoneId)
  }

  holds(callId: string, phoneId: number, ref: string): boolean {
    return this.refs.get(callId)?.get(phoneId) === ref
  }

  /** End the grants of the phones `which` picks. Refs are forgotten before the first await. */
  end(callId: string, which: (phoneId: number) => boolean = () => true): Promise<void> {
    const phones = this.refs.get(callId)
    if (phones === undefined) return Promise.resolve()
    const ended = [...phones].filter(([phoneId]) => which(phoneId))
    for (const [phoneId, ref] of ended) {
      phones.delete(phoneId)
      this.uses.delete(ref)
    }
    if (phones.size === 0) this.refs.delete(callId)
    return this.tell(
      ended.map(([, ref]) => ref),
      this.ports.now(),
    )
  }

  /** A mint landed for a grant that was ended meanwhile: end it again. */
  endStale(ref: string): Promise<void> {
    return this.tell([ref], this.ports.now())
  }

  record(callId: string): AnsweredCall | null {
    return this.records.get(callId)?.call ?? null
  }

  answered(call: AnsweredCall): void {
    this.records.get(call.callId)?.cancel()
    const now = this.ports.now()
    this.records.set(call.callId, {
      call,
      ceilingMs: now + ANSWERED_CALL_MAX_MS,
      cancel: this.expireAfter(call.callId, ANSWERED_CALL_IDLE_MS),
    })
  }

  /** A pass was given: the answered call lives on, never past its ceiling. */
  touched(callId: string): void {
    const record = this.records.get(callId)
    if (record === undefined) return
    record.cancel()
    const left = Math.min(ANSWERED_CALL_IDLE_MS, record.ceilingMs - this.ports.now())
    record.cancel = this.expireAfter(callId, Math.max(0, left))
  }

  /** The answered call is over: its record and every grant of it. */
  drop(callId: string): Promise<void> {
    this.records.get(callId)?.cancel()
    this.records.delete(callId)
    return this.end(callId)
  }

  async dispose(): Promise<void> {
    for (const record of this.records.values()) record.cancel()
    this.records.clear()
    await Promise.all([...this.refs.keys()].map((callId) => this.end(callId)))
  }

  /** The addon is gone after this: no end is repeated any more. */
  stopRetrying(): void {
    for (const cancel of this.retries) cancel()
    this.retries.clear()
  }

  private expireAfter(callId: string, ms: number): () => void {
    return this.ports.schedule(ms, async () => {
      const record = this.records.get(callId)
      if (record === undefined) return
      this.ports.logger.info('doorbell call over: the answered call reached its end', {
        tags: { deviceId: record.call.answeredBy },
        meta: { callId, cameraId: record.call.cameraId },
      })
      await this.drop(callId)
    })
  }

  private async tell(refs: readonly string[], since: number): Promise<void> {
    if (refs.length === 0) return
    try {
      await this.ports.endGrants(refs)
    } catch (err: unknown) {
      this.ports.logger.error('doorbell call: the live grants could not be ended, trying again', {
        meta: { grants: refs.length, error: err instanceof Error ? err.message : String(err) },
      })
      if (this.ports.now() - since >= GRANT_END_GIVE_UP_MS) return
      const cancel = this.ports.schedule(GRANT_END_RETRY_MS, async () => {
        this.retries.delete(cancel)
        await this.tell(refs, since)
      })
      this.retries.add(cancel)
    }
  }
}
