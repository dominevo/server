/**
 * planning#1481, the intake half: the winners and the hold are FROZEN on the covered row at
 * enqueue (a later edit of the winner cannot move a row already waiting), a rule nobody replaces
 * is not held, and "critical" is the RULE's own priority: a fault tier that lowers a priority-5
 * rule's delivery to 4 does not make its rows holdable.
 *
 * Disarm: judge `own.priority` instead of the rule's -> the critical case fails; drop `holdMs`
 * from the enqueue input -> the hold case fails; drop `replacers` -> the frozen case fails.
 */
import {
  alertEpisodePayload,
  DeviceType,
  EventCategory,
  NcRuleInputSchema,
  type Alert,
  type NcRule,
  type SystemEvent,
} from '@dominevo/types'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { makeSilentLogger } from '../../pipeline-analytics/__tests__/test-helpers.js'
import type { NcTargetRef } from '../dispatcher.js'
import { NotificationCenter } from '../index.js'
import { makeFakeDeviceSettings } from './fake-device-settings.js'
import { makeNcRecords, ncTable } from './support/nc-test-deps.js'

const NOW = Date.UTC(2026, 10, 22, 12, 0)
const TARGETS: NcTargetRef[] = [
  { id: 'target-1', addonId: 'notifiers', name: 'phone', kind: 'ntfy', enabled: true },
]

function warningFault(): Alert {
  return {
    id: 'device-error:9',
    category: 'device.error',
    severity: 'warning',
    title: 'Window sensor: Battery low',
    message: 'Battery low.',
    status: 'active',
    read: false,
    createdAt: NOW,
    updatedAt: NOW,
    source: { type: 'device', id: '9' },
    metadata: {
      episodeId: 'device-error:9@1',
      faults: [{ code: 'LOW_BAT', label: 'Battery low', severity: 'warning' }],
    },
  }
}

function episode(alert: Alert): SystemEvent {
  return {
    id: 'ev-1',
    timestamp: new Date(NOW),
    source: { type: 'addon', id: 'alert-center', nodeId: 'hub' },
    category: EventCategory.AlertEpisode,
    data: { ...alertEpisodePayload(alert, 'raised', NOW) },
  }
}

describe('the covered row freezes its winners and its hold', () => {
  const centers: NotificationCenter[] = []
  afterEach(async () => {
    await Promise.all(centers.map((c) => c.stop()))
    centers.length = 0
  })

  async function run(coveredPriority: number, winnerWaitSec: number | null) {
    const world = makeNcRecords()
    const center = new NotificationCenter({
      deviceSettings: makeFakeDeviceSettings(),
      records: world.records,
      logger: makeSilentLogger(),
      pruneWindows: async () => ({
        outboxMs: null,
        timelapseExportMs: null,
        artifactShelfMs: null,
        summaryMosaicMs: null,
      }),
      now: () => NOW,
      dispatcher: {
        listTargets: async () => TARGETS,
        send: async () => ({ success: true }),
        getMediaForOwner: async () => [],
        getDeviceName: async () => 'x',
      },
      listObjectEventsSince: async () => [],
      listRecentTracks: async () => [],
      listDeviceIdentities: async () => [
        { deviceId: 9, type: DeviceType.Sensor, name: 'Window sensor', isCamera: false },
      ],
      drainIntervalMs: 3_600_000,
      ruleReloadIntervalMs: 3_600_000,
    })
    centers.push(center)
    await center.start({ evaluation: true })
    await center.whenHydrated()
    const provider = center.buildProvider()
    const ruleInput = (name: string, priority: number, replaces?: NcRule['replaces']) =>
      NcRuleInputSchema.parse({
        name,
        delivery: 'system-event',
        conditions: { systemEvent: { kinds: ['device-attention-required'] } },
        systemEventDelivery: { mode: 'instant' },
        groupWithinSec: 0,
        targets: [{ targetId: 'target-1' }],
        priority,
        throttle: { cooldownSec: 0, scope: 'rule-device' },
        ...(replaces !== undefined ? { replaces } : {}),
      })
    const caller = { userId: 'admin', isAdmin: true }
    const covered = (
      await provider.createRule({ caller, rule: ruleInput('Covered', coveredPriority) })
    ).rule
    if (winnerWaitSec !== null) {
      await provider.createRule({
        caller,
        rule: ruleInput('Winner', 3, { ruleIds: [covered.id], waitSec: winnerWaitSec }),
      })
    }
    center.onSystemEvent(episode(warningFault()))
    await vi.waitFor(() => {
      expect(ncTable(world, 'outbox')?.size).toBeGreaterThan(0)
    })
    const rows = [...(ncTable(world, 'outbox')?.values() ?? [])]
    return rows.find((r) => r['ruleId'] === covered.id)
  }

  it('freezes the winners and holds the row for the winner wait', async () => {
    const row = await run(3, 20)
    expect(row?.['payload']).toMatchObject({
      replacers: [{ ruleName: 'Winner', waitMs: 20_000 }],
    })
    const at = row?.['nextAttemptAt']
    const created = row?.['createdAt']
    expect(typeof at === 'number' && typeof created === 'number' ? at - created : -1).toBe(20_000)
  })

  it('holds nothing when no rule replaces it', async () => {
    const row = await run(3, null)
    expect(row).toBeDefined()
    expect(row?.['payload']).not.toHaveProperty('replacers')
    expect(row?.['nextAttemptAt']).toBe(row?.['createdAt'])
  })

  it('never holds a priority-5 rule even when the fault tier lowers its delivery to 4', async () => {
    const row = await run(5, 20)
    expect(row?.['payload']).toMatchObject({ priority: 4 })
    expect(row?.['payload']).not.toHaveProperty('replacers')
    expect(row?.['nextAttemptAt']).toBe(row?.['createdAt'])
  })
})
