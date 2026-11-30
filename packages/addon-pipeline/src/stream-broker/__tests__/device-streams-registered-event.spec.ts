/**
 * The stream broker announces a device's streams with `device.streams-registered`.
 *
 * The category was declared and never emitted, so the admin UI could not follow
 * a device's streams by event. The broker owns the cam-stream set and the
 * profile slots: a change of either announces it.
 *
 * Harness: same manager construction and RTSP stubs as atomic-catalog-publish.spec.ts.
 */

import type {
  CamStreamDescriptor,
  EventFilter,
  IEventBus,
  IScopedLogger,
  SystemEvent,
} from '@dominevo/types'
import { EventCategory } from '@dominevo/types'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { StreamBrokerManager } from '../stream-broker/stream-broker-manager.js'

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

function stubRtsp(manager: StreamBrokerManager): void {
  Reflect.set(manager, 'rtspProvider', {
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
  })
  Reflect.set(manager, 'rtspServer', {
    registerRestreamer: vi.fn(),
    unregisterRestreamer: vi.fn(),
    start: vi.fn(async () => {}),
    stop: vi.fn(async () => {}),
    getPort: vi.fn(() => 8554),
    loadEnabled: vi.fn(),
  })
}

function makeManager(): StreamBrokerManager {
  const manager = new StreamBrokerManager(makeLogger())
  stubRtsp(manager)
  return manager
}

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
 * The two procedures the broker's catalog reconcile calls. The manager's `api`
 * field is the whole tRPC client; a stub of two procedures is put in the field
 * itself rather than typed as the client.
 */
function useApi(manager: StreamBrokerManager, descriptors: readonly CamStreamDescriptor[]): void {
  Reflect.set(manager, 'api', {
    deviceManager: {
      listAll: {
        query: vi.fn(async () => [{ id: 7, type: 'camera', isCamera: true, disabled: false }]),
      },
    },
    streamCatalog: {
      getCatalog: { query: vi.fn(async () => descriptors) },
    },
  })
}

const DEVICE_ID = 7

const MAIN: CamStreamDescriptor = {
  camStreamId: 'native:main',
  kind: 'pull-rtsp',
  url: 'rtsp://x/main',
  resolution: { width: 3840, height: 2160 },
}
const SUB: CamStreamDescriptor = {
  camStreamId: 'native:sub',
  kind: 'pull-rtsp',
  url: 'rtsp://x/sub',
  resolution: { width: 640, height: 360 },
}

function streamsRegisteredFor(emitted: readonly SystemEvent[], deviceId: number): SystemEvent[] {
  return emitted.filter(
    (e) => e.category === EventCategory.DeviceStreamsRegistered && e.source.deviceId === deviceId,
  )
}

describe('device.streams-registered', () => {
  let manager: StreamBrokerManager

  beforeEach(() => {
    manager = makeManager()
  })

  afterEach(async () => {
    await manager.destroyAll()
  })

  it('is emitted for the device when its catalog is published', async () => {
    const { bus, emitted } = makeRecordingEventBus()
    manager.setEventBus(bus)
    useApi(manager, [MAIN, SUB])

    await manager.reconcileDeviceCatalog(DEVICE_ID)

    const events = streamsRegisteredFor(emitted, DEVICE_ID)
    expect(events.length).toBeGreaterThan(0)
    expect(events[0]?.data).toMatchObject({ deviceId: DEVICE_ID })
  })

  it('is emitted again when a stream is retracted', async () => {
    const { bus, emitted } = makeRecordingEventBus()
    manager.setEventBus(bus)
    useApi(manager, [MAIN, SUB])
    await manager.reconcileDeviceCatalog(DEVICE_ID)
    const before = streamsRegisteredFor(emitted, DEVICE_ID).length

    await manager.retractCameraStream({ deviceId: DEVICE_ID, camStreamId: 'native:sub' })

    expect(streamsRegisteredFor(emitted, DEVICE_ID).length).toBeGreaterThan(before)
  })

  it('is not emitted for another device', async () => {
    const { bus, emitted } = makeRecordingEventBus()
    manager.setEventBus(bus)
    useApi(manager, [MAIN])

    await manager.reconcileDeviceCatalog(DEVICE_ID)

    expect(streamsRegisteredFor(emitted, DEVICE_ID + 1)).toHaveLength(0)
  })
})
