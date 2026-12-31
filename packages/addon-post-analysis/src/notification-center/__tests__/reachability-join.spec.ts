/**
 * One unreachable device, one notice per recipient (planning#1773): the fault is
 * never lost, the SECOND telling is left out — only for a recipient the first
 * one reached. Driven through the centre: bus events in, sends out.
 */
import {
  alertEpisodePayload,
  DeviceType,
  EventCategory,
  keyedLabel,
  NcRuleInputSchema,
  PROVIDER_LABELS,
  type Alert,
  type DeviceFault,
  type InMemoryRecords,
  type NcSystemEventKind,
  type SystemEvent,
} from '@dominevo/types'
import { afterEach, describe, expect, it } from 'vitest'
import { makeSilentLogger } from '../../pipeline-analytics/__tests__/test-helpers.js'
import type { NcTargetRef } from '../dispatcher.js'
import { NotificationCenter } from '../index.js'
import { makeFakeDeviceSettings } from './fake-device-settings.js'
import { makeNcRecords, ncTable } from './support/nc-test-deps.js'

const DEVICE = 41
const LONG_AFTER = 60 * 60_000
const START = Date.UTC(2026, 9, 21, 6, 0)

const target = (id: string): NcTargetRef => ({
  id,
  addonId: 'notifiers',
  name: id,
  kind: 'ntfy',
  enabled: true,
})

const fault = (code: string, stated: boolean): DeviceFault => ({
  code,
  ...keyedLabel(PROVIDER_LABELS.hmUnreach),
  severity: 'error',
  ...(stated ? { statesReachability: true } : {}),
})
const UNREACH = fault('UNREACH', true)
const OTHER = fault('ERROR_JAMMED', false)

const ATTENTION: readonly NcSystemEventKind[] = [
  'device-attention-required',
  'device-attention-resolved',
]
const LIVENESS: readonly NcSystemEventKind[] = ['device-offline', 'device-online']

