/**
 * planning#1224 - a rule's own appliance-cycle floor (`conditions.applianceCycle`,
 * frozen on the row's subject): a real run below a stated floor is not announced
 * and the drop is logged with the device tag. Unknown energy never suppresses (D393).
 */
import type { DeviceRun } from '@dominevo/types'
import { describe, expect, it } from 'vitest'
import { applianceCycleOf } from '../appliance-cycle.js'
import { applianceCycleFactsFromRuns } from '../appliance-cycle-runs.js'
import { NcDispatcher, type NcSendInput } from '../dispatcher.js'
import type { NcOutboxEntry } from '../outbox.js'
import { NcTextCatalog } from '../text-catalog.js'
import { makeRecordingLogger } from './device-prune-harness.js'

const FINISHED_AT = 1_753_000_000_000
const MIN = 60_000

function finishEntry(floor: { minDurationSec?: number; minEnergyKwh?: number }): NcOutboxEntry {
  return {
    id: 'r:1:t',
    ruleId: 'r',
    targetId: 't',
    deviceId: 7,
    recordKind: 'device-event',
    recordId: 'ev-1',
    status: 'pending',
    attempts: 0,
    nextAttemptAt: 0,
    createdAt: 1,
    updatedAt: 1,
    payload: {
      ruleName: 'Fine ciclo elettrodomestici',
      delivery: 'immediate',
      priority: 3,
      media: 'none',
      subject: {
        deviceId: 7,
        className: 'appliance-cycle',
        zones: [],
        timestamp: FINISHED_AT,
        applianceCycle: { deviceId: 7, ...floor },
      },
    },
  }
}

function run(over: Partial<DeviceRun>, energyKwh: number | null): DeviceRun {
  return {
    runId: '7:1',
    deviceId: 7,
    kind: 'appliance',
    state: 'closed',
    startedAt: FINISHED_AT - 60 * MIN,
    endedAt: FINISHED_AT,
    durationMs: 60 * MIN,
    outcome: 'completed',
    startSource: 'running-state',
    endSource: 'running-state',
    runningSource: 'native',
    phases: [],
    detail: {
      kind: 'appliance',
      energyKwh,
      energyMethod: energyKwh === null ? null : 'counter-delta',
      peakW: null,
      avgW: null,
      program: null,
      remainingAtStartSec: null,
      finalPhase: null,
      energyStartKwh: null,
      powerObservedMs: 0,
    },
    ...over,
  }
}

async function deliver(
  newest: DeviceRun | null,
  floor: { minDurationSec?: number; minEnergyKwh?: number },
) {
  const sends: NcSendInput[] = []
  const log = makeRecordingLogger()
  const dispatcher = new NcDispatcher({
    logger: log.logger,
    texts: new NcTextCatalog(),
    listTargets: async () => [
      {
        id: 't',
        addonId: 'notifiers',
        name: 'Phone',
        kind: 'pushover',
        enabled: true,
      },
    ],
    send: async (input) => {
      sends.push(input)
      return { success: true }
    },
    getMediaForOwner: async () => [],
    getDeviceName: async () => 'Lavatrice',
    getZoneNames: async () => [],
    resolveApplianceCycleFacts: applianceCycleFactsFromRuns({
      newestRun: async () => newest,
      sleep: async () => undefined,
    }),
  })
  await dispatcher.deliver(finishEntry(floor))
  return { sends, log }
}

describe('a rule floor on a finished appliance cycle', () => {
  it('a real run below the rule duration floor is dropped, logged with the device tag', async () => {
    const { sends, log } = await deliver(run({ durationMs: 20 * MIN }, 0.5), {
      minDurationSec: 30 * 60,
    })
    expect(sends).toHaveLength(0)
    const drop = log.lines.find((l) => l.message.startsWith('notification dropped'))
    expect(drop?.tags).toEqual({ deviceId: 7 })
    expect(drop?.meta).toMatchObject({ reason: 'below-rule-duration-floor' })
  })

  it('a real run below the rule energy floor is dropped, logged', async () => {
    const { sends, log } = await deliver(run({}, 0.1), { minEnergyKwh: 0.3 })
    expect(sends).toHaveLength(0)
    expect(log.lines.find((l) => l.message.startsWith('notification dropped'))?.meta).toMatchObject(
      { reason: 'below-rule-energy-floor' },
    )
  })

  it('a run at or above both floors is notified', async () => {
    const { sends } = await deliver(run({}, 0.5), {
      minDurationSec: 30 * 60,
      minEnergyKwh: 0.3,
    })
    expect(sends).toHaveLength(1)
  })

  it('unknown energy never suppresses on an energy floor (D393)', async () => {
    const { sends } = await deliver(run({}, null), { minEnergyKwh: 5 })
    expect(sends).toHaveLength(1)
  })

  it('no floor stated: a 10 min, 0.1 kWh real run is notified as before', async () => {
    const { sends } = await deliver(run({ durationMs: 10 * MIN }, 0.1), {})
    expect(sends).toHaveLength(1)
  })
})

describe('applianceCycleOf freezes the rule floor on the row', () => {
  const finished = {
    deviceId: 3,
    sourceDeviceId: 9,
    sensorKind: 'appliance-cycle',
    sensorRaised: false,
  }

  it('carries only the floors the rule states', () => {
    expect(applianceCycleOf(finished, { minDurationSec: 600 })).toEqual({
      applianceCycle: { deviceId: 9, minDurationSec: 600 },
    })
    expect(applianceCycleOf(finished, { minEnergyKwh: 0.3 })).toEqual({
      applianceCycle: { deviceId: 9, minEnergyKwh: 0.3 },
    })
    expect(applianceCycleOf(finished)).toEqual({
      applianceCycle: { deviceId: 9 },
    })
  })
})
