/**
 * A lock linked to cameras none of which opted into tracked events, from its
 * state change to the notification that leaves (planning#1773): it arrives with
 * the linked cameras' pictures and their live view, never the lock's own.
 */
import { afterEach, describe, expect, it, vi } from 'vitest'
import { NcRuleInputSchema } from '@dominevo/types'
import { NcDeliveryIndex } from '../../notification-center/delivery-index.js'
import { makeFakeDeviceSettings } from '../../notification-center/__tests__/fake-device-settings.js'
import { makeNcRecords } from '../../notification-center/__tests__/support/nc-test-deps.js'
import type { NcSendInput } from '../../notification-center/dispatcher.js'
import { NotificationCenter } from '../../notification-center/index.js'
import { resolvePruneWindows } from '../../notification-center/prune-windows.js'
import {
  bootSensorWiring,
  flushSensorWiring,
  type SensorWiringBooted,
  SENSOR_WIRING_SENSOR_ID as LOCK,
} from './sensor-wiring-harness.js'
import { makeDeviceStateChangedEvent } from '../../__tests__/support/events.js'
import { makeSilentLogger } from './test-helpers.js'

const PICTURE =
  '/9j/4AAQSkZJRgABAQEAYABgAAD/2wBDAAgGBgcGBQgHBwcJCQgKDBQNDAsLDBkSEw8UHRofHh0aHBwgJC4nICIsIxwcKDcpLDAxNDQ0Hyc5PTgyPC4zNDL/wAARCAABAAEDASIAAhEBAxEB/8QAHwAAAQUBAQEBAQEAAAAAAAAAAAECAwQFBgcICQoL/8QAtRAAAgEDAwIEAwUFBAQAAAF9AQIDAAQRBRIhMUEGE1FhByJxFDKBkaEII0KxwRVS0fAkM2JyggkKFhcYGRolJicoKSo0NTY3ODk6Q0RFRkdISUpTVFVWV1hZWmNkZWZnaGlqc3R1dnd4eXqDhIWGh4iJipKTlJWWl5iZmqKjpKWmp6ipqrKztLW2t7i5usLDxMXGx8jJytLT1NXW19jZ2uHi4+Tl5ufo6erx8vP09fb3+Pn6/9oADAMBAAIRAxEAPwD3+iiigD//2Q=='

describe('a lock linked to cameras that did not opt in arrives with pictures and live view', () => {
  let booted: SensorWiringBooted | undefined
  let center: NotificationCenter | undefined

  afterEach(async () => {
    vi.restoreAllMocks()
    await center?.stop()
    await booted?.addon.shutdown()
    center = undefined
    booted = undefined
  })

  /** The centre the addon's hand-offs reach, with a real dispatcher behind it. */
  async function startCentre(sends: NcSendInput[], shot: number[]): Promise<NotificationCenter> {
    let artifacts = 0
    const target = {
      id: 'tgt-app',
      addonId: 'notifiers',
      name: 'phone',
      kind: 'dominevo-app',
      enabled: true,
      ownerUserId: 'u-one',
      liveGrant: true,
    }
    const nc = new NotificationCenter({
      deviceSettings: makeFakeDeviceSettings(),
      records: makeNcRecords().records,
      logger: makeSilentLogger(),
      pruneWindows: async () => resolvePruneWindows({}),
      listUsers: async () => [],
      usersWhoSeeDevice: async (_deviceId, userIds) => userIds,
      getSnapshot: async (deviceId) => {
        shot.push(deviceId)
        return { base64: PICTURE, contentType: 'image/jpeg' }
      },
      dispatcher: {
        listTargets: async () => [target],
        send: async (input) => {
          sends.push(input)
          return { success: true }
        },
        getMediaForOwner: async () => [],
        renderEventMedia: async () => ({ gif: null, mp4: null }),
        getDeviceName: async (deviceId) => `Camera ${String(deviceId)}`,
        deliveryIndex: new NcDeliveryIndex(() => Date.now()),
        indexArtifact: async () => {
          artifacts += 1
          return { url: null, artifactId: `art-${String(artifacts)}` }
        },
      },
      listObjectEventsSince: async () => [],
      listRecentTracks: async () => [],
      drainIntervalMs: 5,
      ruleReloadIntervalMs: 3_600_000,
    })
    await nc.start({ evaluation: true })
    await nc.buildProvider().createRule({
      caller: { userId: 'u-one', isAdmin: true },
      rule: NcRuleInputSchema.parse({
        name: 'Lock',
        delivery: 'device-event',
        targets: [{ targetId: target.id }],
        conditions: { devices: [LOCK] },
        media: { live: true },
        throttle: { cooldownSec: 0, scope: 'rule-device' },
      }),
    })
    return nc
  }

  it.each([[[101]], [[101, 102]]])('cameras %j', async (cameras) => {
    const sends: NcSendInput[] = []
    const shot: number[] = []
    const own = await startCentre(sends, shot)
    center = own
    const begin = NotificationCenter.prototype.beginLinkedStills
    const evaluate = NotificationCenter.prototype.onSensorEvent
    vi.spyOn(NotificationCenter.prototype, 'beginLinkedStills').mockImplementation((request) =>
      begin.call(own, request),
    )
    vi.spyOn(NotificationCenter.prototype, 'onSensorEvent').mockImplementation((input) =>
      evaluate.call(own, input),
    )
    booted = await bootSensorWiring({
      links: cameras.map((cameraId) => [
        cameraId,
        [{ deviceId: LOCK, name: 'Lock', producesTrackedEvents: false }],
      ]),
    })
    const emit = (state: 'locked' | 'unlocked', at: number): void =>
      booted?.bus.bus.emit(
        makeDeviceStateChangedEvent(LOCK, 'lock-control', { state, lastChangedAt: at }),
      )
    emit('locked', Date.now() - 60_000)
    await flushSensorWiring()
    await new Promise((r) => setTimeout(r, 100))
    sends.length = 0
    shot.length = 0
    emit('unlocked', Date.now())

    await vi.waitFor(() => expect(sends.length).toBeGreaterThan(0), { timeout: 5_000 })
    const attachments = sends.at(-1)?.notification.attachments ?? []
    expect([...new Set(shot)].toSorted((a, b) => a - b)).toEqual(cameras)
    expect(attachments.filter((a) => a.mediaType === 'image').length).toBeGreaterThan(0)
    const live = attachments.filter((a) => a.mediaType === 'live-grant')
    expect(live).toHaveLength(cameras.length)
    if (cameras.length > 1) expect(live.map((a) => a.name)).toEqual(['Camera 101', 'Camera 102'])
    // The notice is about the linked camera, never the lock.
    expect(sends.at(-1)?.notification.deviceId).toBe(101)
  })
})
