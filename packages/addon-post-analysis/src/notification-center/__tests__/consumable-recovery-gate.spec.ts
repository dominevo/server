/**
 * planning#1256 side bug — a consumable rule that does not hear the recovery
 * edge (onDeactivation: false) never sends "Consumabile sostituito".
 */
import type { InMemoryRecords, IScopedLogger, NcSystemEventDelivery } from '@dominevo/types'
import { NcRuleInputSchema } from '@dominevo/types'
import { afterEach, describe, expect, it } from 'vitest'
import { incomingFromProviderConsumableBand } from '../event-intake.js'
import { NotificationCenter } from '../index.js'
import { resolvePruneWindows } from '../prune-windows.js'
import { makeFakeDeviceSettings } from './fake-device-settings.js'
import { makeNcRecords, ncTable } from './support/nc-test-deps.js'

const TARGETS = [
  {
    id: 'target-1',
    addonId: 'notifiers',
    name: 'phone',
    kind: 'ntfy',
    enabled: true,
  },
] as const
const SCHEDULE = {
  windows: [{ days: [0, 1, 2, 3, 4, 5, 6], startMinute: 600, endMinute: 601 }],
}
const centers: NotificationCenter[] = []

afterEach(async () => {
  await Promise.all(centers.map((center) => center.stop()))
  centers.length = 0
})

const noop = (): void => {}
const logger: IScopedLogger = {
  debug: noop,
  info: noop,
  warn: noop,
  error: noop,
  child: () => logger,
  withTags: () => logger,
}

async function start(
  world: InMemoryRecords,
  kinds: readonly ('device-consumable-low' | 'device-consumable-normal')[],
  delivery: NcSystemEventDelivery,
): Promise<NotificationCenter> {
  const center = new NotificationCenter({
    deviceSettings: makeFakeDeviceSettings(),
    records: world.records,
    logger,
    dispatcher: {
      listTargets: async () => [...TARGETS],
      send: async () => ({ success: true }),
      getMediaForOwner: async () => [],
      getDeviceName: async () => 'Robot',
    },
    listObjectEventsSince: async () => [],
    listRecentTracks: async () => [],
    listDeviceIdentities: async () => [],
    pruneWindows: async () => resolvePruneWindows({}),
    drainIntervalMs: 3_600_000,
    ruleReloadIntervalMs: 3_600_000,
  })
  centers.push(center)
  await center.start({ evaluation: true })
  await center.buildProvider().createRule({
    caller: { userId: 'admin', isAdmin: true },
    rule: NcRuleInputSchema.parse({
      name: 'Sostituire {{item}}',
      delivery: 'system-event',
      conditions: { systemEvent: { kinds: [...kinds] } },
      systemEventDelivery: delivery,
      targets: [{ targetId: 'target-1' }],
      media: { attach: 'none' },
      throttle: { cooldownSec: 0, scope: 'rule-device' },
    }),
  })
  return center
}

function band(band: 'low' | 'normal', eventId: string) {
  return incomingFromProviderConsumableBand({
    facts: {
      eventId,
      timestamp: Date.UTC(2026, 11, 14, 2, 50),
      category: 'test',
      data: {},
    },
    deviceId: 4385,
    band,
    item: { key: 'cleanWater', label: 'Clean water tank', form: 'tank' },
    attention: 'low',
    identity: undefined,
  })
}

function sent(world: InMemoryRecords): readonly string[] {
  return [...(ncTable(world, 'outbox')?.values() ?? [])].map((row) => {
    const payload = (row as { payload: { subject: { systemEvent: { kind: string } } } }).payload
    return payload.subject.systemEvent.kind
  })
}

describe('a consumable rule that does not hear the recovery edge', () => {
  for (const kinds of [
    ['device-consumable-low'],
    ['device-consumable-low', 'device-consumable-normal'],
  ] as const) {
    it(`sends the low and never the replaced (kinds: ${kinds.join(' + ')})`, async () => {
      const world = makeNcRecords()
      const center = await start(world, kinds, {
        mode: 'modes',
        onActivation: true,
        onDeactivation: false,
        onSchedule: { schedule: SCHEDULE, grouping: 'rule' },
      })
      await center.consumeEventAndReport(band('low', 'e1'))
      await center.consumeEventAndReport(band('normal', 'e2'))
      expect(sent(world)).toEqual(['device-consumable-low'])
    })
  }
})
