/**
 * The one connection of a page to its hub: when it is made, replaced and let go. It outlives the
 * views, so the next camera finds it open. A view asks for it, and is told why it cannot have it.
 */
import type { DialCarrier } from './carrier'
import { MediaConnection } from './media-connection'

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
/** Long enough to look at another app and come back, short enough to cost no battery. */
export const HIDDEN_CLOSE_MS = 20_000
/** A page that comes back asks whether the hub is still there, and waits this long. */
export const ALIVE_ANSWER_MS = 1_000

interface Attempt {
  readonly hubUrl: string
  readonly result: Promise<Acquired>
  connection: MediaConnection | null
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
    if (this.current === null) void this.attempt('warm-up').result
  }

  /** The connection, open. A failure is not kept: the next call tries again. */
  async acquire(): Promise<Acquired> {
    const known = this.current
    const isReady = known?.connection?.isOpen === true && known.connection.limits !== null
    const taken = await (known ?? this.attempt('open')).result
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
    const old = this.current
    if (old === null) return
    this.current = null
    const connection = old.connection
    if (this.movedTold.size === 0 || connection === null) {
      connection?.close()
      return
    }
    const next = this.attempt('new-address')
    void next.result.then((taken) => {
      // Without a new connection the old one is as good as any.
      if (!taken.ok) return
      for (const told of [...this.movedTold]) told()
    })
  }

  /** @returns stops telling. */
  onMoved(told: () => void): () => void {
    this.movedTold.add(told)
    return () => {
      this.movedTold.delete(told)
    }
  }

  isCurrent(connection: MediaConnection): boolean {
    return this.current?.connection === connection
  }

  /** @param keep the picture is watched outside the page. */
  hidden(keep: boolean): void {
    this.stopClosing()
    if (!keep) this.closeTimer = setTimeout(() => this.close(), HIDDEN_CLOSE_MS)
  }

  visible(): void {
    this.stopClosing()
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
    return this.dialled(attempt, dial)
  }

  private dialled(attempt: Attempt, dial: DialCarrier): Promise<Acquired> {
    return new Promise((resolve) => {
      const timer = setTimeout(() => {
        resolve(failed('no-connection', 'late'))
        connection.close()
      }, CONNECT_MAX_MS)
      const connection = new MediaConnection(
        dial,
        {
          ready: () => {
            clearTimeout(timer)
            resolve({ ok: true, connection, warm: false })
          },
          ended: (end) => {
            clearTimeout(timer)
            if (this.current === attempt) this.current = null
            resolve(failed('no-connection', end))
          },
        },
        this.now,
      )
      attempt.connection = connection
    })
  }
}
