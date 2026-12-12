/**
 * `nc.upsertDeviceReportRule` refuses a device that does not bind `energy-system`
 * (planning#1138): one per-device bindings read at save time, never the global
 * capability list; a read that FAILED refuses as "could not verify" instead of
 * accepting (D393).
 */
import { describe, expect, it } from 'vitest'
import { makeSilentLogger } from '../../pipeline-analytics/__tests__/test-helpers.js'
import type { NcDeviceBindingsFacts, NcReadDeviceBindings } from '../alerts/battery-cap-census.js'
import { NcDeviceReportDeviceRefusal } from '../device-report/device-report-device-guard.js'
import type { NcDeviceReportRuleInput } from '../device-report/device-report-rule.js'
import { NcDeviceReportStore } from '../device-report/device-report-store.js'
import { makeNcActionHandlers, type NcActionDeps } from '../nc-actions.js'
import { NcRuleAiStore } from '../rule-ai-store.js'
import { ncRecordKinds } from '../record-kinds.js'
import { NcRuleStore } from '../rule-store.js'
import { makeNcRecords } from './support/nc-test-deps.js'

const ADMIN = { userId: 'admin1', isAdmin: true }

const bindings = (...capNames: readonly string[]): NcDeviceBindingsFacts => ({
  entries: capNames.map((capName) => ({
    capName,
    providerAddonId: 'p',
    providerNodeId: 'hub',
    nativeAddonId: 'p',
  })),
})

function ruleInput(deviceId: number): NcDeviceReportRuleInput {
  return {
    name: 'Energy',
    enabled: true,
    schedule: {
      windows: [{ days: [0, 1, 2, 3, 4, 5, 6], startMinute: 1260, endMinute: 1265 }],
      timezone: 'Europe/Berlin',
    },
    deviceId,
    cap: 'energy-system',
    preset: 'energy-summary',
    windowHours: 24,
    attachChart: true,
    targets: [{ targetId: 'phone' }],
    priority: 3,
  }
}

function harness(read: NcReadDeviceBindings) {
  const world = makeNcRecords()
  const store = new NcDeviceReportStore({
    kind: world.records.kind(ncRecordKinds['device-report-rules']),
    logger: makeSilentLogger(),
    newId: () => 'dr-1',
  })
  const deps: NcActionDeps = {
    ruleStore: new NcRuleStore({
      kind: world.records.kind(ncRecordKinds.rules),
      logger: makeSilentLogger(),
    }),
    ruleAiStore: new NcRuleAiStore({
      kind: world.records.kind(ncRecordKinds['rule-ai']),
      logger: makeSilentLogger(),
    }),
    logger: makeSilentLogger(),
    listCallerTargetIds: async () => ['phone'],
    snooze: {
      list: () => [],
      create: async () => {
        throw new Error('unused')
      },
      cancel: async () => {},
    },
    deviceReports: { store, readDeviceBindings: read },
  }
  return { store, handlers: makeNcActionHandlers(deps) }
}

describe('nc.upsertDeviceReportRule — the device must bind energy-system', () => {
  it('accepts a device that binds energy-system', async () => {
    const h = harness(async () => bindings('battery', 'energy-system'))
    const { rule } = await h.handlers['nc.upsertDeviceReportRule']({ rule: ruleInput(42) }, ADMIN)
    expect(rule.deviceId).toBe(42)
    expect(h.store.list()).toHaveLength(1)
  })

  it('refuses, by name, a device without the capability and stores nothing', async () => {
    const h = harness(async () => bindings('battery'))
    const err = await h.handlers['nc.upsertDeviceReportRule']({ rule: ruleInput(42) }, ADMIN).catch(
      (e: unknown) => e,
    )
    expect(err).toBeInstanceOf(NcDeviceReportDeviceRefusal)
    expect(err instanceof NcDeviceReportDeviceRefusal && err.reason).toBe('not-energy-system')
    expect(h.store.list()).toHaveLength(0)
  })

  it('a failed bindings read refuses as "could not verify", never accepts', async () => {
    const h = harness(async () => {
      throw new Error('hub busy')
    })
    const err = await h.handlers['nc.upsertDeviceReportRule']({ rule: ruleInput(42) }, ADMIN).catch(
      (e: unknown) => e,
    )
    expect(err).toBeInstanceOf(NcDeviceReportDeviceRefusal)
    expect(err instanceof NcDeviceReportDeviceRefusal && err.reason).toBe('unverifiable')
    expect(String(err)).toContain('could not verify')
    expect(h.store.list()).toHaveLength(0)
  })

  it('re-pointing a rule at another device checks the new device', async () => {
    const asked: number[] = []
    const h = harness(async (deviceId) => {
      asked.push(deviceId)
      return deviceId === 42 ? bindings('energy-system') : bindings()
    })
    await h.handlers['nc.upsertDeviceReportRule']({ rule: ruleInput(42) }, ADMIN)
    await expect(
      h.handlers['nc.upsertDeviceReportRule']({ ruleId: 'dr-1', patch: { deviceId: 43 } }, ADMIN),
    ).rejects.toBeInstanceOf(NcDeviceReportDeviceRefusal)
    expect(h.store.get('dr-1')?.deviceId).toBe(42)
    // An edit that leaves the device alone makes no bindings read.
    asked.length = 0
    await h.handlers['nc.upsertDeviceReportRule']({ ruleId: 'dr-1', patch: { name: 'x' } }, ADMIN)
    expect(asked).toEqual([])
  })
})
