import { type ConnectionEvent, Homematic, type HomematicEventMap } from 'nodehomematic'
import { errMsg, type IScopedLogger } from '@dominevo/types'
import { enabledInterfaces, type HomematicConfig, toHomematicOptions } from './config.js'
import {
  type HmInterfaceLink,
  type HmInterfaceState,
  interfaceNameOf,
} from './homematic-interface-link.js'
import { HmUnconfirmedValues } from './homematic-unconfirmed-values.js'

// ---------------------------------------------------------------------------
// Public types
// ---------------------------------------------------------------------------

/** Status of the CCU session of one integration, managed by {@link HmIntegrationManager}. */
export type HmSessionStatus = 'connected' | 'disconnected' | 'connecting' | 'error'

/** Immutable snapshot returned by {@link HmIntegrationManager.getInfo}. */
export interface HmSessionInfo {
  readonly id: string
  readonly name: string
  readonly kind: 'homematic'
  /** `connected` until every interface is down; a device is judged on its own ({@link interfaces}). */
  readonly status: HmSessionStatus
  /** The connection of every interface; empty when no library runs. */
  readonly interfaces: readonly HmInterfaceState[]
  readonly info: Record<string, unknown>
  readonly lastCheckedAt: number | null
  readonly error: string | null
}

/**
 * The part of the library the manager needs. The real {@link Homematic} and the test stubs both
 * satisfy it structurally.
 */
export interface HmFacadeLike {
  start(): Promise<void>
  stop(): Promise<void>
  devices(): readonly HmListedDevice[]
  on<K extends keyof HomematicEventMap>(
    event: K,
    listener: (payload: HomematicEventMap[K]) => void,
  ): () => void
}

/** What the manager reads of a device the library lists. */
export interface HmListedDevice {
  readonly address: string
  readonly name: string | null
}

/** Constructor options for {@link HmIntegrationManager}. */
export interface HmIntegrationManagerOptions {
  readonly id: string
  readonly name: string
  readonly connection: HomematicConfig
  readonly logger: IScopedLogger
  readonly onConnected: (integrationId: string) => void
  readonly onDisconnected: (integrationId: string) => void
  /**
   * Called after EVERY state change (connected, disconnected, error), so the
   * devices that mirror the session (the CCU box) follow it.
   */
  readonly onStateChanged?: (integrationId: string) => void
  /**
   * Factory seam for testing. When omitted the manager builds a real
   * {@link Homematic} from `connection` via {@link toHomematicOptions}.
   */
  readonly makeFacade?: (config: HomematicConfig) => HmFacadeLike
}

// ---------------------------------------------------------------------------
// Manager
// ---------------------------------------------------------------------------

/**
 * Wraps exactly one `nodehomematic` facade (= one CCU) with observable
 * status, structured info, and lifecycle callbacks.
 *
 * The manager owns the facade lifecycle: {@link start} constructs and
 * starts it; {@link stop} tears it down; {@link applyConnection} does both
 * when the operator changes connection settings.
 *
 * All state is private except for the read-only {@link facade} accessor and
 * {@link getInfo}, which returns an immutable snapshot safe to hand to
 * consumers.
 */
export class HmIntegrationManager {
  readonly #id: string
  readonly #name: string
  #connection: HomematicConfig
  readonly #logger: IScopedLogger
  readonly #onConnected: (integrationId: string) => void
  readonly #onDisconnected: (integrationId: string) => void
  readonly #onStateChanged: (integrationId: string) => void
  readonly #makeFacade: (config: HomematicConfig) => HmFacadeLike

  #facade: HmFacadeLike | null = null
  #status: HmSessionStatus = 'disconnected'
  /** The interfaces of the running library, as its `connection` events tell; empty when none runs. */
  #interfaces: ReadonlyMap<string, HmInterfaceLink> = new Map()
  readonly #unconfirmed = new HmUnconfirmedValues()
  /** The addresses the library lists; those of a silent interface come when it answers. */
  #listed: ReadonlySet<string> = new Set()
  #namesAvailable = true
  #lastCheckedAt: number | null = null
  #error: string | null = null

  /** Active event-listener disposers, cleared on stop. */
  readonly #unsubs: Array<() => void> = []

