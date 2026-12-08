/**
 * Deleting a drained location, through the REAL path: the pressure manager's
 * drain sweeps produce the confirmation, `drainCompletionOf` maps it (the
 * addon's own wiring), and `StorageOrchestratorService.deleteLocation` decides.
 * A hand-injected "drained" probe would pass whatever the sweep really knew.
 */
import type {
  IScopedLogger,
  IStorageEvictableProvider,
  IStorageProviderImpl,
} from '@dominevo/types'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { DrainState } from '../drain-ratchet.js'
import { StorageOrchestratorService } from '../storage-orchestrator.service.js'
import {
  type DrainStateStore,
  drainCompletionOf,
  StoragePressureManager,
} from '../storage-pressure-manager.js'

function makeLogger(): IScopedLogger {
  return {
    error: vi.fn(),
    warn: vi.fn(),
    info: vi.fn(),
    debug: vi.fn(),
    child: vi.fn().mockReturnThis(),
    withTags: vi.fn().mockReturnThis(),
  } as unknown as IScopedLogger
}

class MemoryDrainStore implements DrainStateStore {
  readonly rows = new Map<string, DrainState>()
  load(): Promise<readonly DrainState[]> {
    return Promise.resolve([...this.rows.values()])
  }
  save(state: DrainState): Promise<void> {
    this.rows.set(state.locationId, state)
    return Promise.resolve()
  }
  clear(locationId: string): Promise<void> {
    this.rows.delete(locationId)
    return Promise.resolve()
  }
}

const ID = 'eventMedia:default'
const OCCUPIED = {
  state: 'occupied',
  sample: '/data/ev/cam1/events/a.jpg',
  root: '/data/ev',
} as const

describe('deleting a drained location', () => {
  let service: StorageOrchestratorService
  let manager: StoragePressureManager
  let providerSet: IStorageEvictableProvider[]

  function put(id: string, mode: 'drain' | 'active'): void {
    service.upsertLocation({
      id,
      type: 'eventMedia',
      displayName: id,
      providerId: 'p',
      config: {},
      isSystem: false,
      mode,
    })
  }

  beforeEach(() => {
    vi.useFakeTimers()
    vi.setSystemTime(1_000_000)
    providerSet = []
    const noProviders: IStorageProviderImpl[] = []
    service = new StorageOrchestratorService(makeLogger(), () => noProviders)
    put(ID, 'drain')
    put('eventMedia:new', 'active')
    manager = new StoragePressureManager({
      logger: makeLogger(),
      getFreePercent: async () => 100,
      getVolumeTotalBytes: async () => 1000,
      getEvictableProviders: () => providerSet,
      getLocationThresholds: async () => new Map(),
      getDrainPlan: async () => [{ locationId: ID, activePeerLocationIds: [] }],
      drainState: new MemoryDrainStore(),
    })
    service.setOccupancyProbe(async () => OCCUPIED)
    service.setDrainCompletionProbe((id) => drainCompletionOf(manager, id, Date.now()))
  })
  afterEach(() => vi.useRealTimers())

  const zeroProvider = (): IStorageEvictableProvider => ({
    getEvictableUsage: async () => ({ bytes: 0 }),
    evict: async () => ({ reclaimedBytes: 0, exhausted: true }),
  })

  it('REFUSES when no provider answered: an empty sum is unknown, not empty', async () => {
    await manager.sweep()
    await manager.sweep()
    await expect(service.deleteLocation(ID)).rejects.toThrow(/no storage provider has reported yet/)
  })

  it('REFUSES after a single confirming sweep', async () => {
    providerSet = [zeroProvider()]
    await manager.sweep()
    await expect(service.deleteLocation(ID)).rejects.toThrow(/1 of 2 confirming sweeps/)
  })

  it('ALLOWS after two sweeps where a provider answered 0, in drain mode', async () => {
    providerSet = [zeroProvider()]
    await manager.sweep()
    await manager.sweep()
    await service.deleteLocation(ID)
    expect(service.listLocations().some((l) => l.id === ID)).toBe(false)
  })

  it('REFUSES when the mode is no longer drain', async () => {
    providerSet = [zeroProvider()]
    await manager.sweep()
    await manager.sweep()
    put(ID, 'active')
    await expect(service.deleteLocation(ID)).rejects.toThrow(/mode "active", not draining/)
  })

  it('REFUSES a stale snapshot and says when to retry', async () => {
    providerSet = [zeroProvider()]
    await manager.sweep()
    await manager.sweep()
    vi.setSystemTime(1_000_000 + 10 * 60_000)
    await expect(service.deleteLocation(ID)).rejects.toThrow(
      /drain status is stale.*retry in \d+ s/,
    )
  })

  it('REFUSES while a provider still reports bytes', async () => {
    providerSet = [{ ...zeroProvider(), getEvictableUsage: async () => ({ bytes: 4096 }) }]
    await manager.sweep()
    await manager.sweep()
    await expect(service.deleteLocation(ID)).rejects.toThrow(/4096 bytes remaining/)
  })
})