describe('one unreachable device, one notice per recipient (planning#1773)', () => {
  const centers: NotificationCenter[] = []
  afterEach(async () => {
    await Promise.all(centers.map((c) => c.stop()))
    centers.length = 0
  })

  async function boot(rules: readonly { kinds: readonly NcSystemEventKind[]; target: string }[]) {
    const world: InMemoryRecords = makeNcRecords()
    const clock = { now: START }
    const sent: string[] = []
    /** Kinds the notifier takes and sends nothing for: what a mute or a limit answers. */
    const skipped = new Set<string>()
    const targets = [target('phone'), target('tablet')]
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
      now: () => clock.now,
      dispatcher: {
        listTargets: async () => targets,
        send: async (input) => {
          const kind = input.notification.metadata?.['systemEventKind']
          if (skipped.has(String(kind))) return { success: true, skipped: 'throttled' }
          sent.push(`${input.targetId}:${String(kind)}`)
          return { success: true }
        },
        getMediaForOwner: async () => [],
        getDeviceName: async () => 'x',
      },
      listObjectEventsSince: async () => [],
      listRecentTracks: async () => [],
      listDeviceIdentities: async () => [
        {
          deviceId: DEVICE,
          type: DeviceType.Lock,
          name: 'x',
          isCamera: false,
          parentDeviceId: null,
          online: true,
        },
      ],
      readNodeDirectory: async () => ({
        nodes: [{ id: 'hub', name: 'hub', isHub: true, isOnline: true }],
        complete: true,
      }),
      readRunnerStates: { coreBlocks: async () => [], nodeAddons: async () => [] },
      livenessHoldoffMs: 0,
      drainIntervalMs: 10,
      ruleReloadIntervalMs: 3_600_000,
      alertReconcileIntervalMs: 3_600_000,
    })
    centers.push(center)
    await center.start({ evaluation: true })
    await center.whenHydrated()
    for (const [index, rule] of rules.entries()) {
      await center.buildProvider().createRule({
        caller: { userId: 'admin', isAdmin: true },
        rule: NcRuleInputSchema.parse({
          name: `rule-${index}`,
          delivery: 'system-event',
          conditions: { systemEvent: { kinds: [...rule.kinds] } },
          systemEventDelivery: { mode: 'instant' },
          targets: [{ targetId: rule.target }],
          groupWithinSec: 0,
          throttle: { cooldownSec: 0, scope: 'rule-device' },
        }),
      })
    }
    const settle = async (): Promise<void> => {
      clock.now += 1_000
      await new Promise((r) => setTimeout(r, 120))
    }
    const liveness = async (online: boolean): Promise<void> => {
      const event: SystemEvent = {
        id: `lv-${clock.now}-${String(online)}`,
        timestamp: new Date(clock.now),
        source: { type: 'device', id: DEVICE },
        category: online ? EventCategory.DeviceOnline : EventCategory.DeviceOffline,
        data: { deviceId: DEVICE },
      }
      center.onSystemEvent(event)
      await settle()
    }
    const faults = async (
      episode: number,
      list: readonly DeviceFault[],
      phase: 'raised' | 'resolved' = 'raised',
    ): Promise<void> => {
      const alert: Alert = {
        id: `device:${DEVICE}`,
        category: 'device.error',
        severity: 'critical',
        title: 'Fault',
        message: 'Fault',
        status: phase === 'raised' ? 'active' : 'dismissed',
        read: false,
        createdAt: clock.now,
        updatedAt: clock.now,
        source: { type: 'device', id: String(DEVICE) },
        metadata: { episodeId: `device:${DEVICE}@${episode}`, faults: [...list] },
      }
      center.onSystemEvent({
        id: `ep-${episode}-${phase}`,
        timestamp: new Date(clock.now),
        source: { type: 'addon', id: 'alert-center', nodeId: 'hub' },
        category: EventCategory.AlertEpisode,
        data: { ...alertEpisodePayload(alert, phase, clock.now) },
      })
      await settle()
    }
    const leftOut = (): string[] =>
      [...(ncTable(world, 'outbox')?.values() ?? [])]
        .map((row) => JSON.stringify(row))
        .filter((row) => row.includes('"replacedBy"'))
    return { world, clock, skipped, sent, leftOut, liveness, faults }
  }

  const both = [{ kinds: [...ATTENTION, ...LIVENESS], target: 'phone' }]

  it('fault then offline: the fault is told, the offline is left out and says so in history', async () => {
    const h = await boot(both)
    await h.faults(1, [UNREACH])
    await h.liveness(false)
    expect(h.sent).toEqual(['phone:device-attention-required'])
    expect(h.leftOut()).toHaveLength(1)
  })

  it('offline then fault: the offline was told, the reachability-only fault is left out', async () => {
    const h = await boot(both)
    await h.liveness(false)
    await h.faults(1, [UNREACH])
    expect(h.sent).toEqual(['phone:device-offline'])
  })

  it('offline then a mixed fault: the fault is told, it carries something else', async () => {
    const h = await boot(both)
    await h.liveness(false)
    await h.faults(1, [UNREACH, OTHER])
    expect(h.sent).toEqual(['phone:device-offline', 'phone:device-attention-required'])
  })

  it('a mixed fault then offline: one notice', async () => {
    const h = await boot(both)
    await h.faults(1, [OTHER, UNREACH])
    await h.liveness(false)
    expect(h.sent).toEqual(['phone:device-attention-required'])
  })

  it('a fault that says nothing about reachability leaves the offline alone', async () => {
    const h = await boot(both)
    await h.faults(1, [OTHER])
    await h.liveness(false)
    expect(h.sent).toEqual(['phone:device-attention-required', 'phone:device-offline'])
  })

  it('two rules with different recipients: each is told once, by its own door', async () => {
    const h = await boot([
      { kinds: ATTENTION, target: 'phone' },
      { kinds: LIVENESS, target: 'tablet' },
    ])
    await h.faults(1, [UNREACH])
    await h.liveness(false)
    expect(h.sent).toEqual(['phone:device-attention-required', 'tablet:device-offline'])
  })

  it('only an offline rule: the offline is told', async () => {
    const h = await boot([{ kinds: LIVENESS, target: 'phone' }])
    await h.faults(1, [UNREACH])
    await h.liveness(false)
    expect(h.sent).toEqual(['phone:device-offline'])
  })

  it('only a fault rule: the fault is told', async () => {
    const h = await boot([{ kinds: ATTENTION, target: 'phone' }])
    await h.faults(1, [UNREACH])
    await h.liveness(false)
    expect(h.sent).toEqual(['phone:device-attention-required'])
  })

  it('back online and the fault resolved are told as before', async () => {
    const h = await boot(both)
    await h.faults(1, [UNREACH])
    await h.liveness(false)
    await h.faults(1, [UNREACH], 'resolved')
    await h.liveness(true)
    expect(h.sent).toEqual([
      'phone:device-attention-required',
      'phone:device-attention-resolved',
      'phone:device-online',
    ])
  })

  it('a second outage after recovery is judged on its own', async () => {
    const h = await boot(both)
    await h.faults(1, [UNREACH])
    await h.liveness(false)
    await h.faults(1, [UNREACH], 'resolved')
    await h.liveness(true)
    h.sent.length = 0
    await h.liveness(false)
    expect(h.sent).toEqual(['phone:device-offline'])
  })

  it('an episode another fault keeps open does not silence the next outage', async () => {
    const h = await boot(both)
    await h.faults(1, [UNREACH, OTHER])
    await h.liveness(false)
    await h.liveness(true)
    h.sent.length = 0
    await h.liveness(false)
    expect(h.sent).toEqual(['phone:device-offline'])
  })

  it('an old offline whose recovery was never seen does not silence a new fault', async () => {
    const h = await boot(both)
    await h.liveness(false)
    h.sent.length = 0
    h.clock.now += LONG_AFTER
    await h.faults(1, [UNREACH])
    expect(h.sent).toEqual(['phone:device-attention-required'])
  })

  it('an old fault whose episode is still open does not silence a new offline', async () => {
    const h = await boot(both)
    await h.faults(1, [UNREACH, OTHER])
    h.sent.length = 0
    h.clock.now += LONG_AFTER
    await h.liveness(false)
    expect(h.sent).toEqual(['phone:device-offline'])
  })

  it('a fault notice that did not reach the recipient leaves the offline alone', async () => {
    const h = await boot(both)
    h.skipped.add('device-attention-required')
    await h.faults(1, [UNREACH])
    await h.liveness(false)
    expect(h.sent).toEqual(['phone:device-offline'])
  })

  it('an unreadable history sends both: two notices are better than none', async () => {
    const h = await boot(both)
    await h.faults(1, [UNREACH])
    h.world.failReads(true)
    await h.liveness(false)
    expect(h.sent).toEqual(['phone:device-attention-required', 'phone:device-offline'])
  })
})
