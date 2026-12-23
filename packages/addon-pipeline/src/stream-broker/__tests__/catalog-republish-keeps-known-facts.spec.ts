/**
 * A re-publish that OMITS what the broker already knows about a stream does not
 * re-rank it (D49, D393: an unmeasured fact is unknown, not zero).
 *
 * A provider whose enrichment read failed hands the broker the same streams
 * without codec / resolution / fps. The broker used to overwrite the stored
 * facts with nothing; `rankInitialAssignment` orders by pixels, so the stream
 * that lost its resolution fell behind a stream that kept it, the profile slots
 * swapped, `onProfileSlotsChanged` fired and detection restarted - and the next
 * good pull swapped them back (1 947 restarts in a day on one site).
 *
 * Harness: the same manager / RTSP stubs / recording bus as
 * atomic-catalog-publish.spec.ts.
 */

import type {
  CamStreamDescriptor,
  EventFilter,
  IEventBus,
  IScopedLogger,
  ProfileSlot,
  SystemEvent,
} from '@dominevo/types'
import { ProfileSlotSchema } from '@dominevo/types'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { z } from 'zod'
import { StreamBrokerManager } from '../stream-broker/stream-broker-manager.js'

// ── Fakes ────────────────────────────────────────────────────────────

function makeLogger(): IScopedLogger {
  const l: IScopedLogger = {
    info: vi.fn(),
    warn: vi.fn(),
    error: vi.fn(),
    debug: vi.fn(),
    child: vi.fn(() => l),
    withTags: vi.fn(() => l),
  }
  return l
}

/**
 * Stub out the RTSP layer so publish paths don't try to bind a real port.
 * Mirrors startup-catalog-reconcile.spec.ts.
 */
function stubRtsp(manager: StreamBrokerManager): void {
  // `Object.assign` writes the private fields without a cast.
  Object.assign(manager, {
    rtspProvider: {
      getEntry: vi.fn((brokerId: string) => ({
        brokerId,
        url: `rtsp://host/${brokerId}`,
        mutedUrl: '',
        enabled: true,
      })),
      getInternalEntry: vi.fn((brokerId: string) => ({
        brokerId,
        url: `rtsp://host/${brokerId}`,
        mutedUrl: '',
        enabled: true,
      })),
      setEnabled: vi.fn(),
      isEnabled: vi.fn(() => true),
      setTokenPersister: vi.fn(),
      setEnabledPersister: vi.fn(),
      getAllEntries: vi.fn(() => []),
      regenerateToken: vi.fn(),
      getRtspPort: vi.fn(() => 8554),
      persistTokens: vi.fn(),
    },
    rtspServer: {
      registerRestreamer: vi.fn(),
      unregisterRestreamer: vi.fn(),
      start: vi.fn(async () => {}),
      stop: vi.fn(async () => {}),
      getPort: vi.fn(() => 8554),
      loadEnabled: vi.fn(),
    },
  })
}

function makeManager(): StreamBrokerManager {
  const manager = new StreamBrokerManager(makeLogger())
  stubRtsp(manager)
  return manager
}

/**
 * A recording event bus. Captures every emitted `SystemEvent` in order so the
 * test can replay the exact sequence subscribers observed. `subscribe`/
 * `getRecent` are provided for the listeners `setEventBus` wires up internally
 * (placeholder state sources) — they record nothing relevant here.
 */
function makeRecordingEventBus(): { bus: IEventBus; emitted: SystemEvent[] } {
  const emitted: SystemEvent[] = []
  const bus: IEventBus = {
    emit: (event: SystemEvent) => {
      emitted.push(event)
    },
    subscribe: (_filter: EventFilter, _handler: (event: SystemEvent) => void) => () => {},
    getRecent: (_filter?: EventFilter, _limit?: number): readonly SystemEvent[] => [],
  }
  return { bus, emitted }
}

/**
 * Wire a fake API whose `streamCatalog.getCatalog` returns the supplied
 * descriptors for the device. Only the two calls the catalog reconcile makes
 * exist, so the private `api` field is written directly instead of casting the
 * partial fake to the full `AddonApi`.
 */
function useCatalog(
  manager: StreamBrokerManager,
  descriptors: readonly CamStreamDescriptor[],
): void {
  Object.assign(manager, {
    api: {
      deviceManager: {
        listAll: {
          query: vi.fn(async () => [{ id: 7, type: 'camera', isCamera: true, disabled: false }]),
        },
      },
      streamCatalog: {
        getCatalog: { query: vi.fn(async () => descriptors) },
      },
    },
  })
}

// ── Catalog fixtures ─────────────────────────────────────────────────

const DEVICE_ID = 7

const MAIN: CamStreamDescriptor = {
  camStreamId: 'native:main',
  kind: 'pull-rtsp',
  url: 'rtsp://x/main',
  codec: 'h265',
  resolution: { width: 2560, height: 1440 },
  fps: 25,
}
const SUB: CamStreamDescriptor = {
  camStreamId: 'native:sub',
  kind: 'pull-rtsp',
  url: 'rtsp://x/sub',
  codec: 'h264',
  resolution: { width: 640, height: 360 },
  fps: 15,
}
const THIRD: CamStreamDescriptor = {
  camStreamId: 'native:slot-3',
  kind: 'pull-rtsp',
  url: 'rtsp://x/third',
  codec: 'h265',
  resolution: { width: 1920, height: 1080 },
  fps: 25,
}

