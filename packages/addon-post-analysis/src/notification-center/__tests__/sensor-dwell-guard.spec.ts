/**
 * planning#1145, the hub's half: a `sensorDwell` rule is refused on a save that
 * could never fire it — off a device-event delivery, beside `sensorTransition`,
 * over a kind with no level, or on a rule that belongs to the alarm — on both
 * save routes (the cap provider and the rule bridge).
 */
import { makeNcRecords } from './support/nc-test-deps.js'
import { type ActionStep, NcRuleInputSchema } from '@dominevo/types'
import { afterEach, describe, expect, it } from 'vitest'
import {
  makeLogRecorder,
  makeSilentLogger,
} from '../../pipeline-analytics/__tests__/test-helpers.js'
import { NotificationCenter } from '../index.js'
import {
  assertSensorDwell,
  guardPatchSensorDwell,
  guardRuleSensorDwell,
  NcSensorDwellRefusal,
} from '../sensor-dwell-guard.js'
import { makeFakeDeviceSettings } from './fake-device-settings.js'

/** An Action whose one step pulls the alarm panel's trigger. */
const alarmSteps = (actionId: string): readonly ActionStep[] | undefined =>
  actionId === 'arm-away'
    ? [{ kind: 'command', target: { kind: 'devices', ids: [1] }, actionId: 'alarm.trigger' }]
    : undefined

const dwell = { state: 'raised' as const, afterSec: 600 }
const okRule = {
  delivery: 'device-event' as const,
  conditions: { sensorKinds: ['contact'], sensorDwell: dwell },
}

describe('assertSensorDwell', () => {
  it('accepts a device-event rule over level kinds, and every rule that has no dwell', () => {
    expect(() => assertSensorDwell(okRule)).not.toThrow()
    expect(() =>
      assertSensorDwell({
        delivery: 'device-event',
        conditions: { sensorKinds: ['contact', 'cover', 'lock'], sensorDwell: dwell },
      }),
    ).not.toThrow()
    expect(() => assertSensorDwell({ delivery: 'immediate', conditions: {} })).not.toThrow()
  })

  it('refuses it off a device-event delivery', () => {
    for (const delivery of ['immediate', 'track-end', 'package-event', 'system-event'] as const) {
      expect(() =>
        assertSensorDwell({
          delivery,
          conditions: { sensorKinds: ['contact'], sensorDwell: dwell },
        }),
      ).toThrow(/device-event/)
    }
  })

  it('refuses it beside sensorTransition', () => {
    expect(() =>
      assertSensorDwell({
        delivery: 'device-event',
        conditions: { sensorKinds: ['contact'], sensorDwell: dwell, sensorTransition: 'raised' },
      }),
    ).toThrow(/sensorTransition/)
  })

  it('refuses a rule with no sensor kind, or with a kind that has no level', () => {
    expect(() =>
      assertSensorDwell({ delivery: 'device-event', conditions: { sensorDwell: dwell } }),
    ).toThrow(/level/)
    expect(() =>
      assertSensorDwell({
        delivery: 'device-event',
        conditions: { sensorKinds: ['contact', 'doorbell'], sensorDwell: dwell },
      }),
    ).toThrow(/level/)
  })

  it('refuses a rule that belongs to the alarm (gated on an armed state)', () => {
    expect(() =>
      assertSensorDwell({
        delivery: 'device-event',
        conditions: {
          sensorKinds: ['contact'],
          sensorDwell: dwell,
          deviceState: { deviceId: 9, states: ['armed_away'] },
        },
      }),
    ).toThrow(/alarm/)
  })
})

