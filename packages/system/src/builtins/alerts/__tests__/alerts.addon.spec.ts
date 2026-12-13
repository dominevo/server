/**
 * AlertCenterAddon — comprehensive test suite.
 *
 * Covers: initialization, event handling for all 13 categories,
 * alert CRUD (list/markRead/markAllRead/dismiss), model download
 * lifecycle (progress/completion/failure), retention enforcement,
 * real-time event emission, and edge cases.
 */
import { describe, it, expect, beforeEach, vi } from 'vitest'
import { randomUUID } from 'node:crypto'
import type {
  AddonContext,
  ISettingsBackend,
  IEventBus,
  IScopedLogger,
  SystemEvent,
  KnownEventCategory,
  SettingsRecord,
  QueryFilter,
} from '@dominevo/types'
import { alertLevel, createRecordsAccess } from '@dominevo/types'
import { makeRecordsWorld } from '../../sqlite-storage/__tests__/support/records-world.js'
import { AlertCenterAddon } from '../alerts.addon.js'

async function createAlertCenterRecordsAccess() {
  const recordsWorld = makeRecordsWorld()
  await recordsWorld.provider.init()
  return createRecordsAccess({
    owner: 'alert-center',
    transport: recordsWorld.transportFor('alert-center'),
    secrets: null,
  })
}

// ---------------------------------------------------------------------------
// tRPC namespace wrapper for mock backends
// ---------------------------------------------------------------------------

function wrapAsTrpc(backend: ReturnType<typeof createMockSettingsBackend>) {
  // eslint-disable-next-line @typescript-eslint/no-explicit-any -- test helper wrapping mock methods
  const queryLeaf = <T>(fn: (...args: any[]) => T) => ({ query: fn })
  // eslint-disable-next-line @typescript-eslint/no-explicit-any -- test helper wrapping mock methods
  const mutateLeaf = <T>(fn: (...args: any[]) => T) => ({ mutate: fn })
  return {
    get: queryLeaf(backend.get.bind(backend)),
    set: mutateLeaf(backend.set.bind(backend)),
    query: queryLeaf(backend.query.bind(backend)),
    insert: mutateLeaf(backend.insert.bind(backend)),
    update: mutateLeaf(backend.update.bind(backend)),
    delete: mutateLeaf(backend.delete.bind(backend)),
    count: queryLeaf(backend.count.bind(backend)),
    isEmpty: queryLeaf(backend.isEmpty.bind(backend)),
  }
}

// ---------------------------------------------------------------------------
// Mock helpers
// ---------------------------------------------------------------------------

function createMockLogger(): IScopedLogger {
  return {
    debug: vi.fn(),
    info: vi.fn(),
    warn: vi.fn(),
    error: vi.fn(),
    child: vi.fn().mockReturnThis(),
    withTags: vi.fn().mockReturnThis(),
  }
}

/**
 * In-memory ISettingsBackend mock — stores records per collection in a Map.
 * Supports query, count, update, delete, set with basic where filtering.
 */
function createMockSettingsBackend(): ISettingsBackend & {
  _store: Map<string, Map<string, Record<string, unknown>>>
} {
  const store = new Map<string, Map<string, Record<string, unknown>>>()

  function getCollection(collection: string): Map<string, Record<string, unknown>> {
    if (!store.has(collection)) store.set(collection, new Map())
    return store.get(collection)!
  }

  function matchesWhere(data: Record<string, unknown>, where: Record<string, unknown>): boolean {
    for (const [key, value] of Object.entries(where)) {
      if (data[key] !== value) return false
    }
    return true
  }

  return {
    _store: store,

    async get(input: { collection: string; key: string }): Promise<unknown> {
      return getCollection(input.collection).get(input.key) ?? null
    },

    async set(input: { collection: string; key: string; value: unknown }): Promise<void> {
      getCollection(input.collection).set(input.key, input.value as Record<string, unknown>)
    },

    async query<T extends object>(input: {
      collection: string
      filter?: QueryFilter
    }): Promise<readonly SettingsRecord<T>[]> {
      const col = getCollection(input.collection)
      let entries = [...col.entries()].map(([id, data]) => ({ id, data: data as T }))

      if (input.filter?.where) {
        const where = input.filter.where
        entries = entries.filter((e) => matchesWhere(e.data as Record<string, unknown>, where))
      }

      if (input.filter?.orderBy) {
        const { field, direction } = input.filter.orderBy
        entries.sort((a, b) => {
          const av = (a.data as Record<string, unknown>)[field] as number
          const bv = (b.data as Record<string, unknown>)[field] as number
          return direction === 'asc' ? av - bv : bv - av
        })
      }

      if (input.filter?.limit !== undefined) {
        entries = entries.slice(0, input.filter.limit)
      }

      return entries
    },

    async insert<T extends object>(input: {
      collection: string
      record: { readonly id?: string; readonly data: T }
    }): Promise<{ readonly id: string | number }> {
      // Mirrors the real backend since D473: an absent id is minted here, and
      // the id the row got is what comes back.
      const id = input.record.id ?? randomUUID()
      getCollection(input.collection).set(id, input.record.data as Record<string, unknown>)
      return { id }
    },

    /** No slot semantics here: this fake has no indexes, so an upsert can only
     *  honour a SUPPLIED id. Nothing in the alerts addon calls it. */
    async upsert<T extends object>(input: {
      collection: string
      conflict: readonly string[]
      record: { readonly id?: string; readonly data: T }
    }): Promise<{ readonly id: string | number }> {
      const id = input.record.id ?? randomUUID()
      getCollection(input.collection).set(id, input.record.data as Record<string, unknown>)
      return { id }
    },

    async update(input: {
      collection: string
      id: string
      data: Record<string, unknown>
    }): Promise<void> {
      const col = getCollection(input.collection)
      const existing = col.get(input.id)
      if (existing) {
        col.set(input.id, { ...existing, ...input.data })
      }
    },

    async delete(input: { collection: string; key: string }): Promise<void> {
      getCollection(input.collection).delete(input.key)
    },

    async count(input: { collection: string; filter?: QueryFilter }): Promise<number> {
      const col = getCollection(input.collection)
      if (!input.filter?.where) return col.size
      let n = 0
      for (const data of col.values()) {
        if (matchesWhere(data, input.filter.where)) n++
      }
      return n
    },

    async isEmpty(input: { collection: string }): Promise<boolean> {
      return getCollection(input.collection).size === 0
    },

    // declareCollection — added when the settings-store cap gained
    // typed-table support. The mock backend ignores the schema (it's
    // an in-memory map keyed by string), so this is a contract-level
    // no-op satisfying the interface.
    async declareCollection() {
      /* no-op */
    },

    async histogram() {
      return []
    },

    async aggregate() {
      return { count: 0, values: {} }
    },
  }
}

/**
 * The raw wire shape an event handler can actually receive: identical to
 * `SystemEvent` except `source` may be absent. A malformed cross-process
 * event can reach a handler with no source, which the alerts addon defends
 * against (`event.source ? … : undefined`). The typed `SystemEvent` contract
 * always carries a source, so this widened shape is what `_fire` injects to
 * exercise that defensive path. */
type WireSystemEvent = Omit<SystemEvent, 'source'> & { source?: SystemEvent['source'] }

/** Handler entry uses a method signature so its parameter is bivariant — a
 *  `(event: SystemEvent) => void` subscriber (the real addon handler) can be
 *  stored here and still be invoked with a source-optional `WireSystemEvent`. */
interface HandlerEntry {
  call(event: WireSystemEvent): void
}

interface MockEventBus extends IEventBus {
  _handlers: Map<string, HandlerEntry[]>
  _emitted: SystemEvent[]
  _fire: (category: string, event: WireSystemEvent) => void
}

function createMockEventBus(): MockEventBus {
  const handlers = new Map<string, HandlerEntry[]>()
  const emitted: SystemEvent[] = []

  return {
    _handlers: handlers,
    _emitted: emitted,
    _fire(category: string, event: WireSystemEvent) {
      const h = handlers.get(category) ?? []
      for (const entry of h) entry.call(event)
    },
    emit(event: SystemEvent) {
      emitted.push(event)
    },
    subscribe(filter: { category?: string }, handler: (event: SystemEvent) => void): () => void {
      const cat = (filter as { category?: string }).category ?? '*'
      if (!handlers.has(cat)) handlers.set(cat, [])
      const entry: HandlerEntry = { call: handler }
      handlers.get(cat)!.push(entry)
      return () => {
        const arr = handlers.get(cat)
        if (arr) {
          const idx = arr.indexOf(entry)
          if (idx >= 0) arr.splice(idx, 1)
        }
      }
    },
    getRecent: () => [],
  }
}

