import { randomUUID } from 'node:crypto'
import {
  EpisodeTracker,
  errMsg,
  type UnifiedBrokerStatus,
  type IScopedLogger,
} from '@dominevo/types'

type BrokerStatus = UnifiedBrokerStatus
import { sameConnection, type EspBrokerEntry, type EspConnection } from './config.js'
import { reconnectDelayMs } from './esphome-backoff.js'
import { espLinkHub, type EspLinkHub } from './esphome-link-hub.js'
import {
  EspLinkError,
  isPermanentFailure,
  type EspFailureReason,
  type EspLink,
  type EspLinkFactory,
} from './esphome-link.js'
import { isMdnsHostname, resolveMdnsHost } from './esphome-mdns.js'

/** Starts a one-shot timer and returns its cancel. Injected so the schedule is testable. */
export type EspScheduler = (run: () => void, delayMs: number) => () => void

export const ESP_BROKER_KIND = 'esphome'

/** Broker row as the `broker` cap reports it (the owning addon id is stamped by the provider). */
export interface EspBrokerInfo {
  readonly id: string
  readonly name: string
  readonly kind: typeof ESP_BROKER_KIND
  readonly status: BrokerStatus
  readonly info: Record<string, unknown>
  readonly lastCheckedAt: number | null
  readonly error: string | null
}

export interface EspRegistryDeps {
  readonly factory: EspLinkFactory
  readonly logger: IScopedLogger
  readonly hub?: EspLinkHub
  readonly schedule?: EspScheduler
  /** 0..1, for the reconnect jitter. */
  readonly random?: () => number
  /** Turns a `.local` name into an address; defaults to an mDNS A query. */
  readonly resolveHost?: (hostname: string) => Promise<string>
  readonly onConnected?: (brokerId: string) => void
  readonly onDisconnected?: (brokerId: string) => void
  /**
   * Fires each time a board stops on a failure the operator must fix (no retry
   * is scheduled). Telemetry for the caller: the board's own state is already
   * recorded, and nothing here waits on the callback.
   */
  readonly onPermanentFailure?: (brokerId: string, reason: EspFailureReason) => void
  /**
   * A connect succeeded on an address, or with a name, the stored entry does
   * not hold yet. The session already runs on the new values; the caller
   * persists them into the board's row.
   */
  readonly onAddressLearned?: (brokerId: string, address: EspLearnedAddress) => void
  /** The container device of a board, for the `deviceId` tag of every broker log line. */
  readonly deviceIdFor?: (brokerId: string) => number | undefined
}

/** The `deviceId` tag of a broker log line, once the container device exists. */
export interface EspLogTags {
  readonly tags?: { readonly deviceId: number }
}

/** What a connect taught about a board: the address that answered and its `.local` name. */
export interface EspLearnedAddress {
  readonly host: string
  readonly mdnsName: string
}

/** The failures an address can recover from by trying the board's other address. */
const ADDRESS_FAILURES: ReadonlySet<EspFailureReason> = new Set([
  'unreachable',
  'timeout',
  'refused',
])

const defaultSchedule: EspScheduler = (run, delayMs) => {
  const timer = setTimeout(run, delayMs)
  // not-a-state-poll: reconnect backoff of the board link, reads no state
  timer.unref()
  return () => clearTimeout(timer)
}

function statusForReason(reason: EspFailureReason): BrokerStatus {
  switch (reason) {
    case 'encryption-key-missing':
    case 'encryption-key-invalid':
    case 'encryption-required':
    case 'auth':
      return 'auth-failed'
    case 'refused':
    case 'timeout':
    case 'unreachable':
      return 'unreachable'
    case 'incompatible':
    case 'error':
      return 'error'
  }
}

/**
 * Remove every secret of a connection from a message. The wire library never
 * puts the key in a message, but a log or an error shown to the operator is
 * the one place a leak is permanent, so the registry does not rely on it.
 */
export function scrubSecrets(text: string, connection: Readonly<EspConnection>): string {
  let out = text
  for (const secret of [connection.noisePsk, connection.password]) {
    if (secret.length > 0) out = out.split(secret).join('[redacted]')
  }
  return out
}

/** One board: the session, its status and its own bounded reconnect loop. */
class BoardSession {
  status: BrokerStatus = 'disconnected'
  error: string | null = null
  lastCheckedAt: number | null = null
  info: Record<string, unknown> = {}

