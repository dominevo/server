/**
 * The one connection of a page to its hub: when it is made, replaced and let go. It outlives the
 * views, so the next camera finds it open. A view asks for it, and is told why it cannot have it.
 */
import type { DialCarrier } from './carrier'
import { type ConnectionEnd, MediaConnection } from './media-connection'

export type Ticket =
  | { readonly ok: true /** `null`: this page needs none. */; readonly ticket: string | null }
  | { readonly ok: false /** For the log. Never the ticket. */; readonly detail: string }

export type TicketReason = 'warm-up' | 'open' | 'reconnect' | 'new-address'

export interface HubLinkDeps {
  readonly mintTicket: (reason: TicketReason) => Promise<Ticket>
  /** `null`: a page cannot connect to this address. */
  readonly dialerOf: (hubUrl: string, ticket: string | null) => DialCarrier | null
  readonly now?: () => number
}

export type LinkFailure = 'insecure-address' | 'ticket-late' | 'ticket-refused' | 'no-connection'

export type Acquired =
  | {
      readonly ok: true
      readonly connection: MediaConnection
      /** It was open before it was asked for. */
      readonly warm: boolean
    }
  | { readonly ok: false; readonly failure: LinkFailure; readonly detail: string }

export const TICKET_MAX_MS = 1_500
export const CONNECT_MAX_MS = 3_000
/** So much later than that by the time of day: the device slept, and the hub is not to blame. */
const SLEPT_MS = 1_000
/** Long enough to look at another app and come back, short enough to cost no battery. */
export const HIDDEN_CLOSE_MS = 20_000
/** A page that comes back asks whether the hub is still there, and waits this long. */
export const ALIVE_ANSWER_MS = 1_000
/** A hub that could not be connected to is not tried again for so long: the next view need not wait. */
export const SILENT_FOR_MS = 180_000

interface Attempt {
  readonly hubUrl: string
  readonly result: Promise<Acquired>
  connection: MediaConnection | null
  /** The address changed since, maybe back to the same one. */
  isLeft: boolean
}

const failed = (failure: LinkFailure, detail: string): Acquired => ({
  ok: false,
  failure,
  detail,
})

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
  /** The hub did not answer at this address: until then it is not asked. */
  private silentUntil: number | null = null
  private isAway = false
  private closeTimer: ReturnType<typeof setTimeout> | null = null
  private readonly movedTold = new Set<() => void>()
  private readonly now: () => number

  constructor(
    private readonly deps: HubLinkDeps,
    hubUrl: string,
  ) {
    this.hubUrl = hubUrl
    this.now = deps.now ?? ((): number => performance.now())
  }

  /** Makes the connection before anybody needs it. */
  warmUp(): void {
    if (this.current === null && !this.isSilent) void this.attempt('warm-up').result
  }

  /** The connection, open. Only a hub that did not answer is remembered, for a while. */
  async acquire(): Promise<Acquired> {
    const known = this.current
    if (known === null && this.isSilent) return failed('no-connection', 'did not answer before')
    const isReady = known?.connection?.isOpen === true && known.connection.limits !== null
    const attempt = known ?? this.attempt('open')
    const taken = await attempt.result
    // The address changed on the way, or another attempt took the place of this one: that one counts.
    const isReplaced = attempt.isLeft || (this.current !== null && this.current !== attempt)
    if (!taken.ok && isReplaced) return this.acquire()
    return taken.ok ? { ...taken, warm: isReady } : taken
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
    this.silentUntil = null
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
    this.isAway = true
    if (!keep) this.closeTimer = setTimeout(() => this.close(), HIDDEN_CLOSE_MS)
  }

  visible(): void {
    this.stopClosing()
    this.isAway = false
    const connection = this.current?.connection
    if (connection?.isOpen !== true) return
    const askedAt = this.now()
    connection.ping()
    setTimeout(() => {
      if (connection.isOpen && connection.heardAt < askedAt) this.giveUp(connection)
    }, ALIVE_ANSWER_MS)
  }

  close(): void {
    this.stopClosing()
    const old = this.current
    this.current = null
    old?.connection?.close()
    for (const connection of [...this.leaving]) connection.close()
  }

  private get isSilent(): boolean {
    return this.silentUntil !== null && this.now() < this.silentUntil
  }

  /** A page that is away is slow, and an address that was left counts for nothing. */
  private didNotAnswer(attempt: Attempt, dialledAt: number): void {
    // The clock of a page may stand still in its sleep, like its timers. The time of day does not.
    const hasSlept = Date.now() - dialledAt > CONNECT_MAX_MS + SLEPT_MS
    if (this.isAway || hasSlept || this.current !== attempt) return
    this.silentUntil = this.now() + SILENT_FOR_MS
  }

  private stopClosing(): void {
    if (this.closeTimer !== null) clearTimeout(this.closeTimer)
    this.closeTimer = null
  }

  private attempt(reason: TicketReason): Attempt {
    const { hubUrl } = this
    const attempt: Attempt = {
      hubUrl,
      connection: null,
      isLeft: false,
      result: Promise.resolve()
        .then(() => this.connect(attempt, reason))
        .then((taken) => {
          if (!taken.ok && this.current === attempt) this.current = null
          return taken
        }),
    }
    this.current = attempt
    return attempt
  }

  private async connect(attempt: Attempt, reason: TicketReason): Promise<Acquired> {
    const { mintTicket, dialerOf } = this.deps
    if (dialerOf(attempt.hubUrl, null) === null) return failed('insecure-address', '')
    const late = { ok: false, detail: 'late' } as const
    const minted = await within<Ticket>(
      TICKET_MAX_MS,
      mintTicket(reason).catch((): Ticket => ({ ok: false, detail: 'failed' })),
      () => late,
    )
    if (!minted.ok) {
      return failed(minted === late ? 'ticket-late' : 'ticket-refused', minted.detail)
    }
    if (this.current !== attempt) return failed('no-connection', 'given up')
    const dial = dialerOf(attempt.hubUrl, minted.ticket)
    if (dial === null) return failed('insecure-address', '')
    // A browser refuses some sockets while they are being made.
    const dialledAt = Date.now()
    return this.dialled(attempt, dial, dialledAt).catch(() => {
      this.didNotAnswer(attempt, dialledAt)
      return failed('no-connection', 'cannot dial')
    })
  }

  private dialled(attempt: Attempt, dial: DialCarrier, dialledAt: number): Promise<Acquired> {
    return new Promise((resolve) => {
      let isReady = false
      const ended = (end: ConnectionEnd): void => {
        clearTimeout(timer)
        this.leaving.delete(connection)
        if (!isReady && end === 'link') this.didNotAnswer(attempt, dialledAt)
        if (this.current === attempt) this.current = null
        resolve(failed('no-connection', end))
      }
      const connection = new MediaConnection(
        dial,
        {
          ready: () => {
            isReady = true
            clearTimeout(timer)
            resolve({ ok: true, connection, warm: false })
          },
          ended,
        },
        this.now,
      )
      const timer = setTimeout(() => {
        this.didNotAnswer(attempt, dialledAt)
        resolve(failed('no-connection', 'late'))
        connection.close()
      }, CONNECT_MAX_MS)
      attempt.connection = connection
    })
  }
}