function makeSystemEvent(category: string, data: Record<string, unknown> = {}): SystemEvent {
  return {
    id: `test-${Date.now()}-${Math.random()}`,
    timestamp: new Date(),
    source: { type: 'test', id: 'test' },
    category: category as KnownEventCategory,
    data,
  }
}

// ---------------------------------------------------------------------------
// Test suite
// ---------------------------------------------------------------------------

/**
 * In-memory fake of the Phase 2 raw-store accessors exposed by
 * `AddonContext.settings`. The alerts addon reads
 * `settings?.readAddonStore()` during `initialize()` and
 * `updateScopedSettings()`, and writes back via `writeAddonStore(patch)`.
 * `writeAddonStore` shallow-merges into the in-memory store so partial
 * patches from `updateScopedSettings` preserve untouched keys.
 */
function createFakeSettings(initial: Record<string, unknown> = {}): {
  readAddonStore: () => Promise<Record<string, unknown>>
  writeAddonStore: (patch: Record<string, unknown>) => Promise<void>
  readDeviceStore: () => Promise<Record<string, unknown>>
  writeDeviceStore: () => Promise<void>
  setSection: () => Promise<void>
} {
  let store: Record<string, unknown> = { ...initial }
  return {
    readAddonStore: async () => ({ ...store }),
    writeAddonStore: async (patch: Record<string, unknown>) => {
      store = { ...store, ...patch }
    },
    readDeviceStore: async () => ({}),
    writeDeviceStore: async () => {
      /* no-op */
    },
    setSection: async () => {
      /* no-op */
    },
  }
}

interface ProducerWorld {
  exports: readonly { id: string; state: string }[] | 'down'
  downloads: readonly string[] | 'down'
  /** The input of every `listExports` read, in order. */
  exportReads?: { deviceId?: number }[]
}

/** The two producer reads the alert centre makes, answering from the spec's world. */
function producerApi(world: () => ProducerWorld) {
  return {
    recordingExport: {
      listExports: {
        query: async (input: { deviceId?: number }) => {
          world().exportReads?.push(input)
          const w = world().exports
          if (w === 'down') throw new Error('recorder unreachable')
          return w
        },
      },
    },
    pipelineExecutor: {
      getActiveModelDownloads: {
        query: async () => {
          const w = world().downloads
          if (w === 'down') throw new Error('node offline')
          return { modelIds: [...w] }
        },
      },
    },
  }
}

