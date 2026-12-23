import { EpisodeTracker, errMsg, type IScopedLogger } from '@dominevo/types'
import type { UnraidConnectionConfig } from './config.js'
import { unraidInstances } from './unraid-node-resolver.js'
import type {
  UnraidClientFactory,
  UnraidClientLike,
  UnraidServerIdentity,
  UnraidSnapshotSection,
  UnraidSnapshot,
} from './unraid-client-contract.js'

/** Status of a single Unraid instance connection. */
export type UnraidInstanceStatus = 'connected' | 'disconnected' | 'connecting' | 'error'

/**
 * Test-only default: production passes `makeLiveUnraidClient` from the addon, so a
 * manager built without a factory fails loudly instead of silently polling nothing.
 */
export const defaultUnraidClientFactory: UnraidClientFactory = () => {
  throw new Error('unraid: no client factory supplied to the integration manager')
}

/** Constructor options for {@link UnraidIntegrationManager}. */
export interface UnraidIntegrationManagerOptions {
  readonly id: string
  readonly name: string
  readonly connection: UnraidConnectionConfig
  readonly logger: IScopedLogger
  readonly onConnected: (instanceId: string) => void
  readonly onDisconnected: (instanceId: string) => void
  /** Fired after every poll cycle so the addon fans the fresh snapshot out. */
  readonly onPolled: (instanceId: string) => void
  /** Factory seam — the addon passes the live `node-unraid` factory; specs inject their own. */
  readonly makeClient?: UnraidClientFactory
}

/**
 * Wraps exactly one {@link UnraidClientLike} (= one Unraid server). Owns no
 * timer: on `start()` it connects and fetches the first snapshot; after that `poll()` is
 * called by the core's state refresh (D1062, for a server with an adopted device) and by a
 * broker read that found the snapshot stale (`unraid-broker.ts`), firing `onPolled` each time.
 * One poll runs at a time. A poll that fails leaves the last snapshot in place and turns the
 * status to `error` until one answers again. Mirrors the Velux / Ecowitt integration
 * managers, with the same fresh-client-on-reconnect discipline.
 */
export class UnraidIntegrationManager {
  readonly #id: string
  readonly #name: string
  #connection: UnraidConnectionConfig
  readonly #logger: IScopedLogger
  readonly #onConnected: (instanceId: string) => void
  readonly #onDisconnected: (instanceId: string) => void
  readonly #onPolled: (instanceId: string) => void
  readonly #makeClient: UnraidClientFactory

  #client: UnraidClientLike | null = null
  #snapshot: UnraidSnapshot | null = null
  #status: UnraidInstanceStatus = 'disconnected'
  #error: string | null = null
  #polledAt: number | null = null
  #pollAttemptedAt: number | null = null
  #pollInFlight: Promise<void> | null = null

  constructor(options: UnraidIntegrationManagerOptions) {
    this.#id = options.id
    this.#name = options.name
    this.#connection = options.connection
    this.#logger = options.logger
    this.#onConnected = options.onConnected
    this.#onDisconnected = options.onDisconnected
    this.#onPolled = options.onPolled
    this.#makeClient = options.makeClient ?? defaultUnraidClientFactory
  }

  /** The integration id. */
  get id(): string {
    return this.#id
  }

  /** The integration's display name. */
  get name(): string {
    return this.#name
  }

  /** Current connection status. */
  get status(): UnraidInstanceStatus {
    return this.#status
  }

  /** The last error surfaced from the source, or null. */
  get error(): string | null {
    return this.#error
  }

  /** The connection settings the manager is currently configured with. */
  getConnection(): UnraidConnectionConfig {
    return this.#connection
  }

  /** The most-recent poll snapshot, or null before the first poll. */
  getSnapshot(): UnraidSnapshot | null {
    return this.#snapshot
  }

  /** When the snapshot held now was read (epoch ms); null while there is none. */
  get polledAt(): number | null {
    return this.#polledAt
  }

