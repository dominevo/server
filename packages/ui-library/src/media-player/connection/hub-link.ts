/**
 * The one connection of a page to its hub: when it is made, replaced and let go. It outlives the
 * views, so the next camera finds it open. A view asks for it, and is told why it cannot have it.
 */
import { MEDIA_CHANNEL_OPEN_MAX_MS, type MediaFeature } from '@dominevo/types/media-protocol'
import type { CarrierKind, ConnectionPurpose, DialCarrier } from './carrier'
import { type ConnectionEnd, MediaConnection } from './media-connection'
import { RetryPace, STEADY_MS } from './retry-pace'
import { SoundLink } from './sound-link'

/**
 * `switched-off`: the hub said that its operator switched this protocol off. `forbidden`: this person
 * may not have one. `failed`: anything else, also a hub that restarts and does not know the tickets
 * yet; it is worth another try.
 */
export type TicketRefusal = 'switched-off' | 'forbidden' | 'failed'

export type Ticket =
  | { readonly ok: true /** `null`: this page needs none. */; readonly ticket: string | null }
  | {
      readonly ok: false
      readonly why: TicketRefusal
      /** For the log. Never the ticket. */
      readonly detail: string
    }

/** `reconnect`: the last try failed, or the connection ended. It is worth asking the hub why. */
export type TicketReason = 'warm-up' | 'open' | 'reconnect' | 'new-address'

/** What a hub said of itself when it was reached. Good until it is heard again: it may be updated. */
export interface HubWord {
  /** The address it was reached at. */
  readonly hubUrl: string
  /** Empty: an older hub. */
  readonly features: readonly MediaFeature[]
}

export interface HubLinkDeps {
  readonly mintTicket: (reason: TicketReason) => Promise<Ticket>
  /** `null`: a page cannot connect to this address. */
  /**
   * @param purpose of a connection beside the one of the page; it belongs into `mediaSocketUrl`,
   *   and without it there the hub takes the connection for one with pictures.
   */
  readonly dialerOf: (
    hubUrl: string,
    ticket: string | null,
    purpose?: ConnectionPurpose,
  ) => DialCarrier | null
  /** Each time a connection is made. The owner keeps it per hub, to choose before the next one. */
  readonly onHubWord?: (word: HubWord) => void
  readonly now?: () => number
  /** Of the pauses between attempts, 0 to 1. */
  readonly random?: () => number
}

/** What another attempt does not change. */
export type LinkLimit = 'insecure-address'
export type LinkFailure = 'ticket-late' | 'ticket-refused' | 'no-connection' | 'switched-off'

export type Acquired =
  | {
      readonly ok: true
      readonly connection: MediaConnection
      /** It was open before it was asked for. */
      readonly warm: boolean
    }
  | { readonly ok: false; readonly kind: 'cannot'; readonly limit: LinkLimit }
  | { readonly ok: false; readonly kind: 'forbidden'; readonly detail: string }
  | {
      readonly ok: false
      readonly kind: 'failed'
      readonly failure: LinkFailure
      readonly detail: string
      /** The next `acquire` waits that long, unless somebody asks for it at once. */
      readonly againInMs: number
    }

export interface AcquireOptions {
  /** Whoever asked needs it no longer. */
  readonly signal?: AbortSignal
  /** A person waits: do not sit out the pause. */
  readonly atOnce?: boolean
}

export const TICKET_MAX_MS = 1_500
/** From the dial to the `welcome`. */
const CONNECT_MAX_MS = 3_000
/**
 * A data channel is negotiated first. The hub gives that so long and lets a person have few at once,
 * so another one sooner would only be refused.
 */
const CONNECT_MAX_MS_BY: Readonly<Record<CarrierKind, number>> = {
  websocket: CONNECT_MAX_MS,
  datachannel: MEDIA_CHANNEL_OPEN_MAX_MS + CONNECT_MAX_MS,
}
/** Long enough to look at another app and come back, short enough to cost no battery. */
export const HIDDEN_CLOSE_MS = 20_000
/** A page that comes back asks whether the hub is still there, and waits this long. */
export const ALIVE_ANSWER_MS = 1_000
/** A switch is moved by a person: no use in asking after it every second. */
export const SWITCHED_OFF_LEAST_MS = 30_000

interface Attempt {
  readonly hubUrl: string
  readonly result: Promise<Acquired>
  connection: MediaConnection | null
  /** The address changed since, maybe back to the same one. */
  isLeft: boolean
}

const failed = (failure: LinkFailure, detail: string): Acquired => ({
  ok: false,
  kind: 'failed',
  failure,
  detail,
  againInMs: 0,
})
const cannot = (limit: LinkLimit): Acquired => ({ ok: false, kind: 'cannot', limit })

function within<T>(ms: number, work: Promise<T>, late: () => T): Promise<T> {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => resolve(late()), ms)
    work.then(resolve, reject).finally(() => clearTimeout(timer))
  })
}