describe('guardRuleSensorDwell / guardPatchSensorDwell', () => {
  it('logs a refused create and rethrows', () => {
    const rec = makeLogRecorder()
    expect(() =>
      guardRuleSensorDwell(
        { delivery: 'immediate', conditions: { sensorDwell: dwell } },
        { logger: rec.logger, by: 'alice' },
      ),
    ).toThrow(NcSensorDwellRefusal)
    expect(rec.entries.find((e) => e.level === 'warn')?.extras?.meta).toMatchObject({
      by: 'alice',
      delivery: 'immediate',
    })
  })

  it('judges the MERGED rule: adding a sensorTransition to a dwell rule is refused', () => {
    const rec = makeLogRecorder()
    expect(() =>
      guardPatchSensorDwell(
        okRule,
        { conditions: { ...okRule.conditions, sensorTransition: 'cleared' } },
        { logger: rec.logger, by: 'alice', ruleId: 'r1' },
      ),
    ).toThrow(NcSensorDwellRefusal)
    expect(rec.entries.find((e) => e.level === 'warn')?.extras?.meta).toMatchObject({
      ruleId: 'r1',
    })
  })

  it('judges the MERGED actions: a patch ADDING an alarm action to a dwell rule is refused', () => {
    const rec = makeLogRecorder()
    expect(() =>
      guardPatchSensorDwell(
        okRule,
        { actions: { onTrigger: ['arm-away'] } },
        { logger: rec.logger, by: 'alice', ruleId: 'r1', actionStepsOf: alarmSteps },
      ),
    ).toThrow(/alarm/)
    expect(rec.entries.find((e) => e.level === 'warn')?.extras?.meta).toMatchObject({
      problem: 'alarm',
    })
  })

  it('a patch that replaces the alarm actions of a stored rule is judged on the new ones', () => {
    const rec = makeLogRecorder()
    guardPatchSensorDwell(
      { ...okRule, actions: { onTrigger: ['arm-away'] } },
      { actions: {} },
      { logger: rec.logger, by: 'alice', ruleId: 'r1' },
    )
    expect(rec.entries).toHaveLength(0)
  })

  it('a patch that changes neither delivery nor conditions is not judged', () => {
    const rec = makeLogRecorder()
    guardPatchSensorDwell(
      { delivery: 'immediate', conditions: { sensorDwell: dwell } },
      {},
      { logger: rec.logger, by: 'alice', ruleId: 'r1' },
    )
    guardPatchSensorDwell(null, { delivery: 'immediate' }, { logger: rec.logger, by: 'x' })
    expect(rec.entries).toHaveLength(0)
  })
})

// ── The cap-provider route (`notificationRules.createRule/updateRule`) ──

const centers: NotificationCenter[] = []
afterEach(async () => {
  await Promise.all(centers.splice(0).map((c) => c.stop()))
})

async function makeCenter(): Promise<NotificationCenter> {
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
    dispatcher: {
      listTargets: async () => [
        { id: 'target-1', addonId: 'notifiers', name: 'phone', kind: 'zentik', enabled: true },
      ],
      send: async () => ({ success: true }),
      getMediaForOwner: async () => [],
      getDeviceName: async () => null,
    },
    listObjectEventsSince: async () => [],
    listRecentTracks: async () => [],
    listDeviceIdentities: async () => [],
    drainIntervalMs: 3_600_000,
    ruleReloadIntervalMs: 3_600_000,
  })
  centers.push(center)
  await center.start({ evaluation: false })
  return center
}

const ADMIN = { userId: 'admin', isAdmin: true }

function rule(delivery: string, conditions: Record<string, unknown>) {
  return NcRuleInputSchema.parse({
    name: 'Porta aperta',
    delivery,
    conditions,
    targets: [{ targetId: 'target-1' }],
  })
}

describe('buildProvider — sensorDwell belongs to a device-event rule over level kinds', () => {
  it('creates a device-event dwell rule', async () => {
    const provider = (await makeCenter()).buildProvider()
    const { rule: created } = await provider.createRule({
      caller: ADMIN,
      rule: rule('device-event', { sensorKinds: ['contact'], sensorDwell: dwell }),
    })
    expect(created.conditions.sensorDwell?.afterSec).toBe(600)
  })

  it('refuses a createRule that puts it on another delivery, and stores nothing', async () => {
    const provider = (await makeCenter()).buildProvider()
    await expect(
      provider.createRule({
        caller: ADMIN,
        rule: rule('immediate', { classes: ['person'], sensorDwell: dwell }),
      }),
    ).rejects.toThrow(NcSensorDwellRefusal)
    expect((await provider.listRules({})).rules).toHaveLength(0)
  })

  it('refuses an updateRule that makes the dwell rule also a sensorTransition rule', async () => {
    const provider = (await makeCenter()).buildProvider()
    const { rule: created } = await provider.createRule({
      caller: ADMIN,
      rule: rule('device-event', { sensorKinds: ['contact'], sensorDwell: dwell }),
    })
    await expect(
      provider.updateRule({
        caller: ADMIN,
        ruleId: created.id,
        patch: {
          conditions: { sensorKinds: ['contact'], sensorDwell: dwell, sensorTransition: 'raised' },
        },
      }),
    ).rejects.toThrow(NcSensorDwellRefusal)
  })
})