  private link: EspLink | null = null
  private unsubClose: (() => void) | null = null
  private cancelRetry: (() => void) | null = null
  private abort: AbortController | null = null
  private attempt = 0
  /** One unreachable board is one episode in the log, not one line per retry. */
  private episode = new EpisodeTracker<string>()
  private stopped = true
  /** Bumped on every start/stop so a late result of an older attempt is ignored. */
  private generation = 0

  constructor(
    readonly id: string,
    public name: string,
    public connection: EspConnection,
    public integrationId: string | undefined,
    private readonly deps: Required<
      Pick<EspRegistryDeps, 'factory' | 'logger' | 'hub' | 'schedule' | 'random'>
    > &
      Pick<
        EspRegistryDeps,
        | 'onConnected'
        | 'onDisconnected'
        | 'onPermanentFailure'
        | 'resolveHost'
        | 'onAddressLearned'
        | 'deviceIdFor'
      >,
  ) {}

  get connected(): boolean {
    return this.status === 'connected'
  }

  currentLink(): EspLink | null {
    return this.link
  }

  start(): void {
    this.stopped = false
    this.attempt = 0
    void this.connect()
  }

  async stop(): Promise<void> {
    this.stopped = true
    this.generation += 1
    this.cancelRetry?.()
    this.cancelRetry = null
    this.episode = new EpisodeTracker<string>()
    this.abort?.abort()
    this.abort = null
    await this.dropLink()
    this.status = 'disconnected'
  }

  async restart(connection: EspConnection): Promise<void> {
    await this.stop()
    this.connection = connection
    this.error = null
    this.start()
  }

  private async connect(): Promise<void> {
    const generation = ++this.generation
    this.status = 'connecting'
    this.abort = new AbortController()
    const { logger } = this.deps
    try {
      const { link, address } = await this.dial(this.connection, this.abort.signal)
      if (this.stopped || generation !== this.generation) {
        await link.close()
        return
      }
      this.adopt(link, address)
    } catch (err: unknown) {
      if (this.stopped || generation !== this.generation) return
      const failure = err instanceof EspLinkError ? err : new EspLinkError('error', errMsg(err))
      this.fail(failure)
      const step = this.episode.observe(this.id, failure.reason)
      const extras = {
        ...this.tags(),
        meta: { brokerId: this.id, reason: failure.reason, error: this.error },
      }
      if (step.kind === 'repeat') logger.debug('esphome: board connection still failing', extras)
      else if (step.kind === 'continuing')
        logger.warn('esphome: board connection still failing', {
          ...extras,
          meta: { ...extras.meta, failingForMs: step.durationMs, failedAttempts: step.repeats + 1 },
        })
      else logger.warn('esphome: board connection failed', extras)
    }
  }

  /** Tags for a broker log line: the container device, once it exists. */
  private tags(): EspLogTags {
    const deviceId = this.deps.deviceIdFor?.(this.id)
    return deviceId === undefined ? {} : { tags: { deviceId } }
  }

  /**
   * One attempt. The stored `host` is dialled first (the IP once known); the
   * board's `.local` name is the fallback when that address does not answer.
   * A `.local` host (a board stored before the IP was known) is resolved first.
   * Nothing of the resolution is kept: a reconnect starts from the stored entry.
   */
  private async dial(
    connection: EspConnection,
    signal: AbortSignal,
  ): Promise<{ readonly link: EspLink; readonly address: string }> {
    const { factory, logger } = this.deps
    if (isMdnsHostname(connection.host)) {
      const address = await this.resolveName(connection.host)
      const link = await factory.open({ ...connection, host: address }, signal, logger)
      return { link, address }
    }
    try {
      const link = await factory.open(connection, signal, logger)
      return { link, address: connection.host }
    } catch (err: unknown) {
      const name = connection.mdnsName
      if (
        !(err instanceof EspLinkError) ||
        !(ADDRESS_FAILURES.has(err.reason) || isPermanentFailure(err.reason)) ||
        name === undefined ||
        name.length === 0 ||
        signal.aborted
      ) {
        throw err
      }
      let address: string
      try {
        address = await this.resolveName(name)
      } catch (nameErr: unknown) {
        // A key or auth failure is the answer of a board that IS there: with no
        // name to find another, it stays the failure the operator must act on.
        if (isPermanentFailure(err.reason)) throw err
        throw new EspLinkError(
          err.reason,
          `ip ${connection.host} unreachable (${err.message}); mDNS name ${name} did not answer (${errMsg(nameErr)})`,
        )
      }
      if (address === connection.host) throw err
      const link = await factory.open({ ...connection, host: address }, signal, logger)
      return { link, address }
    }
  }