  constructor(options: HmIntegrationManagerOptions) {
    this.#id = options.id
    this.#name = options.name
    this.#connection = options.connection
    this.#logger = options.logger
    this.#onConnected = options.onConnected
    this.#onDisconnected = options.onDisconnected
    this.#onStateChanged = options.onStateChanged ?? (() => undefined)
    this.#makeFacade =
      options.makeFacade ??
      ((config: HomematicConfig): HmFacadeLike => new Homematic(toHomematicOptions(config)))
  }

  // ── Public accessors ────────────────────────────────────────────────────

  /**
   * The live facade, or `null` when stopped. Expose as a public readonly
   * property so callers (e.g. device-cap implementations) can reach the
   * full `nodehomematic` API without the manager needing to proxy every
   * method.
   */
  get facade(): HmFacadeLike | null {
    return this.#facade
  }

  /**
   * Convenience delegation to the facade's device list. Returns an empty
   * array when the facade is not yet started. Used by the registry and
   * Phase 2 device-wiring code to avoid reaching through `manager.facade`.
   */
  devices(): readonly HmListedDevice[] {
    return this.#facade?.devices() ?? []
  }

  /**
   * The connection settings the manager is currently configured with.
   * Exposed so the addon can compare the persisted connection against the
   * live one and skip a redundant stop+start when only an out-of-band FK
   * (e.g. `integrationId`) changed but the connection itself is identical.
   */
  getConnection(): HomematicConfig {
    return this.#connection
  }

  /**
   * Whether the library still holds a value of before a lost link that could not be read again, so
   * nobody can say if it is true ({@link HmUnconfirmedValues}).
   */
  isUnconfirmed(dataPointId: string): boolean {
    return this.#unconfirmed.has(dataPointId)
  }

  /** Immutable snapshot of current manager state. */
  getInfo(): HmSessionInfo {
    return {
      id: this.#id,
      name: this.#name,
      kind: 'homematic',
      status: this.#status,
      interfaces: this.#interfaceStates(),
      info: {
        host: this.#connection.host,
        tls: this.#connection.tls,
        deviceCount: this.#listed.size,
        namesAvailable: this.#namesAvailable,
      },
      lastCheckedAt: this.#lastCheckedAt,
      error: this.#error,
    }
  }

  // ── Lifecycle ───────────────────────────────────────────────────────────

  /**
   * Build and start the facade. Sets status to `'connecting'` before
   * the async start, then waits for the facade's `'connection'` event
   * to transition to `'connected'`. Throws on facade start failure so
   * the caller can decide whether to retry or surface an error.
   */
  async start(): Promise<void> {
    if (this.#facade !== null) {
      this.#logger.warn('HmIntegrationManager: start() called while already running — stop first', {
        tags: { integrationId: this.#id },
      })
      return
    }

    this.#status = 'connecting'
    this.#error = null
    // Up until the library says otherwise: an interface that answers its start gets no event.
    this.#interfaces = new Map(enabledInterfaces(this.#connection).map((name) => [name, 'up']))

    const facade = this.#makeFacade(this.#connection)
    this.#facade = facade
    // Before the start: the library tells the interfaces and values it could not read while it runs.
    this.#attachListeners(facade)

    await facade.start()

    const devices = facade.devices()
    this.#listed = new Set(devices.map((device) => device.address))
    this.#namesAvailable = devices.length === 0 || devices.some((d) => (d.name ?? '').length > 0)
    if (!this.#namesAvailable) {
      const credentialsSet = this.#connection.username.length > 0
      this.#logger.warn(
        'HmIntegrationManager: device names unavailable — devices are listed by address',
        {
          tags: { integrationId: this.#id },
          meta: {
            devices: devices.length,
            credentialsSet,
            hint: credentialsSet
              ? 'WebUI login set but the CCU returned no names; check the username (an empty password is valid on a CCU without WebUI authentication)'
              : 'set a WebUI username (and password if the CCU has one) on the integration',
          },
        },
      )
    }
    this.#lastCheckedAt = Date.now()
    // A start that RESOLVED is the proof of connection, and the only one on
    // offer: the library tells no interface that was up when it started, and
    // the start resolves as soon as one of them answered. One that did not
    // answer was told as a `connection` event before.
    this.#error = null
    this.#status = this.#anyInterfaceUp() ? 'connected' : 'disconnected'
    if (this.#status === 'connected') this.#onConnected(this.#id)
    else this.#onDisconnected(this.#id)
    this.#onStateChanged(this.#id)
    this.#logger.info('HmIntegrationManager: facade started', {
      tags: { integrationId: this.#id },
      meta: { host: this.#connection.host, deviceCount: this.#listed.size },
    })
  }

