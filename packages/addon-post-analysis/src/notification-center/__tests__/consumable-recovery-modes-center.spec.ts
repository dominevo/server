/**
 * planning#1256 — a consumable rule that does NOT ask for "when it resolves"
 * (`onDeactivation: false`) never sends the recovery ("Consumabile sostituito"),
 * through the real centre; a rule that does ask hears the SAME recovery.
 */
import type { InMemoryRecords } from '@dominevo/types'
import { DeviceType, NcRuleInputSchema } from '@dominevo/types'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { makeSilentLogger } from '../../pipeline-analytics/__tests__/test-helpers.js'
import { NC_SUPPLY_HOLD_MS } from '../alerts/supply-band.js'
import type { NcTargetRef } from '../dispatcher.js'
import { NotificationCenter } from '../index.js'
import { makeFakeDeviceSettings } from './fake-device-settings.js'
import { makeNcRecords, ncTable } from './support/nc-test-deps.js'

const VACUUM = 4385

function outbox(world: InMemoryRecords) {
  return [...(ncTable(world, 'outbox')?.values() ?? [])].map((row) => ({
    ruleId: row['ruleId'],
    kind: (row['payload'] as { subject: { systemEvent: { kind: string } } }).subject.systemEvent
      .kind,
  }))
}

describe('a consumable recovery follows the rule’s "when it resolves" switch', () => {
  const centers: NotificationCenter[] = []
  afterEach(async () => {
    await Promise.all(centers.map((center) => center.stop()))
  })

  it('onDeactivation false: raise only; onDeactivation true: raise and recovery', async () => {
    const world = makeNcRecords()
    const targets: NcTargetRef[] = [
      {
        id: 'target-1',
        addonId: 'notifiers',
        name: 'phone',
        kind: 'ntfy',
        enabled: true,
      },
    ]
    let clock = Date.now()
    const center = new NotificationCenter({
      deviceSettings: makeFakeDeviceSettings(),
      now: () => clock,
      records: world.records,
      logger: makeSilentLogger(),
      pruneWindows: async () => ({
        outboxMs: null,
        timelapseExportMs: null,
        artifactShelfMs: null,
        summaryMosaicMs: null,
      }),
      dispatcher: {
        listTargets: async () => targets,
        send: async () => ({ success: true }),
        getMediaForOwner: async () => [],
        getDeviceName: async () => 'Robot piano terra',
      },
      listObjectEventsSince: async () => [],
      listRecentTracks: async () => [],
      listDeviceIdentities: async () => [
        {
          deviceId: VACUUM,
          type: DeviceType.Vacuum,
          name: 'Robot piano terra',
          isCamera: false,
        },
      ],
      drainIntervalMs: 3_600_000,
      ruleReloadIntervalMs: 40,
      readDeviceAlertSettings: () => ({
        batteryLowPercent: 20,
        renotifyMinutes: 720,
        notifyRecovery: true,
      }),
    })
    centers.push(center)
    await center.start({ evaluation: true })
    const provider = center.buildProvider()
    const caller = { userId: 'admin', isAdmin: true }
    const ruleOf = (name: string, onDeactivation: boolean) =>
      NcRuleInputSchema.parse({
        name,
        delivery: 'system-event',
        conditions: { systemEvent: { kinds: ['device-consumable-low'] } },
        systemEventDelivery: {
          mode: 'modes',
          onActivation: true,
          onDeactivation,
        },
        targets: [{ targetId: 'target-1' }],
        throttle: { cooldownSec: 0, scope: 'rule-device' },
      })
    const quiet = await provider.createRule({
      caller,
      rule: ruleOf('Senza recupero', false),
    })
    const chatty = await provider.createRule({
      caller,
      rule: ruleOf('Con recupero', true),
    })

    const slice = (status: 'ok' | 'low', stamp: number) => ({
      id: `slice-${String(stamp)}`,
      timestamp: new Date(),
      source: { type: 'device' as const, id: VACUUM },
      category: 'device.state-changed',
      data: {
        deviceId: VACUUM,
        capName: 'consumables',
        slice: {
          items: [
            {
              key: 'cleanWater',
              label: 'Clean water',
              level: null,
              status,
              kind: 'supply',
            },
          ],
          lastChangedAt: stamp,
          lastFetchedAt: stamp,
        },
      },
    })
    const settle = async (event: ReturnType<typeof slice>): Promise<void> => {
      center.onSystemEvent(event)
      await new Promise<void>((resolve) => setTimeout(resolve, 100))
      clock += NC_SUPPLY_HOLD_MS
      await new Promise<void>((resolve) => setTimeout(resolve, 150))
    }
    // The first observation seeds healthy, then the tank runs low and recovers.
    await settle(slice('ok', 1))
    await settle(slice('low', 2))
    await vi.waitFor(
      () =>
        expect(outbox(world).filter((row) => row.kind === 'device-consumable-low')).toHaveLength(2),
      { timeout: 2_000 },
    )
    await settle(slice('ok', 3))
    await vi.waitFor(
      () => expect(outbox(world).some((row) => row.kind === 'device-consumable-normal')).toBe(true),
      { timeout: 2_000 },
    )
    const recoveries = outbox(world).filter((row) => row.kind === 'device-consumable-normal')
    expect(recoveries.map((row) => row.ruleId)).toEqual([chatty.rule.id])
    expect(recoveries.some((row) => row.ruleId === quiet.rule.id)).toBe(false)
  })
})