  private async resolveName(hostname: string): Promise<string> {
    const resolveHost = this.deps.resolveHost ?? resolveMdnsHost
    try {
      const address = await resolveHost(hostname)
      this.deps.logger.info('esphome: resolved board hostname over mDNS', {
        ...this.tags(),
        meta: { brokerId: this.id, hostname, address },
      })
      return address
    } catch (err: unknown) {
      throw new EspLinkError('unreachable', errMsg(err))
    }
  }

  /**
   * After a connect: when it answered on an address, or taught a name, the
   * stored entry does not hold, the session adopts them and the owner of the
   * board list persists them. This is how a `.local`-only board becomes
   * IP + name the first time mDNS answers.
   */
  private learnAddress(address: string, boardName: string): void {
    const stored = this.connection
    const name = this.nameOf(stored, boardName)
    if (address === stored.host && name === (stored.mdnsName ?? '')) return
    const previous = stored.host
    this.connection = { ...stored, host: address, mdnsName: name }
    this.deps.logger.info('esphome: board address learned', {
      ...this.tags(),
      meta: {
        brokerId: this.id,
        oldHost: previous,
        newHost: address,
        mdnsName: name,
      },
    })
    this.deps.onAddressLearned?.(this.id, { host: address, mdnsName: name })
  }

  private nameOf(stored: EspConnection, boardName: string): string {
    if (isMdnsHostname(stored.host)) return stored.host
    if (stored.mdnsName !== undefined && stored.mdnsName.length > 0) return stored.mdnsName
    return boardName.length > 0 ? `${boardName}.local` : ''
  }

  private adopt(link: EspLink, address: string): void {
    this.link = link
    this.attempt = 0
    this.error = null
    this.status = 'connected'
    this.lastCheckedAt = Date.now()
    const board = link.info()
    this.info = {
      name: board.name,
      model: board.model,
      esphomeVersion: board.esphomeVersion,
      encrypted: board.encrypted,
      entityCount: link.entities().length,
    }
    this.unsubClose = link.onClose((cause) => this.onClosed(link, cause))
    this.deps.hub.attach(this.id, link)
    const ended = this.episode.end(this.id)
    this.deps.logger.info('esphome: board connected', {
      ...this.tags(),
      meta: {
        brokerId: this.id,
        entityCount: link.entities().length,
        ...(ended === null
          ? {}
          : { unreachableForMs: ended.durationMs, failedAttempts: ended.repeats + 1 }),
      },
    })
    this.learnAddress(address, board.name)
    this.deps.onConnected?.(this.id)
  }

  private onClosed(link: EspLink, cause: EspLinkError | null): void {
    if (this.link !== link) return
    this.unsubClose = null
    this.link = null
    this.deps.hub.detach(this.id)
    this.deps.onDisconnected?.(this.id)
    if (this.stopped) return
    this.fail(cause ?? new EspLinkError('unreachable', 'connection closed'))
    this.episode.observe(this.id, cause?.reason ?? 'closed')
    this.deps.logger.warn('esphome: board connection lost', {
      ...this.tags(),
      meta: {
        brokerId: this.id,
        reason: cause?.reason ?? 'closed',
        error: this.error,
      },
    })
  }

  /** Record the failure and, unless the operator must act, schedule the next attempt. */
  private fail(failure: EspLinkError): void {
    this.status = statusForReason(failure.reason)
    this.error = scrubSecrets(failure.message, this.connection)
    this.lastCheckedAt = Date.now()
    if (isPermanentFailure(failure.reason)) {
      this.deps.onPermanentFailure?.(this.id, failure.reason)
      return
    }
    const delay = reconnectDelayMs(this.attempt, this.deps.random())
    this.attempt += 1
    this.cancelRetry = this.deps.schedule(() => {
      this.cancelRetry = null
      if (!this.stopped) void this.connect()
    }, delay)
  }

  private async dropLink(): Promise<void> {
    const link = this.link
    if (link === null) return
    this.unsubClose?.()
    this.unsubClose = null
    this.link = null
    this.deps.hub.detach(this.id)
    try {
      await link.close()
    } catch (err: unknown) {
      this.deps.logger.warn('esphome: closing the board session failed', {
        ...this.tags(),
        meta: {
          brokerId: this.id,
          error: scrubSecrets(errMsg(err), this.connection),
        },
      })
    }
    this.deps.onDisconnected?.(this.id)
  }
}

