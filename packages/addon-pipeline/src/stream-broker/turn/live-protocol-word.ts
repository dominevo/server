/**
 * The hub's word on the live protocol (planning#1368): `webrtc` when a switched-on TURN provider
 * answers a relay address, `hub` when none does. Kept in memory and refreshed off every request
 * path, so asking for it costs nothing and waits for nobody.
 *
 * A read that failed or took too long, and a provider that is installed but not up yet, say nothing:
 * the word known last stays, and before any was known it is `webrtc`.
 */
import { errMsg, type IScopedLogger, type LiveProtocolDefault } from '@dominevo/types'
import { hasRelay, type TurnServerEntry } from './turn-servers.js'

export const LIVE_PROTOCOL_READ_MAX_MS = 10_000

export interface RegisteredTurnProvider {
  readonly addonId: string
  /** `false`: switched off, it is not asked. */
  readonly isActive: boolean
}

export interface LiveProtocolWordPorts {
  readonly registered: () => Promise<readonly RegisteredTurnProvider[]>
  /** The installed addons that declare `turn-provider`, up or not. */
  readonly declared: () => Promise<readonly string[]>
  /** What the switched-on providers answer. */
  readonly servers: () => Promise<readonly TurnServerEntry[]>
  readonly logger: Pick<IScopedLogger, 'info' | 'warn' | 'debug'>
}

/** `null`: not known, for the reason given. */
type Reading =
  | { readonly word: LiveProtocolDefault }
  | { readonly word: null; readonly waitingFor: readonly string[] }

export class LiveProtocolWord {
  private known: LiveProtocolDefault | null = null
  private running: Promise<void> | null = null
  private again = false

  constructor(private readonly ports: LiveProtocolWordPorts) {}

  current(): LiveProtocolDefault {
    return this.known ?? 'webrtc'
  }

  /** Reads again. Asked while a read runs, one more follows it: it may have read before the change. */
  refresh(): Promise<void> {
    if (this.running !== null) {
      this.again = true
      return this.running
    }
    this.running = this.drain().finally(() => {
      this.running = null
    })
    return this.running
  }

  private async drain(): Promise<void> {
    do {
      this.again = false
      await this.readOnce()
    } while (this.again)
  }

  private async readOnce(): Promise<void> {
    let timer: ReturnType<typeof setTimeout> | undefined
    const late = new Promise<never>((_resolve, reject) => {
      timer = setTimeout(
        () => reject(new Error('the read took too long')),
        LIVE_PROTOCOL_READ_MAX_MS,
      )
    })
    try {
      this.take(await Promise.race([this.read(), late]))
    } catch (err: unknown) {
      this.ports.logger.warn('live protocol: the TURN servers could not be read, the word stays', {
        meta: { error: errMsg(err), liveProtocolDefault: this.current() },
      })
    } finally {
      clearTimeout(timer)
    }
  }

  private async read(): Promise<Reading> {
    const registered = await this.ports.registered()
    const asked = registered.some((provider) => provider.isActive)
    if (asked && hasRelay(await this.ports.servers())) return { word: 'webrtc' }
    const up = new Set(registered.map((provider) => provider.addonId))
    const waitingFor = (await this.ports.declared()).filter((addonId) => !up.has(addonId))
    return waitingFor.length > 0 ? { word: null, waitingFor } : { word: 'hub' }
  }

  private take(reading: Reading): void {
    if (reading.word === null) {
      this.ports.logger.debug('live protocol: a TURN provider is not up, the word stays', {
        meta: { waitingFor: reading.waitingFor, liveProtocolDefault: this.current() },
      })
      return
    }
    if (reading.word === this.known) return
    this.known = reading.word
    this.ports.logger.info('live protocol: the word of this hub', {
      meta: { liveProtocolDefault: reading.word },
    })
  }
}