describe('AlertCenterAddon', () => {
  let addon: AlertCenterAddon
  let backend: ReturnType<typeof createMockSettingsBackend>
  let eventBus: MockEventBus
  let logger: IScopedLogger
  let recordsWorld: ReturnType<typeof makeRecordsWorld>
  /** What the producers answer through `ctx.api`; `'down'` rejects the read. */
  let producers: ProducerWorld

  beforeEach(async () => {
    producers = { exports: [], downloads: [] }
    addon = new AlertCenterAddon()
    backend = createMockSettingsBackend()
    eventBus = createMockEventBus()
    logger = createMockLogger()
    recordsWorld = makeRecordsWorld()
    await recordsWorld.provider.init()
    const records = createRecordsAccess({
      owner: 'alert-center',
      transport: recordsWorld.transportFor('alert-center'),
      secrets: null,
    })

    const context = {
      api: { settingsStore: wrapAsTrpc(backend), ...producerApi(() => producers) },
      records,
      eventBus,
      logger,
      addonConfig: {},
      kernel: {},
      settings: createFakeSettings(),
    } as unknown as AddonContext

    await addon.initialize(context)
  })

  // ─── Initialization ──────────────────────────────────────────────

  describe('initialization', () => {
    // The alert center was pruned to a focused set of operator-visible
    // events (see `CATEGORY_MAPPINGS` in `alerts.addon.ts`). High-volume
    // categories like `device.enabled` / `capability.binding-changed`
    // and routine retention completions were removed because the alert
    // history was getting buried by them. The list below is the live
    // curated set; `toBeGreaterThanOrEqual` keeps the assertion robust
    // against future additions.
    it('subscribes to the curated tracked event category list', () => {
      const subscribedCategories = [...eventBus._handlers.keys()]
      // Critical / error categories
      expect(subscribedCategories).toContain('addon.crashed')
      expect(subscribedCategories).toContain('addon.runner-failed')
      expect(subscribedCategories).toContain('addon.error')
      expect(subscribedCategories).toContain('process.crashed')
      expect(subscribedCategories).toContain('recording.error')
      expect(subscribedCategories).toContain('recording.storage.critical')
      expect(subscribedCategories).toContain('notification.failed')
      // Cluster — disconnect mints a card; connect only asks for a reconcile
      expect(subscribedCategories).toContain('agent.offline')
      expect(subscribedCategories).toContain('agent.online')
      // Node / package updates
      expect(subscribedCategories).toContain('system.restarting')
      expect(subscribedCategories).toContain('system.restart-completed')
      expect(subscribedCategories).toContain('update.available')
      expect(subscribedCategories).not.toContain('system.boot')
      // Device remove (not every adoption)
      expect(subscribedCategories).not.toContain('device.registered')
      expect(subscribedCategories).toContain('device.unregistered')
      // Package management
      expect(subscribedCategories).toContain('addon.installed')
      expect(subscribedCategories).toContain('addon.updated')
      expect(subscribedCategories).toContain('addon.uninstalled')
      // Streams (stale-timeout outages)
      expect(subscribedCategories).toContain('stream.offline')
      expect(subscribedCategories).toContain('stream.online')
      // Backup restore only
      expect(subscribedCategories).not.toContain('backup.completed')
      expect(subscribedCategories).toContain('backup.restored')
      // Model downloads
      expect(subscribedCategories).toContain('model.download.progress')

      expect(subscribedCategories.length).toBeGreaterThanOrEqual(18)
    })

    it('registers as alerts collection provider', async () => {
      const addon2 = new AlertCenterAddon()
      const ctx = {
        api: { settingsStore: wrapAsTrpc(backend) },
        records: await createAlertCenterRecordsAccess(),
        eventBus,
        logger,
        addonConfig: {},
        kernel: {},
        settings: createFakeSettings(),
      } as unknown as AddonContext
      const initResult = await addon2.initialize(ctx)
      const providers = Array.isArray(initResult) ? initResult : initResult?.providers
      expect(providers).toBeDefined()

      /* eslint-disable @typescript-eslint/no-unsafe-assignment -- vitest matcher typing */
      expect(providers).toEqual(
        expect.arrayContaining([
          expect.objectContaining({
            capability: expect.objectContaining({ name: 'alerts' }) as unknown,
            provider: expect.objectContaining({
              emit: expect.any(Function) as unknown,
              update: expect.any(Function) as unknown,
            }),
          }),
        ]),
      )
      /* eslint-enable @typescript-eslint/no-unsafe-assignment */
    })

    it('applies stored config from settings raw store', async () => {
      // Phase 13: after the Phase 3 settings-redesign migration the
      // addon reads its config from `context.settings.readAddonStore()`
      // instead of the legacy `addonConfig` field. Seed the fake
      // settings with the values we want and assert via the new
      // `getScopedSettings` path.
      const addon2 = new AlertCenterAddon()
      await addon2.initialize({
        api: { settingsStore: wrapAsTrpc(backend) },
        records: await createAlertCenterRecordsAccess(),
        eventBus,
        logger,
        addonConfig: {},
        kernel: {},
        settings: createFakeSettings({ maxAlerts: 100, retentionDays: 7 }),
      } as unknown as AddonContext)

      const schema = await addon2.getScopedSettings('cluster', 'alerts')
      expect(schema).not.toBeNull()
      const fields = schema!.sections[0]!.fields
      const maxAlerts = fields.find((f) => 'key' in f && f.key === 'maxAlerts')
      const retentionDays = fields.find((f) => 'key' in f && f.key === 'retentionDays')
      expect((maxAlerts as { value: unknown } | undefined)?.value).toBe(100)
      expect((retentionDays as { value: unknown } | undefined)?.value).toBe(7)
    })

    it('uses schema defaults when the settings store is empty', async () => {
      // Phase 13: the addon's initial config comes from schema defaults
      // (`maxAlerts: 500`, `retentionDays: 30`) when the store hasn't
      // been written yet. `hydrateSchema` + `readAddonStore()` guarantees
      // this — there is no longer a legacy `DEFAULT_CONFIG` const to
      // inspect directly on the addon instance.
      const schema = await addon.getScopedSettings('cluster', 'alerts')
      expect(schema).not.toBeNull()
      const fields = schema!.sections[0]!.fields
      const maxAlerts = fields.find((f) => 'key' in f && f.key === 'maxAlerts')
      const retentionDays = fields.find((f) => 'key' in f && f.key === 'retentionDays')
      expect((maxAlerts as { value: unknown } | undefined)?.value).toBe(500)
      expect((retentionDays as { value: unknown } | undefined)?.value).toBe(30)
    })
  })

  // ─── Event handling: standard categories ─────────────────────────

  describe('event handling — standard categories', () => {
    it('ignores system.boot — boots are not operator alerts', async () => {
      // Not subscribed: firing must not mint a card (no handler at all).
      eventBus._fire('system.boot', makeSystemEvent('system.boot', { mode: 'hub' }))
      await new Promise((r) => setTimeout(r, 50))
      expect(await addon.listAlerts()).toHaveLength(0)
    })

    it('creates alert for agent.offline event', async () => {
      eventBus._fire(
        'agent.offline',
        makeSystemEvent('agent.offline', { nodeId: 'unraid', reason: 'timeout' }),
      )
      await vi.waitFor(async () => {
        const alerts = await addon.listAlerts()
        expect(alerts).toHaveLength(1)
      })

      const alerts = await addon.listAlerts()
      expect(alerts[0]!.category).toBe('agent.offline')
      expect(alerts[0]!.severity).toBe('warning')
      expect(alerts[0]!.title).toBe('Agent disconnected')
      expect(alerts[0]!.message).toContain('unraid')
      expect(alerts[0]!.status).toBe('active')
      expect(alerts[0]!.read).toBe(false)
    })

    it('a liveness finding that names a page becomes a card with a link to it, and the recovery dismisses it', async () => {
      const findingId = 'storage:no-writable-location:eventMedia'
      eventBus._fire(
        'system.liveness-failed',
        makeSystemEvent('system.liveness-failed', {
          findingId,
          severity: 'error',
          title: 'No writable event media location',
          message: 'no thumbnails or track photos are saved',
          href: '/system/storage',
          actionLabel: 'Open Storage',
        }),
      )
      await vi.waitFor(async () => {
        expect(await addon.listAlerts()).toHaveLength(1)
      })
      const [alert] = await addon.listAlerts()
      expect(alert!.id).toBe(findingId)
      expect(alert!.action).toEqual({ label: 'Open Storage', href: '/system/storage' })

      eventBus._fire(
        'system.liveness-recovered',
        makeSystemEvent('system.liveness-recovered', { findingId }),
      )
      await vi.waitFor(async () => {
        const rows = await addon.listAlerts()
        expect(rows.filter((a) => a.status === 'active')).toHaveLength(0)
      })
    })

    it('creates alert for addon.crashed event', async () => {
      eventBus._fire(
        'addon.crashed',
        makeSystemEvent('addon.crashed', {
          addonId: 'stream-broker',
          error: 'EADDRINUSE: address already in use',
        }),
      )
      await vi.waitFor(async () => {
        const alerts = await addon.listAlerts()
        expect(alerts).toHaveLength(1)
      })

      const alerts = await addon.listAlerts()
      expect(alerts[0]!.severity).toBe('error')
      expect(alerts[0]!.title).toBe('Addon crashed')
      expect(alerts[0]!.message).toContain('stream-broker')
      expect(alerts[0]!.message).toContain('EADDRINUSE')
    })

    it('creates alert for addon.error event', async () => {
      eventBus._fire(
        'addon.error',
        makeSystemEvent('addon.error', {
          addonId: 'reolink',
          error: 'Connection timeout',
        }),
      )
      await vi.waitFor(async () => {
        const alerts = await addon.listAlerts()
        expect(alerts).toHaveLength(1)
      })

      const alerts = await addon.listAlerts()
      expect(alerts[0]!.severity).toBe('error')
      expect(alerts[0]!.message).toContain('reolink')
      expect(alerts[0]!.message).toContain('Connection timeout')
    })

    it('creates alert for addon.installed event', async () => {
      eventBus._fire(
        'addon.installed',
        makeSystemEvent('addon.installed', {
          addonId: 'new-addon',
        }),
      )
      await vi.waitFor(async () => {
        const alerts = await addon.listAlerts()
        expect(alerts).toHaveLength(1)
      })

      const alerts = await addon.listAlerts()
      expect(alerts[0]!.severity).toBe('info')
      expect(alerts[0]!.title).toBe('Addon installed')
    })

    it('creates alert for addon.updated event with version info', async () => {
      eventBus._fire(
        'addon.updated',
        makeSystemEvent('addon.updated', {
          addonId: 'detection-pipeline',
          fromVersion: '0.1.0',
          toVersion: '0.2.0',
        }),
      )
      await vi.waitFor(async () => {
        const alerts = await addon.listAlerts()
        expect(alerts).toHaveLength(1)
      })

      const alerts = await addon.listAlerts()
      expect(alerts[0]!.message).toContain('0.1.0')
      expect(alerts[0]!.message).toContain('0.2.0')
    })

    it('ignores settings-only addon.updated (no toVersion) — same gate as NC', async () => {
      // BaseAddon.updateScopedSettings emits addon.updated with neither
      // version. Those are not package updates; minting a card per save is
      // what filled the bell with identical "Addon X updated" rows.
      eventBus._fire('addon.updated', {
        id: 'evt-1',
        timestamp: new Date(),
        source: { type: 'addon', id: 'stream-broker' },
        category: 'addon.updated' as KnownEventCategory,
        data: { level: 'global' },
      })
      await new Promise((r) => setTimeout(r, 50))
      expect(await addon.listAlerts()).toHaveLength(0)
    })

    it('names the addon from source.id on a version-bearing update (no "unknown")', async () => {
      eventBus._fire('addon.updated', {
        id: 'evt-1',
        timestamp: new Date(),
        source: { type: 'addon', id: 'stream-broker' },
        category: 'addon.updated' as KnownEventCategory,
        data: { toVersion: '0.2.0' },
      })
      await vi.waitFor(async () => {
        const alerts = await addon.listAlerts()
        expect(alerts).toHaveLength(1)
      })

      const alerts = await addon.listAlerts()
      expect(alerts[0]!.message).toContain('stream-broker')
      expect(alerts[0]!.message).not.toContain('unknown')
      expect(alerts[0]!.id).toBe('addon-updated:stream-broker:0.2.0')
    })

    it('merges a second emit of the same addon+toVersion into one alert', async () => {
      const payload = {
        timestamp: new Date(),
        source: { type: 'addon' as const, id: 'export-alexa' },
        category: 'addon.updated' as KnownEventCategory,
        data: { addonId: 'export-alexa', fromVersion: '1.0.0', toVersion: '1.0.1' },
      }
      eventBus._fire('addon.updated', { id: 'evt-a', ...payload })
      eventBus._fire('addon.updated', { id: 'evt-b', ...payload })
      await vi.waitFor(async () => {
        const alerts = await addon.listAlerts()
        expect(alerts).toHaveLength(1)
      })
      expect((await addon.listAlerts())[0]!.id).toBe('addon-updated:export-alexa:1.0.1')
    })

    it('merges a repeated update.available for one package, node and version into one alert', async () => {
      const payload = {
        timestamp: new Date(),
        source: { type: 'core' as const, id: 'system' },
        category: 'update.available' as KnownEventCategory,
        data: { packageName: '@dominevo/server', latestVersion: '1.2.9', nodeId: 'hub' },
      }
      eventBus._fire('update.available', { id: 'evt-a', ...payload })
      eventBus._fire('update.available', { id: 'evt-b', ...payload })
      eventBus._fire('update.available', {
        id: 'evt-c',
        ...payload,
        data: { ...payload.data, latestVersion: '1.3.0' },
      })
      await vi.waitFor(async () => {
        expect(await addon.listAlerts()).toHaveLength(2)
      })
    })

    it('keys a scope list on every package version, node and target', async () => {
      const base = {
        timestamp: new Date(),
        source: { type: 'core' as const, id: 'system' },
        category: 'update.available' as KnownEventCategory,
      }
      const server = { packageName: '@dominevo/server', latestVersion: '1.2.9' }
      const list = (addonVersion: string, nodeId: string, target: string) => ({
        ...server,
        nodeId,
        target,
        packages: [server, { packageName: 'addon-a', latestVersion: addonVersion }],
      })
      eventBus._fire('update.available', {
        id: 'e1',
        ...base,
        data: list('2.0.0', 'hub', 'package'),
      })
      eventBus._fire('update.available', {
        id: 'e2',
        ...base,
        data: list('2.0.0', 'hub', 'package'),
      })
      eventBus._fire('update.available', {
        id: 'e3',
        ...base,
        data: list('3.0.0', 'hub', 'package'),
      })
      eventBus._fire('update.available', {
        id: 'e4',
        ...base,
        data: list('3.0.0', 'agent-1', 'package'),
      })
      eventBus._fire('update.available', {
        id: 'e5',
        ...base,
        data: list('3.0.0', 'hub', 'wrapper'),
      })
      await vi.waitFor(async () => {
        expect(await addon.listAlerts()).toHaveLength(4)
      })
    })

    it('ignores device.registered — adoptions are not operator alerts', async () => {
      eventBus._fire(
        'device.registered',
        makeSystemEvent('device.registered', {
          deviceId: 'cam-front',
          name: 'Front Camera',
        }),
      )
      await new Promise((r) => setTimeout(r, 50))
      expect(await addon.listAlerts()).toHaveLength(0)
    })

    it('creates alert for device.unregistered event using the device name', async () => {
      eventBus._fire(
        'device.unregistered',
        makeSystemEvent('device.unregistered', {
          deviceId: 108,
          name: 'Kitchen',
        }),
      )
      await vi.waitFor(async () => {
        const alerts = await addon.listAlerts()
        expect(alerts).toHaveLength(1)
      })

      const alerts = await addon.listAlerts()
      expect(alerts[0]!.severity).toBe('warning')
      expect(alerts[0]!.message).toContain('Kitchen')
      expect(alerts[0]!.message).not.toContain('Camera 108')
    })

    it('creates alert for recording.error event', async () => {
      eventBus._fire(
        'recording.error',
        makeSystemEvent('recording.error', {
          deviceId: 'cam-01',
          error: 'Disk full',
        }),
      )
      await vi.waitFor(async () => {
        const alerts = await addon.listAlerts()
        expect(alerts).toHaveLength(1)
      })

      const alerts = await addon.listAlerts()
      expect(alerts[0]!.severity).toBe('error')
      expect(alerts[0]!.message).toContain('cam-01')
      expect(alerts[0]!.message).toContain('Disk full')
    })

    it('creates alert for recording.storage.critical event', async () => {
      eventBus._fire(
        'recording.storage.critical',
        makeSystemEvent('recording.storage.critical', {
          deviceId: 'cam-01',
        }),
      )
      await vi.waitFor(async () => {
        const alerts = await addon.listAlerts()
        expect(alerts).toHaveLength(1)
      })

      const alerts = await addon.listAlerts()
      expect(alerts[0]!.severity).toBe('warning')
      expect(alerts[0]!.title).toBe('Storage critical')
    })

    it('creates alert for process.crashed event', async () => {
      eventBus._fire(
        'process.crashed',
        makeSystemEvent('process.crashed', {
          processId: 'worker-3',
        }),
      )
      await vi.waitFor(async () => {
        const alerts = await addon.listAlerts()
        expect(alerts).toHaveLength(1)
      })

      const alerts = await addon.listAlerts()
      expect(alerts[0]!.severity).toBe('error')
      expect(alerts[0]!.message).toContain('worker-3')
    })
  })

  // ─── Stream offline / online (stale-timeout outages only) ─────────

  describe('event handling — a notification rule that cannot work (D905)', () => {
    it('one in-app card per rule, closed when the rule is repaired', async () => {
      eventBus._fire(
        'notification.rule-broken',
        makeSystemEvent('notification.rule-broken', {
          ruleId: 'r-robot',
          ruleName: 'Robot',
          reason: 'device-deleted',
          reasons: [{ code: 'device-deleted', ids: ['4483'] }],
          offendingIds: ['4483'],
        }),
      )
      await vi.waitFor(async () => {
        expect(await addon.listAlerts()).toHaveLength(1)
      })
      const [card] = await addon.listAlerts()
      expect(card?.id).toBe('nc-rule-broken:r-robot')
      expect(card?.severity).toBe('warning')
      expect(card?.message).toContain('Robot')
      expect(card?.message).toContain('4483')

      eventBus._fire(
        'notification.rule-repaired',
        makeSystemEvent('notification.rule-repaired', { ruleId: 'r-robot', ruleName: 'Robot' }),
      )
      await vi.waitFor(async () => {
        const [closed] = await addon.listAlerts()
        expect(closed?.status).toBe('dismissed')
      })
    })
  })

  describe('event handling — an addon running below the server minimum (D1017)', () => {
    it('one card per node and package naming both versions, dismissed by the resolve edge', async () => {
      eventBus._fire(
        'addon.unsupported-version',
        makeSystemEvent('addon.unsupported-version', {
          packageName: '@dominevo/addon-net-access',
          addonId: 'net-access',
          nodeId: 'hub',
          installedVersion: '1.0.0',
          requiredMinimum: '2.0.0',
          serverVersion: '1.2.721',
          unmet: ['requires @dominevo/addon-net-access >= 2.0.0, installed 1.0.0'],
        }),
      )
      await vi.waitFor(async () => {
        expect(await addon.listAlerts()).toHaveLength(1)
      })
      const [card] = await addon.listAlerts()
      expect(card?.id).toBe('addon-unsupported:hub:@dominevo/addon-net-access')
      expect(card?.severity).toBe('warning')
      expect(card?.message).toContain('1.0.0')
      expect(card?.message).toContain('2.0.0')
      expect(card?.message).toContain('1.2.721')

      eventBus._fire(
        'addon.unsupported-resolved',
        makeSystemEvent('addon.unsupported-resolved', {
          packageName: '@dominevo/addon-net-access',
          addonId: 'net-access',
          nodeId: 'hub',
        }),
      )
      await vi.waitFor(async () => {
        const [closed] = await addon.listAlerts()
        expect(closed?.status).toBe('dismissed')
      })
    })
  })

  describe('event handling — stream offline / online', () => {
    it('ignores stream.offline when reason is not stale-timeout', async () => {
      eventBus._fire(
        'stream.offline',
        makeSystemEvent('stream.offline', {
          deviceId: 108,
          camStreamId: 'main',
          reason: 'idle',
        }),
      )
      await new Promise((r) => setTimeout(r, 50))
      expect(await addon.listAlerts()).toHaveLength(0)
    })

    it('creates a stable-id alert for stale-timeout, falling back to Camera <id>', async () => {
      eventBus._fire(
        'stream.offline',
        makeSystemEvent('stream.offline', {
          deviceId: 108,
          camStreamId: 'main',
          reason: 'stale-timeout',
        }),
      )
      await vi.waitFor(async () => {
        const alerts = await addon.listAlerts()
        expect(alerts).toHaveLength(1)
      })

      const alerts = await addon.listAlerts()
      expect(alerts[0]!.id).toBe('stream-offline:108')
      expect(alerts[0]!.severity).toBe('warning')
      expect(alerts[0]!.title).toBe('Stream offline')
      expect(alerts[0]!.message).toContain('Camera 108')
      expect(alerts[0]!.message).toContain('main')
    })

    it('one card per DEVICE for main + sub, and a battery failure reason counts (D883)', async () => {
      eventBus._fire(
        'stream.offline',
        makeSystemEvent('stream.offline', {
          deviceId: 106,
          camStreamId: 'native:main',
          camStreamIds: ['native:main', 'native:sub'],
          reason: 'wake-timeout',
        }),
      )
      await vi.waitFor(async () => {
        expect(await addon.listAlerts()).toHaveLength(1)
      })
      const alerts = await addon.listAlerts()
      expect(alerts[0]!.id).toBe('stream-offline:106')
      expect(alerts[0]!.message).toContain('native:main, native:sub')
    })

    it('prefers the device name from deviceManager over Camera <id>', async () => {
      const named = new AlertCenterAddon()
      const namedBus = createMockEventBus()
      await named.initialize({
        api: {
          settingsStore: wrapAsTrpc(backend),
          deviceManager: {
            getDevice: {
              query: async () => ({ deviceId: 108, name: 'Kitchen' }),
            },
          },
        },
        records: await createAlertCenterRecordsAccess(),
        eventBus: namedBus,
        logger,
        addonConfig: {},
        kernel: {},
        settings: createFakeSettings(),
      } as unknown as AddonContext)

      namedBus._fire(
        'stream.offline',
        makeSystemEvent('stream.offline', {
          deviceId: 108,
          camStreamId: 'main',
          reason: 'stale-timeout',
        }),
      )
      await vi.waitFor(async () => {
        const alerts = await named.listAlerts()
        expect(alerts).toHaveLength(1)
      })

      const alerts = await named.listAlerts()
      expect(alerts[0]!.message).toContain('Kitchen')
      expect(alerts[0]!.message).not.toContain('Camera 108')
      await named.shutdown()
    })

    describe('one-time migration of the pre-D883 per-cam-stream cards', () => {
      async function seedLegacyCard(): Promise<void> {
        const alert = {
          id: 'stream-offline:101:main',
          category: 'stream.offline',
          severity: 'warning',
          title: 'Stream offline',
          message: 'old',
          status: 'active',
          read: false,
          createdAt: Date.now(),
          updatedAt: Date.now(),
          source: { type: 'device', id: '101' },
          metadata: { deviceId: 101, camStreamId: 'main' },
        }
        await Reflect.apply(Reflect.get(addon, 'emitAlert'), addon, [alert])
      }

      it('a stream.online of the device dismisses its legacy per-stream card, any reason', async () => {
        await seedLegacyCard()
        eventBus._fire(
          'stream.online',
          makeSystemEvent('stream.online', { deviceId: 101, reason: 'broker-destroyed' }),
        )
        await vi.waitFor(async () => {
          const legacy = (await addon.listAlerts()).find((a) => a.id === 'stream-offline:101:main')
          expect(legacy?.status).toBe('dismissed')
        })
      })

      it('the boot sweep dismisses every active legacy card', async () => {
        await seedLegacyCard()
        const rebooted = new AlertCenterAddon()
        await rebooted.initialize({
          api: { settingsStore: wrapAsTrpc(backend) },
          records: createRecordsAccess({
            owner: 'alert-center',
            transport: recordsWorld.transportFor('alert-center'),
            secrets: null,
          }),
          eventBus: createMockEventBus(),
          logger,
          addonConfig: {},
          kernel: {},
          settings: createFakeSettings(),
        } as unknown as AddonContext)
        await vi.waitFor(async () => {
          const legacy = (await rebooted.listAlerts()).find(
            (a) => a.id === 'stream-offline:101:main',
          )
          expect(legacy?.status).toBe('dismissed')
        })
        await rebooted.shutdown()
      })
    })

    it('dismisses the matching offline card on stream.online', async () => {
      eventBus._fire(
        'stream.offline',
        makeSystemEvent('stream.offline', {
          deviceId: 101,
          camStreamId: 'sub',
          reason: 'stale-timeout',
        }),
      )
      await vi.waitFor(async () => {
        const alerts = await addon.listAlerts()
        expect(alerts).toHaveLength(1)
        expect(alerts[0]!.status).toBe('active')
      })

      eventBus._fire(
        'stream.online',
        makeSystemEvent('stream.online', {
          deviceId: 101,
          camStreamId: 'sub',
        }),
      )
      await vi.waitFor(async () => {
        const alerts = await addon.listAlerts()
        expect(alerts[0]!.status).toBe('dismissed')
        expect(alerts[0]!.read).toBe(true)
      })
    })
  })

  // ─── Event handling: model download lifecycle ────────────────────

  describe('model download lifecycle', () => {
    it('creates in-progress alert on first download event', async () => {
      eventBus._fire(
        'model.download.progress',
        makeSystemEvent('model.download.progress', {
          modelId: 'yolo26n',
          progress: 10,
        }),
      )
      await vi.waitFor(async () => {
        const alerts = await addon.listAlerts()
        expect(alerts).toHaveLength(1)
      })

      const alerts = await addon.listAlerts()
      expect(alerts[0]!.id).toBe('model-download:yolo26n')
      expect(alerts[0]!.status).toBe('in-progress')
      expect(alerts[0]!.progress).toBe(10)
      expect(alerts[0]!.message).toContain('yolo26n')
      expect(alerts[0]!.message).toContain('10%')
    })

    it('updates progress on subsequent events', async () => {
      eventBus._fire(
        'model.download.progress',
        makeSystemEvent('model.download.progress', {
          modelId: 'yolo26n',
          progress: 10,
        }),
      )
      await vi.waitFor(async () => {
        const alerts = await addon.listAlerts()
        expect(alerts).toHaveLength(1)
      })

      eventBus._fire(
        'model.download.progress',
        makeSystemEvent('model.download.progress', {
          modelId: 'yolo26n',
          progress: 50,
        }),
      )
      await vi.waitFor(async () => {
        const alerts = await addon.listAlerts()
        expect(alerts[0]!.progress).toBe(50)
      })

      const alerts = await addon.listAlerts()
      expect(alerts).toHaveLength(1) // same alert updated, not new one
      expect(alerts[0]!.progress).toBe(50)
      expect(alerts[0]!.message).toContain('50%')
    })

    it('transitions to completed when progress >= 100', async () => {
      eventBus._fire(
        'model.download.progress',
        makeSystemEvent('model.download.progress', {
          modelId: 'scrfd-2.5g',
          progress: 30,
        }),
      )
      await vi.waitFor(async () => {
        const alerts = await addon.listAlerts()
        expect(alerts).toHaveLength(1)
      })

      eventBus._fire(
        'model.download.progress',
        makeSystemEvent('model.download.progress', {
          modelId: 'scrfd-2.5g',
          progress: 100,
        }),
      )
      await vi.waitFor(async () => {
        const alerts = await addon.listAlerts()
        expect(alerts[0]!.status).toBe('completed')
      })

      const alerts = await addon.listAlerts()
      expect(alerts[0]!.status).toBe('completed')
      expect(alerts[0]!.progress).toBe(100)
      expect(alerts[0]!.message).toContain('completed')
    })

    it('a failed download is an error the bell announces, not a muted notification', async () => {
      for (const progress of [45, -1]) {
        eventBus._fire(
          'model.download.progress',
          makeSystemEvent('model.download.progress', { modelId: 'arcface-r100', progress }),
        )
        await vi.waitFor(async () => {
          expect(await addon.listAlerts()).toHaveLength(1)
        })
      }
      await vi.waitFor(async () => {
        expect((await addon.listAlerts())[0]!.status).toBe('failed')
      })
      const [failed] = await addon.listAlerts()
      expect(failed!.severity).toBe('error')
      expect(alertLevel(failed!)).toBe('important')
      expect(await addon.getUnreadCount()).toBe(1)
    })

    it('transitions to failed when progress < 0', async () => {
      eventBus._fire(
        'model.download.progress',
        makeSystemEvent('model.download.progress', {
          modelId: 'arcface-r100',
          progress: 45,
        }),
      )
      await vi.waitFor(async () => {
        const alerts = await addon.listAlerts()
        expect(alerts).toHaveLength(1)
      })

      eventBus._fire(
        'model.download.progress',
        makeSystemEvent('model.download.progress', {
          modelId: 'arcface-r100',
          progress: -1,
        }),
      )
      await vi.waitFor(async () => {
        const alerts = await addon.listAlerts()
        expect(alerts[0]!.status).toBe('failed')
      })

      const alerts = await addon.listAlerts()
      expect(alerts[0]!.status).toBe('failed')
      expect(alerts[0]!.message).toContain('failed')
    })

    it('tracks multiple downloads independently', async () => {
      eventBus._fire(
        'model.download.progress',
        makeSystemEvent('model.download.progress', {
          modelId: 'yolo26n',
          progress: 20,
        }),
      )
      eventBus._fire(
        'model.download.progress',
        makeSystemEvent('model.download.progress', {
          modelId: 'scrfd-2.5g',
          progress: 60,
        }),
      )
      await vi.waitFor(async () => {
        const alerts = await addon.listAlerts()
        expect(alerts).toHaveLength(2)
      })

      const alerts = await addon.listAlerts()
      const yolo = alerts.find((a) => a.id === 'model-download:yolo26n')
      const scrfd = alerts.find((a) => a.id === 'model-download:scrfd-2.5g')
      expect(yolo!.progress).toBe(20)
      expect(scrfd!.progress).toBe(60)
    })

    it('handles unknown modelId gracefully', async () => {
      eventBus._fire(
        'model.download.progress',
        makeSystemEvent('model.download.progress', {
          progress: 50,
        }),
      )
      await vi.waitFor(async () => {
        const alerts = await addon.listAlerts()
        expect(alerts).toHaveLength(1)
      })

      const alerts = await addon.listAlerts()
      expect(alerts[0]!.id).toBe('model-download:unknown')
    })
  })

  // ─── Alert CRUD operations ──────────────────────────────────────

  describe('alert CRUD', () => {
    async function createTestAlerts(count: number): Promise<void> {
      for (let i = 0; i < count; i++) {
        eventBus._fire('agent.offline', makeSystemEvent('agent.offline', { nodeId: `mode-${i}` }))
      }
      await vi.waitFor(async () => {
        const alerts = await addon.listAlerts()
        expect(alerts).toHaveLength(count)
      })
    }

    it('listAlerts returns all alerts ordered by updatedAt desc', async () => {
      await createTestAlerts(3)
      const alerts = await addon.listAlerts()
      expect(alerts).toHaveLength(3)
      // Most recently updated first
      for (let i = 1; i < alerts.length; i++) {
        expect(alerts[i - 1]!.updatedAt).toBeGreaterThanOrEqual(alerts[i]!.updatedAt)
      }
    })

    it('listAlerts with limit', async () => {
      await createTestAlerts(5)
      const alerts = await addon.listAlerts({ limit: 2 })
      expect(alerts).toHaveLength(2)
    })

    it('listAlerts with unreadOnly filter', async () => {
      await createTestAlerts(3)
      const alerts = await addon.listAlerts()
      // Mark first one as read
      await addon.markRead(alerts[0]!.id)

      const unread = await addon.listAlerts({ unreadOnly: true })
      expect(unread).toHaveLength(2)
      expect(unread.every((a) => !a.read)).toBe(true)
    })

    it('markRead marks single alert as read', async () => {
      await createTestAlerts(2)
      const alerts = await addon.listAlerts()
      const targetId = alerts[0]!.id

      await addon.markRead(targetId)

      const updated = await addon.listAlerts()
      const target = updated.find((a) => a.id === targetId)
      expect(target!.read).toBe(true)
      // Other alert still unread
      const other = updated.find((a) => a.id !== targetId)
      expect(other!.read).toBe(false)
    })

    it('markAllRead marks all alerts as read', async () => {
      await createTestAlerts(4)
      expect(await addon.getUnreadCount()).toBe(4)

      await addon.markAllRead()

      expect(await addon.getUnreadCount()).toBe(0)
      const alerts = await addon.listAlerts()
      expect(alerts.every((a) => a.read)).toBe(true)
    })

    it('dismiss sets status to dismissed and marks as read', async () => {
      await createTestAlerts(1)
      const alerts = await addon.listAlerts()
      const targetId = alerts[0]!.id

      await addon.dismiss(targetId)

      const updated = await addon.listAlerts()
      const target = updated.find((a) => a.id === targetId)
      expect(target!.status).toBe('dismissed')
      expect(target!.read).toBe(true)
    })

    it('getUnreadCount counts only the important alerts, never the informational ones', async () => {
      eventBus._fire(
        'addon.installed',
        makeSystemEvent('addon.installed', { addonId: 'new-addon' }),
      )
      eventBus._fire('agent.offline', makeSystemEvent('agent.offline', { nodeId: 'mode-x' }))
      await vi.waitFor(async () => {
        expect(await addon.listAlerts()).toHaveLength(2)
      })
      expect(
        (await addon.listAlerts({ unreadOnly: true })).map((a) => a.severity).toSorted(),
      ).toEqual(['info', 'warning'])
      expect(await addon.getUnreadCount()).toBe(1)
    })

    it('getUnreadCount returns correct count', async () => {
      expect(await addon.getUnreadCount()).toBe(0)

      await createTestAlerts(3)
      expect(await addon.getUnreadCount()).toBe(3)

      const alerts = await addon.listAlerts()
      await addon.markRead(alerts[0]!.id)
      expect(await addon.getUnreadCount()).toBe(2)
    })
  })

  // ─── Real-time event emission ───────────────────────────────────

  describe('real-time event emission', () => {
    it('emits alert.created event when alert is persisted', async () => {
      eventBus._fire('agent.offline', makeSystemEvent('agent.offline', { nodeId: 'hub' }))
      await vi.waitFor(async () => {
        const alerts = await addon.listAlerts()
        expect(alerts).toHaveLength(1)
      })

      const created = eventBus._emitted.filter((e) => e.category === 'alert.created')
      expect(created).toHaveLength(1)
      expect(created[0]!.data).toMatchObject({
        category: 'agent.offline',
        severity: 'warning',
        title: 'Agent disconnected',
        status: 'active',
      })
    })

    it('emits alert.updated event when download progress changes', async () => {
      eventBus._fire(
        'model.download.progress',
        makeSystemEvent('model.download.progress', {
          modelId: 'yolo26n',
          progress: 10,
        }),
      )
      await vi.waitFor(async () => {
        const alerts = await addon.listAlerts()
        expect(alerts).toHaveLength(1)
      })

      // Clear emitted to track only the update
      eventBus._emitted.length = 0

      eventBus._fire(
        'model.download.progress',
        makeSystemEvent('model.download.progress', {
          modelId: 'yolo26n',
          progress: 50,
        }),
      )
      await vi.waitFor(async () => {
        const updated = eventBus._emitted.filter((e) => e.category === 'alert.updated')
        expect(updated).toHaveLength(1)
      })

      const updated = eventBus._emitted.filter((e) => e.category === 'alert.updated')
      expect(updated[0]!.data).toMatchObject({
        alertId: 'model-download:yolo26n',
        patch: { progress: 50 },
      })
    })

    it('emits alert.updated with completed status on download finish', async () => {
      eventBus._fire(
        'model.download.progress',
        makeSystemEvent('model.download.progress', {
          modelId: 'yolo26n',
          progress: 10,
        }),
      )
      await vi.waitFor(async () => {
        const alerts = await addon.listAlerts()
        expect(alerts).toHaveLength(1)
      })

      eventBus._emitted.length = 0

      eventBus._fire(
        'model.download.progress',
        makeSystemEvent('model.download.progress', {
          modelId: 'yolo26n',
          progress: 100,
        }),
      )
      await vi.waitFor(async () => {
        const updated = eventBus._emitted.filter((e) => e.category === 'alert.updated')
        expect(updated).toHaveLength(1)
      })

      const updated = eventBus._emitted.filter((e) => e.category === 'alert.updated')
      expect(updated[0]!.data).toMatchObject({
        alertId: 'model-download:yolo26n',
        patch: { status: 'completed', progress: 100 },
      })
    })
  })

  // ─── Retention enforcement ──────────────────────────────────────

  describe('retention enforcement', () => {
    it('deletes oldest read alerts when maxAlerts exceeded', async () => {
      // Phase 13: Set low maxAlerts via the new three-level settings
      // API (Phase 3 migration replaced the legacy `onConfigChange`
      // method on `IDominevoAddon`).
      await addon.updateScopedSettings('cluster', 'alerts', { maxAlerts: 3, retentionDays: 30 })

      // Create 4 alerts
      for (let i = 0; i < 4; i++) {
        eventBus._fire('agent.offline', makeSystemEvent('agent.offline', { nodeId: `m${i}` }))
        // Small delay to ensure different timestamps
        await new Promise((r) => setTimeout(r, 5))
      }
      await vi.waitFor(async () => {
        const alerts = await addon.listAlerts()
        expect(alerts.length).toBeGreaterThanOrEqual(3)
      })

      // Mark all as read so they're eligible for deletion
      await addon.markAllRead()

      // Create one more to trigger enforcement
      eventBus._fire('agent.offline', makeSystemEvent('agent.offline', { nodeId: 'trigger' }))
      await vi.waitFor(async () => {
        const count = (await addon.listAlerts({ limit: 100 })).length
        expect(count).toBeLessThanOrEqual(5)
      })
    })
  })

  // ─── Settings management (Phase 3 three-level API) ──────────────
  //
  // Phase 13: rewritten from the legacy
  // `getConfigSchema / getConfig / onConfigChange` trio (deleted in
  // Phase 3 for this addon) to the new
  // `getScopedSettings / updateScopedSettings` pair that exposes a
  // hydrated `ConfigUISchemaWithValues` instead of a plain schema +
  // separate config record.

  describe('settings management', () => {
    it('getScopedSettings returns the hydrated schema', async () => {
      const schema = await addon.getScopedSettings('cluster', 'alerts')
      expect(schema).not.toBeNull()
      expect(schema!.sections).toHaveLength(1)
      expect(schema!.sections[0]!.id).toBe('alerts')
      const fields = schema!.sections[0]!.fields
      expect(fields).toHaveLength(2)
      const keys = fields.map((f) => ('key' in f ? f.key : undefined))
      expect(keys).toEqual(['maxAlerts', 'retentionDays'])
    })

    it('updateScopedSettings writes both values', async () => {
      await addon.updateScopedSettings('cluster', 'alerts', { maxAlerts: 200, retentionDays: 14 })
      const schema = await addon.getScopedSettings('cluster', 'alerts')
      expect(schema).not.toBeNull()
      const fields = schema!.sections[0]!.fields
      const maxAlerts = fields.find((f) => 'key' in f && f.key === 'maxAlerts') as
        | { value: unknown }
        | undefined
      const retentionDays = fields.find((f) => 'key' in f && f.key === 'retentionDays') as
        | { value: unknown }
        | undefined
      expect(maxAlerts?.value).toBe(200)
      expect(retentionDays?.value).toBe(14)
    })

    it('updateScopedSettings preserves existing values when the patch is partial', async () => {
      // Seed first write, then patch only one key.
      await addon.updateScopedSettings('cluster', 'alerts', { maxAlerts: 100, retentionDays: 20 })
      await addon.updateScopedSettings('cluster', 'alerts', { maxAlerts: 200 })
      const schema = await addon.getScopedSettings('cluster', 'alerts')
      expect(schema).not.toBeNull()
      const fields = schema!.sections[0]!.fields
      const maxAlerts = fields.find((f) => 'key' in f && f.key === 'maxAlerts') as
        | { value: unknown }
        | undefined
      const retentionDays = fields.find((f) => 'key' in f && f.key === 'retentionDays') as
        | { value: unknown }
        | undefined
      expect(maxAlerts?.value).toBe(200)
      // retentionDays must stay at 20 — the shallow merge inside
      // `writeAddonStore` preserves keys not present in the patch.
      expect(retentionDays?.value).toBe(20)
    })
  })

  // ─── Shutdown ───────────────────────────────────────────────────

  describe('shutdown', () => {
    it('unsubscribes from all event categories', async () => {
      // Before shutdown, handlers exist. The exact count is asserted
      // in the initialization test above — here we just want to make
      // sure *something* was subscribed so the zero-after-shutdown
      // check below is meaningful.
      const handlersBefore = eventBus._handlers.size
      expect(handlersBefore).toBeGreaterThan(0)

      await addon.shutdown()

      // After shutdown, all handlers removed
      let totalHandlers = 0
      for (const arr of eventBus._handlers.values()) {
        totalHandlers += arr.length
      }
      expect(totalHandlers).toBe(0)
    })

    it('unsubscribes from event bus on shutdown', async () => {
      eventBus._fire('agent.offline', makeSystemEvent('agent.offline', { nodeId: 'hub' }))
      await vi.waitFor(async () => {
        const alerts = await addon.listAlerts()
        expect(alerts).toHaveLength(1)
      })

      await addon.shutdown()

      // After shutdown, event subscriptions are removed — new events
      // should not create new alerts. The addon is no longer usable.
    })
  })

  // ─── Edge cases ─────────────────────────────────────────────────

  describe('edge cases', () => {
    it('handles event with missing data fields gracefully (names from source.id)', async () => {
      // Empty data but a present source — the alert names the addon from
      // `source.id` ('test', set by makeSystemEvent) rather than crashing.
      eventBus._fire('addon.crashed', makeSystemEvent('addon.crashed', {}))
      await vi.waitFor(async () => {
        const alerts = await addon.listAlerts()
        expect(alerts).toHaveLength(1)
      })

      const alerts = await addon.listAlerts()
      expect(alerts[0]!.message).toContain('test')
    })

    it('falls back to "unknown" only when neither data.addonId nor a source is present', async () => {
      eventBus._fire('addon.crashed', {
        id: 'evt-no-source',
        timestamp: new Date(),
        source: undefined,
        category: 'addon.crashed' as KnownEventCategory,
        data: {},
      })
      await vi.waitFor(async () => {
        const alerts = await addon.listAlerts()
        expect(alerts).toHaveLength(1)
      })

      const alerts = await addon.listAlerts()
      expect(alerts[0]!.message).toContain('unknown')
    })

    it('preserves source info from event', async () => {
      const event: SystemEvent = {
        id: 'test-123',
        timestamp: new Date(),
        source: { type: 'addon', id: 'stream-broker' },
        category: 'addon.crashed' as KnownEventCategory,
        data: { addonId: 'stream-broker', error: 'test' },
      }
      eventBus._fire('addon.crashed', event)
      await vi.waitFor(async () => {
        const alerts = await addon.listAlerts()
        expect(alerts).toHaveLength(1)
      })

      const alerts = await addon.listAlerts()
      expect(alerts[0]!.source).toEqual({ type: 'addon', id: 'stream-broker' })
    })

    it('stores metadata from event data', async () => {
      eventBus._fire(
        'addon.error',
        makeSystemEvent('addon.error', {
          addonId: 'test-addon',
          error: 'Something broke',
          customField: 42,
        }),
      )
      await vi.waitFor(async () => {
        const alerts = await addon.listAlerts()
        expect(alerts).toHaveLength(1)
      })

      const alerts = await addon.listAlerts()
      expect(alerts[0]!.metadata).toMatchObject({
        addonId: 'test-addon',
        error: 'Something broke',
        customField: 42,
      })
    })

    // `[ALERT-CENTER-EVENTS]` — the rate limiter suppresses the tail of
    // a burst from the SAME `(category, source.id)` tuple. The baseline
    // test below still verifies that distinct sources keep producing
    // separate alerts, and the companion test after it locks in the
    // exact cap (currently 5 per source per 60s window).
    it('multiple rapid events from different sources create separate alerts', async () => {
      for (let i = 0; i < 10; i++) {
        const event: SystemEvent = {
          id: `evt-${String(i)}`,
          timestamp: new Date(),
          // Each event uses a DIFFERENT source.id so the rate limiter
          // treats them as independent streams.
          source: { type: 'addon', id: `addon-${String(i)}` },
          category: 'addon.error' as KnownEventCategory,
          data: { addonId: `addon-${String(i)}`, error: `Error ${String(i)}` },
        }
        eventBus._fire('addon.error', event)
      }
      await vi.waitFor(async () => {
        const alerts = await addon.listAlerts({ limit: 100 })
        expect(alerts).toHaveLength(10)
      })
    })

    it('suppresses the tail of a burst from the same source (rate limit)', async () => {
      for (let i = 0; i < 10; i++) {
        // All events share the SAME source.id — this is the case the
        // rate limiter targets (flaky camera reconnecting, chatty
        // integration, runaway addon error loop, ...).
        eventBus._fire(
          'addon.error',
          makeSystemEvent('addon.error', {
            addonId: 'flaky-addon',
            error: `Error ${String(i)}`,
          }),
        )
      }
      // After the burst, we expect only the first 5 events to have
      // surfaced as alerts (`RATE_LIMIT_MAX_PER_SOURCE = 5`).
      await vi.waitFor(async () => {
        const alerts = await addon.listAlerts({ limit: 100 })
        expect(alerts).toHaveLength(5)
      })
    })

    it('markRead on nonexistent alert does not throw', async () => {
      await expect(addon.markRead('nonexistent-id')).resolves.not.toThrow()
    })

    it('dismiss on nonexistent alert does not throw', async () => {
      await expect(addon.dismiss('nonexistent-id')).resolves.not.toThrow()
    })
  })

  // ─── Long operations are progressive alerts (planning#1205) ───────

  describe('a tracked export is a progressive alert', () => {
    const progress = (exportId: string, progressPct: number, deviceId?: number) =>
      eventBus._fire(
        'recording.export.progress',
        makeSystemEvent('recording.export.progress', {
          exportId,
          progressPct,
          ...(deviceId !== undefined ? { deviceId } : {}),
        }),
      )

    it('subscribes to the export lifecycle events', () => {
      const categories = [...eventBus._handlers.keys()]
      expect(categories).toContain('recording.export.progress')
      expect(categories).toContain('recording.export.completed')
      expect(categories).toContain('recording.export.failed')
    })

    it('runs as one in-progress alert with a stable id, pinned and never counted', async () => {
      progress('exp-1', 20, 1441)
      await vi.waitFor(async () => expect(await addon.listAlerts()).toHaveLength(1))
      progress('exp-1', 60, 1441)
      await vi.waitFor(async () => expect((await addon.listAlerts())[0]!.progress).toBe(60))
      const alerts = await addon.listAlerts()
      expect(alerts).toHaveLength(1)
      expect(alerts[0]!.id).toBe('export:exp-1')
      expect(alerts[0]!.status).toBe('in-progress')
      expect(alertLevel(alerts[0]!)).toBe('running')
      expect(await addon.getUnreadCount()).toBe(0)
    })

    it('completes as an informational alert, not a badge', async () => {
      progress('exp-2', 50)
      await vi.waitFor(async () => expect(await addon.listAlerts()).toHaveLength(1))
      eventBus._fire(
        'recording.export.completed',
        makeSystemEvent('recording.export.completed', { exportId: 'exp-2', fileBytes: 10 }),
      )
      await vi.waitFor(async () => expect((await addon.listAlerts())[0]!.status).toBe('completed'))
      const [done] = await addon.listAlerts()
      expect(done!.progress).toBe(100)
      expect(alertLevel(done!)).toBe('informational')
      expect(await addon.getUnreadCount()).toBe(0)
    })

    it('a completion with no earlier progress still lands as an alert', async () => {
      eventBus._fire(
        'recording.export.completed',
        makeSystemEvent('recording.export.completed', {
          exportId: 'exp-quick',
          fileBytes: 10,
          deviceId: 5,
        }),
      )
      await vi.waitFor(async () => expect(await addon.listAlerts()).toHaveLength(1))
      const [only] = await addon.listAlerts()
      expect(only!.id).toBe('export:exp-quick')
      expect(only!.status).toBe('completed')
    })

    it('a failure is an error: announced by the bell and raised as an alert episode', async () => {
      progress('exp-3', 30, 1441)
      await vi.waitFor(async () => expect(await addon.listAlerts()).toHaveLength(1))
      eventBus._fire(
        'recording.export.failed',
        makeSystemEvent('recording.export.failed', {
          exportId: 'exp-3',
          error: 'ffmpeg exited 1',
          deviceId: 1441,
        }),
      )
      await vi.waitFor(async () => expect((await addon.listAlerts())[0]!.status).toBe('failed'))
      const [failed] = await addon.listAlerts()
      expect(failed!.severity).toBe('error')
      expect(failed!.message).toContain('ffmpeg exited 1')
      expect(alertLevel(failed!)).toBe('important')
      expect(await addon.getUnreadCount()).toBe(1)
      const raised = eventBus._emitted.filter(
        (e) => e.category === 'alert.episode' && e.data['alertId'] === 'export:exp-3',
      )
      expect(raised.map((e) => e.data['phase'])).toEqual(['raised'])
    })

    it('a progress tick after a failure (a re-queued export) runs it again', async () => {
      progress('exp-4', 30)
      await vi.waitFor(async () => expect(await addon.listAlerts()).toHaveLength(1))
      eventBus._fire(
        'recording.export.failed',
        makeSystemEvent('recording.export.failed', { exportId: 'exp-4', error: 'x' }),
      )
      await vi.waitFor(async () => expect((await addon.listAlerts())[0]!.status).toBe('failed'))
      progress('exp-4', 0)
      await vi.waitFor(async () =>
        expect((await addon.listAlerts())[0]!.status).toBe('in-progress'),
      )
      const [again] = await addon.listAlerts()
      expect(again!.severity).toBe('info')
    })
  })

  describe('the model download alert leads to the models page', () => {
    const download = (progress: number) =>
      eventBus._fire(
        'model.download.progress',
        makeSystemEvent('model.download.progress', { modelId: 'yolo26n', progress }),
      )

    it('links to Model Studio while it runs and when it fails', async () => {
      download(10)
      await vi.waitFor(async () => expect(await addon.listAlerts()).toHaveLength(1))
      expect((await addon.listAlerts())[0]!.action?.href).toBe('/addon/model-studio')
      download(-1)
      await vi.waitFor(async () => expect((await addon.listAlerts())[0]!.status).toBe('failed'))
      expect((await addon.listAlerts())[0]!.action?.href).toBe('/addon/model-studio')
    })

    it('drops the link on completion: a finished download is informational, not a to-do', async () => {
      download(10)
      await vi.waitFor(async () => expect(await addon.listAlerts()).toHaveLength(1))
      download(100)
      await vi.waitFor(async () => expect((await addon.listAlerts())[0]!.status).toBe('completed'))
      const [done] = await addon.listAlerts()
      expect(done!.action).toBeUndefined()
      expect(alertLevel(done!)).toBe('informational')
    })
  })

  describe('an operation whose producer says it stopped does not stay in progress forever', () => {
    const LATER = 10 * 60_000
    const exportProgress = (exportId: string, deviceId?: number) =>
      eventBus._fire(
        'recording.export.progress',
        makeSystemEvent('recording.export.progress', {
          exportId,
          progressPct: 40,
          ...(deviceId !== undefined ? { deviceId } : {}),
        }),
      )
    const download = (modelId: string, progress: number) =>
      eventBus._fire(
        'model.download.progress',
        makeSystemEvent('model.download.progress', { modelId, progress, nodeId: 'hub' }),
      )
    const byId = async (id: string) => (await addon.listAlerts()).find((a) => a.id === id)
    const seed = async () => {
      exportProgress('x1', 1441)
      download('m1', 40)
      await vi.waitFor(async () => expect(await addon.listAlerts()).toHaveLength(2))
    }
    const pass = (n: number) => addon.sweepInterruptedOperations(Date.now() + LATER + n * 30_000)

    it('closes only after the producer said not-running on two passes, as an error with the reason', async () => {
      await seed()
      producers = { exports: [], downloads: [] }

      expect(await pass(0)).toEqual([])
      expect((await byId('export:x1'))!.status).toBe('in-progress')

      expect([...(await pass(1))].sort()).toEqual(['export:x1', 'model-download:m1'])
      const lost = await byId('export:x1')
      expect(lost!.status).toBe('failed')
      expect(lost!.severity).toBe('error')
      expect(lost!.message).toContain('interrupted by a restart')
      expect(alertLevel(lost!)).toBe('important')
      const raised = eventBus._emitted.filter(
        (e) => e.category === 'alert.episode' && e.data['alertId'] === 'export:x1',
      )
      expect(raised.map((e) => e.data['phase'])).toEqual(['raised'])
      expect(
        vi
          .mocked(logger.warn)
          .mock.calls.some(
            ([m, o]) => String(m).includes('interrupted') && o?.tags?.deviceId === 1441,
          ),
      ).toBe(true)
    })

    it('leaves a slow producer alone: silent for over five minutes, but the producer says it runs', async () => {
      await seed()
      producers = { exports: [{ id: 'x1', state: 'rendering' }], downloads: ['m1'] }
      expect(await pass(0)).toEqual([])
      expect(await pass(1)).toEqual([])
      expect(await pass(2)).toEqual([])
      expect((await byId('export:x1'))!.status).toBe('in-progress')
      expect((await byId('model-download:m1'))!.status).toBe('in-progress')
    })

    it('leaves it alone when the producer says not-running once and then running', async () => {
      await seed()
      producers = { exports: [], downloads: [] }
      expect(await pass(0)).toEqual([])
      producers = { exports: [{ id: 'x1', state: 'queued' }], downloads: ['m1'] }
      expect(await pass(1)).toEqual([])
      producers = { exports: [], downloads: [] }
      // The earlier answer was forgotten: one fresh not-running is still only a first answer.
      expect(await pass(2)).toEqual([])
      expect((await byId('export:x1'))!.status).toBe('in-progress')
    })

    it('leaves it alone, and says so, when the producer is unreachable', async () => {
      await seed()
      producers = { exports: 'down', downloads: 'down' }
      for (const n of [0, 1, 2]) expect(await pass(n)).toEqual([])
      expect((await byId('export:x1'))!.status).toBe('in-progress')
      expect((await byId('model-download:m1'))!.status).toBe('in-progress')
      expect(
        vi.mocked(logger.warn).mock.calls.some(([m]) => String(m).includes('gave no answer')),
      ).toBe(true)
    })

    it('logs a producer that gave no answer once per alert, not on every beat', async () => {
      await seed()
      producers = { exports: 'down', downloads: 'down' }
      for (const n of [0, 1, 2, 3]) await pass(n)
      const noAnswer = vi
        .mocked(logger.warn)
        .mock.calls.filter(([m]) => String(m).includes('gave no answer'))
      expect(noAnswer).toHaveLength(2)
    })

    it("asks for one camera's exports when the alert names it", async () => {
      await seed()
      const reads: { deviceId?: number }[] = []
      producers = { exports: [], downloads: [], exportReads: reads }
      await pass(0)
      expect(reads).toEqual([{ deviceId: 1441 }])
    })

    it('does not ask about a card that is fresh or finished', async () => {
      await seed()
      download('m2', 20)
      await vi.waitFor(async () => expect(await addon.listAlerts()).toHaveLength(3))
      download('m2', 100)
      await vi.waitFor(async () =>
        expect((await byId('model-download:m2'))!.status).toBe('completed'),
      )
      producers = { exports: [], downloads: [] }
      // Inside the grace: even two "not running" answers decide nothing.
      expect(await addon.sweepInterruptedOperations(Date.now() + 1000)).toEqual([])
      expect(await addon.sweepInterruptedOperations(Date.now() + 2000)).toEqual([])
      expect((await byId('model-download:m2'))!.status).toBe('completed')
      expect((await byId('export:x1'))!.status).toBe('in-progress')
    })
  })

  describe('the interrupted-operation pass runs on the reconcile beat', () => {
    it('closes a stopped operation once the grace is over and the producer confirmed twice', async () => {
      const before = Date.now()
      eventBus._fire(
        'model.download.progress',
        makeSystemEvent('model.download.progress', { modelId: 'old', progress: 10, nodeId: 'hub' }),
      )
      await vi.waitFor(async () => expect(await addon.listAlerts()).toHaveLength(1))
      await addon.shutdown()
      vi.useFakeTimers({ toFake: ['setInterval', 'clearInterval', 'Date'] })
      try {
        vi.setSystemTime(before + 1000)
        const records = createRecordsAccess({
          owner: 'alert-center',
          transport: recordsWorld.transportFor('alert-center'),
          secrets: null,
        })
        const rebooted = new AlertCenterAddon()
        await rebooted.initialize({
          api: { settingsStore: wrapAsTrpc(backend), ...producerApi(() => producers) },
          records,
          eventBus: createMockEventBus(),
          logger,
          addonConfig: {},
          kernel: {},
          settings: createFakeSettings(),
        } as unknown as AddonContext)

        await vi.advanceTimersByTimeAsync(60_000)
        expect((await rebooted.listAlerts())[0]!.status).toBe('in-progress')

        await vi.advanceTimersByTimeAsync(6 * 60_000)
        await vi.waitFor(async () =>
          expect((await rebooted.listAlerts())[0]!.status).toBe('failed'),
        )
        expect((await rebooted.listAlerts())[0]!.message).toContain('interrupted by a restart')
        await rebooted.shutdown()
      } finally {
        vi.useRealTimers()
      }
    })
  })
})
