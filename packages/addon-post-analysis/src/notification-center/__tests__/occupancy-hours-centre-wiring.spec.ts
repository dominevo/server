/**
 * The hours an occupancy notification draws are those of the site (planning#1627).
 *
 * Disarm: drop `getTimeZone` from the dispatcher the centre builds.
 */
import { NcRuleInputSchema } from '@dominevo/types'
import { afterEach, expect, it, vi } from 'vitest'
import { makeSilentLogger } from '../../pipeline-analytics/__tests__/test-helpers.js'
import { NcDeliveryIndex } from '../delivery-index.js'
import { NotificationCenter } from '../index.js'
import { makeFakeDeviceSettings } from './fake-device-settings.js'
import { makeNcRecords, ncPruneWindowsPort } from './support/nc-test-deps.js'

const AT = Date.UTC(2026, 0, 10, 18, 42)
let center: NotificationCenter | undefined

afterEach(async () => {
  await center?.stop()
})

it('the centre hands the dispatcher the zone of the site it read', async () => {
  const written: string[] = []
  center = new NotificationCenter({
    deviceSettings: makeFakeDeviceSettings(),
    records: makeNcRecords().records,
    logger: makeSilentLogger(),
    now: () => AT,
    pruneWindows: ncPruneWindowsPort(),
    reviewBlobs: {
      write: async () => undefined,
      read: async () => Buffer.alloc(0),
      delete: async () => undefined,
    },
    contentBlobs: {
      write: async (_id, bytes) => void written.push(bytes.toString('utf8')),
      read: async () => Buffer.alloc(0),
      delete: async () => undefined,
    },
    dispatcher: {
      listTargets: async () => [
        {
          id: 'phone',
          addonId: 'notifier',
          name: 'Phone',
          kind: 'dominevo-app',
          enabled: true,
          liveGrant: true,
          ownerUserId: 'u-ann',
        },
      ],
      send: async () => ({ success: true }),
      getMediaForOwner: async () => [],
      getDeviceName: async () => 'Garden',
      deliveryIndex: new NcDeliveryIndex(() => AT),
    },
    listObjectEventsSince: async () => [],
    listRecentTracks: async () => [],
    listDeviceIdentities: async () => [],
    readSiteReading: async () => ({ location: null, timeZone: 'Asia/Tokyo' }),
    drainIntervalMs: 10,
    ruleReloadIntervalMs: 3_600_000,
  })
  await center.start({ evaluation: true })
  await center.buildProvider().createRule({
    rule: NcRuleInputSchema.parse({
      name: 'Cars',
      delivery: 'device-event',
      targets: [{ targetId: 'phone' }],
      media: { attach: 'none' },
      conditions: { occupancy: { op: 'became-occupied', count: 1 } },
    }),
    caller: { userId: 'admin-user', isAdmin: true },
  })
  center.onOccupancyEdge({
    deviceId: 7,
    count: 1,
    occupied: true,
    threshold: 1,
    timestamp: AT,
    observedAt: AT,
  })
  await vi.waitFor(() => expect(written).toHaveLength(1), { timeout: 5_000 })
  expect(written[0]).toContain('03:42')
})