  /**
   * Unsubscribe all listeners, stop the facade, null it out, and set
   * status to `'disconnected'`. Safe to call when already stopped.
   */
  async stop(): Promise<void> {
    this.#teardownListeners()
    const facade = this.#facade
    this.#facade = null
    this.#status = 'disconnected'
    this.#interfaces = new Map()
    this.#unconfirmed.clear()
    this.#onStateChanged(this.#id)

    if (facade) {
      try {
        await facade.stop()
      } catch (err: unknown) {
        const msg = err instanceof Error ? err.message : String(err)
        this.#logger.warn('HmIntegrationManager: facade stop failed', {
          tags: { integrationId: this.#id },
          meta: { error: msg },
        })
      }
    }
  }

  /**
   * Atomically replace the connection config: stop the current facade
   * (if running), swap the config, then start fresh.
   */
  async applyConnection(conn: HomematicConfig): Promise<void> {
    await this.stop()
    this.#connection = conn
    await this.start()
  }

  // ── Private helpers ─────────────────────────────────────────────────────

  #interfaceStates(): readonly HmInterfaceState[] {
    return [...this.#interfaces].map(([name, link]) => ({ name, link }))
  }

  #anyInterfaceUp(): boolean {
    const links = [...this.#interfaces.values()]
    return links.length === 0 || links.includes('up')
  }

  /** The interface an id stands for: its name, or the raw id when no setting names it. */
  #interfaceOf(interfaceId: string): string {
    return interfaceNameOf(interfaceId, enabledInterfaces(this.#connection)) ?? interfaceId
  }

  #allInterfacesDown(): void {
    this.#status = 'disconnected'
    this.#onDisconnected(this.#id)
  }

  /** Wire facade event listeners and collect their disposers. */
  #attachListeners(facade: HmFacadeLike): void {
    this.#unsubs.push(
      facade.on('connection', (event) => this.#onConnection(event)),
      facade.on('valueUnread', (event) => this.#unconfirmed.unread(event)),
      facade.on('valueChanged', (event) => this.#unconfirmed.told(event)),
      facade.on('valueConfirmed', (event) => this.#unconfirmed.told(event)),
      facade.on('deviceAdded', ({ device }) => {
        this.#listed = new Set([...this.#listed, device])
      }),
      facade.on('deviceRemoved', ({ device }) => {
        this.#listed = new Set([...this.#listed].filter((address) => address !== device))
        this.#unconfirmed.forgetDevice(device)
      }),
      facade.on('error', (error) => this.#onError(error)),
    )
  }

  /**
   * One interface was lost or is back. The library says `CONNECTED` (uppercase) only after the
   * values of that interface were read again.
   */
  #onConnection({ interfaceId, state }: ConnectionEvent): void {
    this.#lastCheckedAt = Date.now()
    const up = state === 'CONNECTED'
    this.#interfaces = new Map(this.#interfaces).set(
      this.#interfaceOf(interfaceId),
      up ? 'up' : 'down',
    )
    this.#logger.info(
      up
        ? 'HmIntegrationManager: interface connected'
        : 'HmIntegrationManager: interface disconnected',
      { tags: { integrationId: this.#id }, meta: { interfaceId, state } },
    )
    if (up) {
      this.#status = 'connected'
      this.#error = null
      this.#onConnected(this.#id)
    } else {
      this.#unconfirmed.forgetInterface(interfaceId)
      // The devices of this interface go offline with the state change; the others stay.
      if (!this.#anyInterfaceUp()) this.#allInterfacesDown()
    }
    this.#onStateChanged(this.#id)
  }

  #onError(error: Error): void {
    this.#status = 'error'
    this.#error = errMsg(error)
    this.#lastCheckedAt = Date.now()
    this.#logger.warn('HmIntegrationManager: facade error', {
      tags: { integrationId: this.#id },
      meta: { error: this.#error },
    })
    this.#onStateChanged(this.#id)
  }

  /** Call and clear all disposers. */
  #teardownListeners(): void {
    for (const unsub of this.#unsubs.splice(0)) {
      try {
        unsub()
      } catch {
        // best-effort
      }
    }
  }
}