/** Main and sub as a provider reports them when it could not read their facts. */
const MAIN_UNMEASURED: CamStreamDescriptor = {
  camStreamId: MAIN.camStreamId,
  kind: 'pull-rtsp',
  url: MAIN.url,
}
const SUB_UNMEASURED: CamStreamDescriptor = {
  camStreamId: SUB.camStreamId,
  kind: 'pull-rtsp',
  url: SUB.url,
}

const ProfileSlotsPayloadSchema = z.object({
  deviceId: z.number(),
  profileSlots: z.array(ProfileSlotSchema),
})

function slotEmits(emitted: readonly SystemEvent[]): readonly (readonly ProfileSlot[])[] {
  const out: (readonly ProfileSlot[])[] = []
  for (const event of emitted) {
    if (event.category !== 'camera-streams.onProfileSlotsChanged') continue
    const parsed = ProfileSlotsPayloadSchema.safeParse(event.data)
    if (parsed.success) out.push(parsed.data.profileSlots)
  }
  return out
}

function highSource(manager: StreamBrokerManager): string | null | undefined {
  return manager.getProfileSlotsForDevice(DEVICE_ID).find((s) => s.profile === 'high')
    ?.sourceCamStreamId
}

describe('catalog re-publish that omits known stream facts', () => {
  let manager: StreamBrokerManager

  beforeEach(() => {
    manager = makeManager()
  })

  afterEach(async () => {
    await manager.destroyAll()
  })

  it('keeps main on high and emits nothing when main and sub come back without resolution', async () => {
    const { bus, emitted } = makeRecordingEventBus()
    manager.setEventBus(bus)
    useCatalog(manager, [MAIN, SUB, THIRD])
    await manager.reconcileDeviceCatalog(DEVICE_ID)
    expect(highSource(manager)).toBe('native:main')
    const emitsAfterColdPublish = slotEmits(emitted).length

    useCatalog(manager, [MAIN_UNMEASURED, SUB_UNMEASURED, THIRD])
    await manager.reconcileDeviceCatalog(DEVICE_ID)

    expect(highSource(manager)).toBe('native:main')
    expect(slotEmits(emitted)).toHaveLength(emitsAfterColdPublish)
  })

  it('still re-ranks when a stream REALLY changes: main reconfigured below the third stream', async () => {
    const { bus, emitted } = makeRecordingEventBus()
    manager.setEventBus(bus)
    useCatalog(manager, [MAIN, SUB, THIRD])
    await manager.reconcileDeviceCatalog(DEVICE_ID)
    const emitsAfterColdPublish = slotEmits(emitted).length

    const mainReconfigured: CamStreamDescriptor = {
      ...MAIN,
      resolution: { width: 1280, height: 720 },
    }
    useCatalog(manager, [mainReconfigured, SUB, THIRD])
    await manager.reconcileDeviceCatalog(DEVICE_ID)

    expect(highSource(manager)).toBe('native:slot-3')
    expect(slotEmits(emitted)).toHaveLength(emitsAfterColdPublish + 1)
  })

  it('takes a new codec when the provider states one', async () => {
    useCatalog(manager, [MAIN, SUB])
    await manager.reconcileDeviceCatalog(DEVICE_ID)
    useCatalog(manager, [{ ...MAIN, codec: 'h264' }, SUB])
    await manager.reconcileDeviceCatalog(DEVICE_ID)

    const published = manager
      .getCameraStreamsForDevice(DEVICE_ID)
      .find((s) => s.camStreamId === 'native:main')
    expect(published?.codec).toBe('h264')
  })

  it('a new codec stated WITHOUT a resolution does not keep the old resolution', async () => {
    useCatalog(manager, [MAIN, SUB])
    await manager.reconcileDeviceCatalog(DEVICE_ID)
    useCatalog(manager, [{ ...MAIN_UNMEASURED, codec: 'h264' }, SUB])
    await manager.reconcileDeviceCatalog(DEVICE_ID)

    const published = manager
      .getCameraStreamsForDevice(DEVICE_ID)
      .find((s) => s.camStreamId === 'native:main')
    expect(published?.codec).toBe('h264')
    expect(published?.resolution).toBeUndefined()
    expect(published?.fps).toBeUndefined()
  })

  it('a changed url keeps nothing of the old source', async () => {
    useCatalog(manager, [MAIN, SUB])
    await manager.reconcileDeviceCatalog(DEVICE_ID)
    useCatalog(manager, [{ ...MAIN_UNMEASURED, url: 'rtsp://other/main' }, SUB])
    await manager.reconcileDeviceCatalog(DEVICE_ID)

    const published = manager
      .getCameraStreamsForDevice(DEVICE_ID)
      .find((s) => s.camStreamId === 'native:main')
    expect(published?.codec).toBeUndefined()
    expect(published?.resolution).toBeUndefined()
    expect(published?.fps).toBeUndefined()
  })
})