  /** When a poll was last started, answered or not (epoch ms); null before the first. */
  get pollAttemptedAt(): number | null {
    return this.#pollAttemptedAt
  }

  /** The live client, or null when stopped. Entity children drive commands here. */
  get client(): UnraidClientLike | null {
    return this.#client
  }

  /**
   * Connect the client, fetch the first snapshot. The core's state refresh decides
   * when it is fetched again (D1062). A
   * failed connect throws (the caller logs and keeps the device — a later
   * `applyConnection` / restart retries).
   */
  async start(): Promise<void> {
    if (this.#client !== null) {
      this.#logger.warn('UnraidIntegrationManager: start() called while running — stop first', {
        tags: { instanceId: this.#id },
      })
      return
    }
    this.#status = 'connecting'
    this.#error = null
    this.#loggedSchemaMisses.clear()
    this.#sectionEpisodes = new EpisodeTracker<UnraidSnapshotSection>()
    this.#reportedGaps = ''

    const client = this.#makeClient({
      host: this.#connection.host,
      port: this.#connection.port,
      https: this.#connection.https,
      apiKey: this.#connection.apiKey,
      allowSelfSigned: this.#connection.allowSelfSigned,
    })
    this.#client = client

    await client.connect()
    this.#pollAttemptedAt = Date.now()
    this.#snapshot = await fetchSnapshot(client, this.#sections)
    this.#polledAt = Date.now()
    this.#reportSchemaGaps(client)

    this.#status = 'connected'
    this.#onConnected(this.#id)
    this.#onPolled(this.#id)
    this.#logger.info('UnraidIntegrationManager: started', {
      tags: { instanceId: this.#id },
      meta: {
        dockerCount: this.#snapshot.dockers?.length ?? null,
        vmCount: this.#snapshot.vms?.length ?? null,
        diskCount: this.#snapshot.disks.length,
      },
    })
  }

  /** Drop the client + snapshot. */
  async stop(): Promise<void> {
    const client = this.#client
    this.#client = null
    this.#snapshot = null
    this.#polledAt = null
    this.#status = 'disconnected'
    if (client) {
      try {
        await client.disconnect()
      } catch (err) {
        this.#logger.warn('UnraidIntegrationManager: disconnect failed', {
          tags: { instanceId: this.#id },
          meta: { error: errMsg(err) },
        })
      }
    }
    this.#onDisconnected(this.#id)
  }

  /** Atomically replace the connection: stop, swap config, reconnect. */
  async applyConnection(connection: UnraidConnectionConfig): Promise<void> {
    await this.stop()
    this.#connection = connection
    await this.start()
  }

  /**
   * Re-fetch the snapshot once, then fan it out. Single-flight: a call made while a poll is
   * running joins that poll. A failure is kept on `error` and turns the status to `error`; the
   * last snapshot stays. Never throws.
   */
  poll(): Promise<void> {
    const running = this.#pollInFlight
    if (running !== null) return running
    const run = this.#pollOnce().finally(() => {
      if (this.#pollInFlight === run) this.#pollInFlight = null
    })
    this.#pollInFlight = run
    return run
  }

  /**
   * A poll that STARTS after this call: a poll already running may have read the server
   * before the caller's write, so it is waited out first.
   */
  async pollFresh(): Promise<void> {
    const running = this.#pollInFlight
    if (running !== null) await running
    await this.poll()
  }

  async #pollOnce(): Promise<void> {
    const client = this.#client
    // Not started, or still connecting: `start()` reads the first snapshot itself.
    if (client === null || this.#status === 'connecting') return
    this.#pollAttemptedAt = Date.now()
    try {
      const snapshot = await fetchSnapshot(client, this.#sections)
      // Stopped or reconnected while the read was out: its answer belongs to no one.
      if (this.#client !== client) return
      this.#snapshot = snapshot
      this.#polledAt = Date.now()
      this.#reportSchemaGaps(client)
      this.#error = null
      this.#status = 'connected'
    } catch (err) {
      if (this.#client !== client) return
      this.#error = errMsg(err)
      this.#status = 'error'
      this.#logger.debug('UnraidIntegrationManager: snapshot poll failed', {
        tags: { instanceId: this.#id, ...deviceTagsOf(this.#id) },
        meta: { error: this.#error, ...deviceIdKnownMeta(this.#id) },
      })
    }
    this.#onPolled(this.#id)
  }

  readonly #loggedSchemaMisses = new Set<string>()
  #sectionEpisodes = new EpisodeTracker<UnraidSnapshotSection>()
  #reportedGaps = ''

  /**
   * The fields the host's schema lacks, per section: logged once per connect and again only
   * when the set changes. The section still reads, the missing field is unknown.
   */
  #reportSchemaGaps(client: UnraidClientLike): void {
    const gaps = client.schemaGaps?.() ?? []
    const signature = JSON.stringify(gaps)
    if (signature === this.#reportedGaps) return
    this.#reportedGaps = signature
    for (const gap of gaps) {
      this.#logger.warn('UnraidIntegrationManager: API schema lacks fields — read without them', {
        tags: { instanceId: this.#id, ...deviceTagsOf(this.#id) },
        meta: {
          section: gap.section,
          fields: gap.fields,
          reason: 'schema-field-missing',
          ...deviceIdKnownMeta(this.#id),
        },
      })
    }
  }

  /**
   * A section that failed is unknown this poll; say so, it changes what is shown. A failure
   * that repeats every poll is one episode: the warning is the start (and any change of
   * reason), the repeats are debug, the recovery is one info line.
   */
  readonly #sections: SectionObserver = {
    failed: (section, error) => {
      const reason = sectionFailureReason(error)
      // A schema miss is a fact of the connection, not of the poll: said once per connect.
      if (reason === 'schema-field-missing') {
        const key = `${section}\u0000${error}`
        if (this.#loggedSchemaMisses.has(key)) return
        this.#loggedSchemaMisses.add(key)
      }
      const step = this.#sectionEpisodes.observe(section, error)
      const extras = {
        tags: { instanceId: this.#id, ...deviceTagsOf(this.#id) },
        meta: { section, error, reason, ...deviceIdKnownMeta(this.#id) },
      }
      if (step.kind === 'repeat') {
        this.#logger.debug('UnraidIntegrationManager: section read still failing', extras)
        return
      }
      if (step.kind === 'continuing') {
        this.#logger.warn('UnraidIntegrationManager: section read still failing — kept as unknown', {
          ...extras,
          meta: { ...extras.meta, failingForMs: step.durationMs, polls: step.repeats + 1 },
        })
        return
      }
      this.#logger.warn('UnraidIntegrationManager: section read failed — kept as unknown', extras)
    },
    read: (section) => {
      const ended = this.#sectionEpisodes.end(section)
      if (ended === null) return
      this.#logger.info('UnraidIntegrationManager: section read recovered', {
        tags: { instanceId: this.#id, ...deviceTagsOf(this.#id) },
        meta: {
          section,
          failedForMs: ended.durationMs,
          polls: ended.repeats + 1,
          ...deviceIdKnownMeta(this.#id),
        },
      })
    },
  }
}

/** Why a section read failed: the API schema lacks a field, or anything else. */
export type UnraidSectionFailureReason = 'schema-field-missing' | 'read-failed'

/** A GraphQL validation error naming a field this host's schema does not have. */
const SCHEMA_FIELD_MISSING = /Cannot query field "[^"]+" on type/

/** Classify a section failure so the log line names the reason. */
export function sectionFailureReason(error: string): UnraidSectionFailureReason {
  return SCHEMA_FIELD_MISSING.test(error) ? 'schema-field-missing' : 'read-failed'
}

/**
 * The device-id tag of an integration: its server (Host) device, once that device has
 * registered. Before that no id exists yet, so the tag is absent and `deviceIdKnown: false`
 * says so in the line's meta — an id is never invented.
 */
export function deviceTagsOf(integrationId: string): { readonly deviceId?: number } {
  const deviceId = unraidInstances.getHostDevice(integrationId)
  return deviceId === null ? {} : { deviceId }
}

/** Meta that states whether the integration's device id was known when the line was logged. */
export function deviceIdKnownMeta(integrationId: string): { readonly deviceIdKnown: boolean } {
  return { deviceIdKnown: unraidInstances.getHostDevice(integrationId) !== null }
}

/** What a poll reports about each optional section it read. */
interface SectionObserver {
  /** The section read failed; `error` is the failure text. */
  failed(section: UnraidSnapshotSection, error: string): void
  /** The section answered (possibly with nothing). */
  read(section: UnraidSnapshotSection): void
}

/** Aggregate one snapshot from the client's domain namespaces. */
async function fetchSnapshot(
  client: UnraidClientLike,
  sections: SectionObserver,
): Promise<UnraidSnapshot> {
  const upsDomain = client.ups
  const [array, cpu, dockers, vms, ups, notifications, identity] = await Promise.all([
    client.array.get(),
    client.system.cpu(),
    readSection(() => client.docker.list(), sections, 'dockers'),
    readSection(() => client.vms.list(), sections, 'vms'),
    // A client without the UPS domain cannot say: unknown, not "no UPS".
    upsDomain === undefined
      ? Promise.resolve(null)
      : readSection(() => upsDomain.list(), sections, 'ups'),
    readOne(() => client.notifications.active(), sections, 'notifications'),
    readIdentity(client),
  ])
  return {
    array,
    cpu,
    disks: array.disks,
    dockers,
    vms,
    ups,
    notifications,
    ...(identity.hostname !== null ? { hostname: identity.hostname } : {}),
    identity,
  }
}

/**
 * Read one optional list section of the snapshot. A failure is `null` (unknown), never an
 * empty list, and it never fails the whole poll: a host with the VM or Docker service off
 * still reports its array.
 */
async function readSection<T>(
  read: () => Promise<readonly T[]>,
  sections: SectionObserver,
  section: UnraidSnapshotSection,
): Promise<readonly T[] | null> {
  try {
    const answer = await read()
    sections.read(section)
    return answer
  } catch (err) {
    sections.failed(section, errMsg(err))
    return null
  }
}

/** Read one optional single-value section: a failure is `null` (unknown) and never fails the poll. */
async function readOne<T>(
  read: () => Promise<T>,
  sections: SectionObserver,
  section: UnraidSnapshotSection,
): Promise<T | null> {
  try {
    const answer = await read()
    sections.read(section)
    return answer
  } catch (err) {
    sections.failed(section, errMsg(err))
    return null
  }
}

/**
 * The server's identity (D1059). A missing or failed read is `systemRead` / `serverRead`
 * false — its values unknown — and never fails the poll.
 */
export async function readIdentity(client: UnraidClientLike): Promise<UnraidServerIdentity> {
  const failures: string[] = []
  const attempt = async <T>(what: string, read: () => Promise<T>): Promise<T | null> => {
    try {
      return await read()
    } catch (err) {
      failures.push(`${what}: ${errMsg(err)}`)
      return null
    }
  }
  const systemInfo = client.system.info
  const system = systemInfo === undefined ? null : await attempt('system.info', () => systemInfo())
  const serverDomain = client.server
  const server =
    serverDomain === undefined ? null : await attempt('server.info', () => serverDomain.info())
  if (
    serverDomain !== undefined &&
    server === null &&
    failures.every((f) => !f.startsWith('server.info'))
  ) {
    failures.push('server.info: answered without a server')
  }
  return {
    systemRead: system !== null,
    machineUuid: system?.machineUuid ?? null,
    macs: system?.macs ?? null,
    hostname: system?.hostname ?? null,
    serverRead: server !== null,
    flashGuid: server?.flashGuid ?? null,
    lanIp: server?.lanIp ?? null,
    readFailures: failures,
  }
}