export class HubLink {
  private current: Attempt | null = null
  private hubUrl: string
  /** Replaced by one at another address, and still with streams. */
  private readonly leaving = new Set<MediaConnection>()
  /** One for all views: they share the attempt, so they share the pause before it. */
  private readonly pace: RetryPace
  private notBefore = 0
  private pauseTimer: ReturnType<typeof setTimeout> | null = null
  private readonly waiting = new Set<() => void>()
  /** The last try failed, or the connection ended by itself. */
  private hasFailed = false
  private wordNow: HubWord | null = null
  private closeTimer: ReturnType<typeof setTimeout> | null = null
  private readonly movedTold = new Set<() => void>()
  private readonly now: () => number
  private soundLink: SoundLink | null = null

  constructor(
    private readonly deps: HubLinkDeps,
    hubUrl: string,
  ) {
    this.hubUrl = hubUrl
    this.now = deps.now ?? ((): number => performance.now())
    this.pace = new RetryPace(deps.random)
  }

  /**
   * The connection for sound alone, beside this one. It belongs to this link and goes where it goes:
   * to another address, and closed with it, as for a page that stays hidden.
   */
  get sound(): SoundLink {
    this.soundLink ??= new SoundLink({
      makeLink: () => {
        const { mintTicket, dialerOf, random } = this.deps
        const forSound: HubLinkDeps['dialerOf'] = (hubUrl, ticket) =>
          dialerOf(hubUrl, ticket, 'sound')
        const own = { mintTicket, dialerOf: forSound, now: this.now }
        return new HubLink(random === undefined ? own : { ...own, random }, this.hubUrl)
      },
      hubWord: () => this.wordNow,
      address: () => this.hubUrl,
      now: this.now,
    })
    return this.soundLink
  }

  /** What keeps any view at this address from this protocol. */
  get limit(): LinkLimit | null {
    return this.deps.dialerOf(this.hubUrl, null) === null ? 'insecure-address' : null
  }

  /** The last word of the hub at this address, also when the connection is gone. `null`: none yet. */
  get hubWord(): HubWord | null {
    return this.wordNow
  }

  /** Until the next attempt. 0: it may be made now. */
  get pauseMs(): number {
    return Math.max(0, Math.ceil(this.notBefore - this.now()))
  }

  /** Makes the connection before anybody needs it. */
  warmUp(): void {
    if (this.current !== null || this.limit !== null || this.pauseMs > 0) return
    void this.attempt('warm-up').result
  }

  /** The connection, open. After a failure it is made once for everybody who waits, after a pause. */
  async acquire(options: AcquireOptions = {}): Promise<Acquired> {
    const { signal, atOnce = false } = options
    while (!atOnce && this.current === null && this.pauseMs > 0) {
      await this.pauseIsOver(signal)
      if (signal?.aborted === true) return failed('no-connection', 'given up')
    }
    const { limit, current: known } = this
    if (limit !== null) return cannot(limit)
    const isReady = known?.connection?.isOpen === true && known.connection.limits !== null
    const attempt = known ?? this.attempt('open')
    const taken = await attempt.result
    // The address changed on the way, or another attempt took the place of this one: that one counts.
    const isReplaced = attempt.isLeft || (this.current !== null && this.current !== attempt)
    if (!taken.ok && isReplaced) return this.acquire(options)
    return taken.ok ? { ...taken, warm: isReady } : taken
  }

  /** The network is back, or a person asks: no pause, and it starts from the beginning. */
  tryNow(): void {
    this.pace.reset()
    this.notBefore = 0
    this.endPause()
    const connection = this.current?.connection
    if (connection?.isOpen !== true) return
    const askedAt = this.now()
    connection.ping()
    setTimeout(() => {
      if (connection.isOpen && connection.heardAt < askedAt) this.giveUp(connection)
    }, ALIVE_ANSWER_MS)
  }

  /** This connection does not answer: the next `acquire` gets another one. */
  giveUp(connection: MediaConnection): void {
    connection.close()
    if (this.current?.connection === connection) this.current = null
  }

  /**
   * The same hub at another address. The streams of the old connection go on until the views have
   * moved them; they are told now.
   */
  moveTo(hubUrl: string): void {
    if (hubUrl === this.hubUrl) return
    this.hubUrl = hubUrl
    this.wordNow = null
    this.soundLink?.moved(hubUrl)
    this.hasFailed = false
    this.pace.reset()
    this.notBefore = 0
    this.endPause()
    const old = this.current
    if (old === null) return
    old.isLeft = true
    this.current = null
    const connection = old.connection
    if (this.movedTold.size === 0) {
      connection?.close()
      return
    }
    if (connection !== null) this.leaving.add(connection)
    const next = this.attempt('new-address')
    void next.result.then((taken) => {
      // Without a new connection the old one is as good as any, for the streams that are on it.
      if (taken.ok) for (const told of [...this.movedTold]) told()
      connection?.leave()
    })
  }