/** Every configured board and its live session. */
export class EspBrokerRegistry {
  private readonly sessions = new Map<string, BoardSession>()
  private readonly shared: ConstructorParameters<typeof BoardSession>[4]

  constructor(deps: EspRegistryDeps) {
    this.shared = {
      factory: deps.factory,
      logger: deps.logger,
      hub: deps.hub ?? espLinkHub,
      schedule: deps.schedule ?? defaultSchedule,
      random: deps.random ?? Math.random,
      ...(deps.resolveHost !== undefined ? { resolveHost: deps.resolveHost } : {}),
      ...(deps.onConnected !== undefined ? { onConnected: deps.onConnected } : {}),
      ...(deps.onDisconnected !== undefined ? { onDisconnected: deps.onDisconnected } : {}),
      ...(deps.onPermanentFailure !== undefined
        ? { onPermanentFailure: deps.onPermanentFailure }
        : {}),
      ...(deps.onAddressLearned !== undefined ? { onAddressLearned: deps.onAddressLearned } : {}),
      ...(deps.deviceIdFor !== undefined ? { deviceIdFor: deps.deviceIdFor } : {}),
    }
  }

  /** Start a session for every persisted board. Does not wait for the boards to answer. */
  restore(entries: readonly EspBrokerEntry[]): void {
    for (const entry of entries) {
      if (this.sessions.has(entry.id)) continue
      this.startSession(entry.id, entry.name, entry.connection, entry.integrationId)
    }
  }

  async createEntry(
    name: string,
    connection: EspConnection,
    options: { readonly id?: string; readonly integrationId?: string } = {},
  ): Promise<EspBrokerEntry> {
    const id = options.id ?? `esp_${randomUUID().slice(0, 8)}`
    if (this.sessions.has(id)) throw new Error(`ESPHome board '${id}' already exists`)
    this.startSession(id, name, connection, options.integrationId)
    return {
      id,
      name,
      connection,
      ...(options.integrationId !== undefined ? { integrationId: options.integrationId } : {}),
    }
  }

  async updateEntry(id: string, connection: EspConnection): Promise<void> {
    const session = this.sessions.get(id)
    if (session === undefined) throw new Error(`unknown ESPHome board '${id}'`)
    // Another address may be another board: what was kept was meant for the one it had.
    this.shared.hub.forget(id)
    await session.restart(connection)
  }

  async removeEntry(id: string): Promise<void> {
    const session = this.sessions.get(id)
    if (session === undefined) return
    this.shared.hub.forget(id)
    await session.stop()
    this.sessions.delete(id)
  }

  /** Stamp the integration FK onto a board without touching its session. */
  linkIntegration(id: string, integrationId: string): void {
    const session = this.sessions.get(id)
    if (session !== undefined) session.integrationId = integrationId
  }

  get(id: string): EspBrokerInfo | null {
    const session = this.sessions.get(id)
    return session === undefined ? null : this.describe(session)
  }

  list(): EspBrokerInfo[] {
    return [...this.sessions.values()].map((s) => this.describe(s))
  }

  getConnection(id: string): EspConnection | null {
    return this.sessions.get(id)?.connection ?? null
  }

  getLink(id: string): EspLink | null {
    return this.sessions.get(id)?.currentLink() ?? null
  }

  size(): number {
    return this.sessions.size
  }

  connectedCount(): number {
    return [...this.sessions.values()].filter((s) => s.connected).length
  }

  async shutdown(): Promise<void> {
    for (const session of this.sessions.values()) {
      this.shared.hub.forget(session.id)
      await session.stop()
    }
    this.sessions.clear()
  }

  hasSameConnection(id: string, connection: Readonly<EspConnection>): boolean {
    const current = this.getConnection(id)
    return current !== null && sameConnection(current, connection)
  }

  private startSession(
    id: string,
    name: string,
    connection: EspConnection,
    integrationId: string | undefined,
  ): void {
    const session = new BoardSession(id, name, connection, integrationId, this.shared)
    this.sessions.set(id, session)
    session.start()
  }

  private describe(session: BoardSession): EspBrokerInfo {
    return {
      id: session.id,
      name: session.name,
      kind: ESP_BROKER_KIND,
      status: session.status,
      info: {
        ...session.info,
        host: session.connection.host,
        port: session.connection.port,
      },
      lastCheckedAt: session.lastCheckedAt,
      error: session.error,
    }
  }
}
