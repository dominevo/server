import { errMsg, type IScopedLogger } from '@dominevo/types'
import { sameConnection, type UnraidConnectionConfig } from './config.js'
import { UnraidClientError } from './unraid-client-live.js'
import {
  deviceIdKnownMeta,
  deviceTagsOf,
  UnraidIntegrationManager,
} from './unraid-integration-manager.js'
import type { UnraidClientFactory } from './unraid-client-contract.js'
import { unraidInstances } from './unraid-node-resolver.js'

/**
 * Pause before each reconnect attempt after a failed connect. Bounded: once exhausted the
 * integration stays offline until its settings change or the runner restarts.
 */
export const UNRAID_CONNECT_RETRY_DELAYS_MS: readonly number[] = [
  5_000, 15_000, 45_000, 120_000, 300_000, 300_000, 300_000, 300_000,
]

export interface UnraidClientRegistryDeps {
  /** First good poll after a failure (or after start). */
  readonly onConnected: (integrationId: string) => void
  /** The server stopped answering, or never did. */
  readonly onDisconnected: (integrationId: string) => void
  /** Fired after every poll cycle: fan the snapshot out and reconcile the entities. */
  readonly onPolled: (integrationId: string) => void
  readonly makeClient?: UnraidClientFactory
}

interface UnraidClientEntry {
  readonly manager: UnraidIntegrationManager
  readonly connection: UnraidConnectionConfig
  readonly apiKeyLocked: boolean
}

/**
 * Owns one client per Unraid integration (`Map<integrationId, manager>`) and publishes each
 * on {@link unraidInstances} so the devices follow it. The caller reconciles it against the
 * live integration list at boot and on every integration lifecycle event.
 */
export class UnraidClientRegistry {
  readonly #logger: IScopedLogger
  readonly #deps: UnraidClientRegistryDeps
  readonly #entries = new Map<string, UnraidClientEntry>()
  readonly #retryTimers = new Map<string, ReturnType<typeof setTimeout>>()

  constructor(logger: IScopedLogger, deps: UnraidClientRegistryDeps) {
    this.#logger = logger
    this.#deps = deps
  }

  /**
   * Ensure a client runs for `integrationId` with this connection. An unchanged connection
   * keeps the running client; a changed one replaces it. Never throws: a server that is off,
   * or an API key the keychain cannot serve right now, leaves the integration offline.
   */
  async upsert(
    integrationId: string,
    name: string,
    connection: UnraidConnectionConfig,
    apiKeyLocked: boolean,
  ): Promise<void> {
    const existing = this.#entries.get(integrationId)
    if (existing !== undefined) {
      if (
        existing.apiKeyLocked === apiKeyLocked &&
        sameConnection(existing.connection, connection)
      ) {
        return
      }
      await this.remove(integrationId)
    }
    const manager = new UnraidIntegrationManager({
      id: integrationId,
      name,
      connection,
      logger: this.#logger.withTags({ integrationId }),
      makeClient: this.#deps.makeClient,
      onConnected: () => {
        this.#deps.onConnected(integrationId)
      },
      onDisconnected: () => {
        this.#deps.onDisconnected(integrationId)
        unraidInstances.emitSnapshot(integrationId)
      },
      onPolled: () => {
        this.#deps.onPolled(integrationId)
      },
    })
    this.#entries.set(integrationId, { manager, connection, apiKeyLocked })
    unraidInstances.set(integrationId, manager)
    if (apiKeyLocked) {
      // Locked is never empty: do not connect with a blank key, run offline until it reads.
      this.#logger.warn('Unraid integration API key is stored but unreadable — staying offline', {
        tags: deviceTagsOf(integrationId),
        meta: { integrationId, ...deviceIdKnownMeta(integrationId) },
      })
      this.#deps.onDisconnected(integrationId)
      return
    }
    await this.#connect(integrationId, manager, 0)
  }

  /** One connect attempt; a failure schedules the next one while the bound allows. */
  async #connect(
    integrationId: string,
    manager: UnraidIntegrationManager,
    attempt: number,
  ): Promise<void> {
    try {
      await manager.start()
    } catch (err) {
      const reason = err instanceof UnraidClientError ? err.kind : 'unknown'
      const delay = reason === 'auth' ? undefined : UNRAID_CONNECT_RETRY_DELAYS_MS[attempt]
      this.#logger.warn('Unraid integration connect failed — offline', {
        tags: deviceTagsOf(integrationId),
        meta: {
          integrationId,
          reason,
          attempt: attempt + 1,
          error: errMsg(err),
          retryInMs: delay ?? null,
          ...deviceIdKnownMeta(integrationId),
        },
      })
      await manager.stop()
      if (delay === undefined) {
        this.#logger.warn(
          reason === 'auth'
            ? 'Unraid integration API key rejected — not retrying'
            : 'Unraid integration connect giving up — offline until settings change or restart',
          {
            tags: deviceTagsOf(integrationId),
            meta: { integrationId, reason, ...deviceIdKnownMeta(integrationId) },
          },
        )
        return
      }
      const timer = setTimeout(() => {
        this.#retryTimers.delete(integrationId)
        if (this.#entries.get(integrationId)?.manager !== manager) return
        void this.#connect(integrationId, manager, attempt + 1)
      }, delay)
      timer.unref()
      this.#retryTimers.set(integrationId, timer)
    }
  }

  #cancelRetry(integrationId: string): void {
    const timer = this.#retryTimers.get(integrationId)
    if (timer === undefined) return
    clearTimeout(timer)
    this.#retryTimers.delete(integrationId)
  }

  async remove(integrationId: string): Promise<void> {
    const entry = this.#entries.get(integrationId)
    if (entry === undefined) return
    this.#cancelRetry(integrationId)
    this.#entries.delete(integrationId)
    unraidInstances.set(integrationId, null)
    await entry.manager.stop()
  }

  /** Stop every client whose integration is not in `keep`. */
  async retain(keep: ReadonlySet<string>): Promise<void> {
    for (const id of [...this.#entries.keys()]) {
      if (!keep.has(id)) await this.remove(id)
    }
  }

  async shutdown(): Promise<void> {
    for (const id of [...this.#entries.keys()]) await this.remove(id)
  }

  has(integrationId: string): boolean {
    return this.#entries.has(integrationId)
  }

  list(): readonly string[] {
    return [...this.#entries.keys()]
  }
}