  /** @returns stops telling. */
  onMoved(told: () => void): () => void {
    this.movedTold.add(told)
    return () => {
      this.movedTold.delete(told)
    }
  }

  /** @param keep the picture is watched outside the page. */
  hidden(keep: boolean): void {
    this.stopClosing()
    if (!keep) this.closeTimer = setTimeout(() => this.close(), HIDDEN_CLOSE_MS)
  }

  visible(): void {
    this.stopClosing()
    this.tryNow()
  }

  close(): void {
    this.stopClosing()
    this.soundLink?.close()
    const old = this.current
    this.current = null
    old?.connection?.close()
    for (const connection of [...this.leaving]) connection.close()
  }

  private heard(word: HubWord): void {
    if (word.hubUrl === this.hubUrl) this.wordNow = word
    this.deps.onHubWord?.(word)
  }

  private failedOnce(leastMs = 0): void {
    this.hasFailed = true
    this.notBefore = this.now() + this.pace.next(leastMs)
  }

  private pauseIsOver(signal: AbortSignal | undefined): Promise<void> {
    return new Promise((resolve) => {
      const done = (): void => {
        signal?.removeEventListener('abort', done)
        this.waiting.delete(done)
        if (this.waiting.size === 0) this.stopPauseTimer()
        resolve()
      }
      if (signal?.aborted === true) return resolve()
      signal?.addEventListener('abort', done)
      this.waiting.add(done)
      this.pauseTimer ??= setTimeout(() => this.endPause(), this.pauseMs)
    })
  }

  private endPause(): void {
    this.stopPauseTimer()
    for (const done of [...this.waiting]) done()
  }

  private stopPauseTimer(): void {
    if (this.pauseTimer !== null) clearTimeout(this.pauseTimer)
    this.pauseTimer = null
  }

  private stopClosing(): void {
    if (this.closeTimer !== null) clearTimeout(this.closeTimer)
    this.closeTimer = null
  }

  private attempt(first: TicketReason): Attempt {
    const { hubUrl } = this
    const reason = this.hasFailed ? 'reconnect' : first
    const attempt: Attempt = {
      hubUrl,
      connection: null,
      isLeft: false,
      result: Promise.resolve()
        .then(() => this.connect(attempt, reason))
        .then((taken) => this.settled(attempt, taken)),
    }
    this.current = attempt
    this.endPause()
    return attempt
  }

  /** An attempt that was closed, or left for another address, says nothing of the hub. */
  private settled(attempt: Attempt, taken: Acquired): Acquired {
    if (taken.ok) return taken
    if (this.current === attempt) {
      this.current = null
      if (taken.kind === 'failed') {
        this.failedOnce(taken.failure === 'switched-off' ? SWITCHED_OFF_LEAST_MS : 0)
      }
    }
    return taken.kind === 'failed' ? { ...taken, againInMs: this.pauseMs } : taken
  }

  private async connect(attempt: Attempt, reason: TicketReason): Promise<Acquired> {
    const { mintTicket, dialerOf } = this.deps
    const late = { ok: false, why: 'failed', detail: 'late' } as const
    const minted = await within<Ticket>(
      TICKET_MAX_MS,
      mintTicket(reason).catch((): Ticket => ({ ok: false, why: 'failed', detail: 'failed' })),
      () => late,
    )
    if (!minted.ok) {
      if (minted.why === 'switched-off') return failed('switched-off', minted.detail)
      if (minted.why === 'forbidden') return { ok: false, kind: 'forbidden', detail: minted.detail }
      return failed(minted === late ? 'ticket-late' : 'ticket-refused', minted.detail)
    }
    if (this.current !== attempt) return failed('no-connection', 'given up')
    const dial = dialerOf(attempt.hubUrl, minted.ticket)
    if (dial === null) return cannot('insecure-address')
    // A browser refuses some sockets while they are being made.
    return this.dialled(attempt, dial).catch(() => failed('no-connection', 'cannot dial'))
  }

  private dialled(attempt: Attempt, dial: DialCarrier): Promise<Acquired> {
    return new Promise((resolve) => {
      let isReady = false
      const ended = (end: ConnectionEnd): void => {
        clearTimeout(timer)
        this.leaving.delete(connection)
        if (isReady && this.current === attempt) {
          this.current = null
          if (this.now() - connection.since >= STEADY_MS) this.pace.reset()
          this.failedOnce()
        }
        resolve(failed('no-connection', end))
      }
      const connection = new MediaConnection(
        dial,
        {
          ready: () => {
            isReady = true
            if (this.current === attempt) this.hasFailed = false
            clearTimeout(timer)
            this.heard({ hubUrl: attempt.hubUrl, features: connection.features })
            resolve({ ok: true, connection, warm: false })
          },
          ended,
        },
        this.now,
      )
      const timer = setTimeout(() => {
        resolve(failed('no-connection', 'late'))
        connection.close()
      }, CONNECT_MAX_MS_BY[connection.carrierKind])
      attempt.connection = connection
    })
  }
}
