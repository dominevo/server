/**
 * A list names its devices whatever else it says (D1352): a danger in it keeps the LIST from being
 * silenced, never the devices it names from being known. "Silence" on it covers the ordinary ones.
 * Disarm: leave `listedDevices` out of the burst -> the press falls back on the whole rule.
 */
import { NcRuleSchema, type NcSystemEventKind } from '@dominevo/types'
import { describe, expect, it } from 'vitest'
import { makeSilentLogger } from '../../pipeline-analytics/__tests__/test-helpers.js'
import type { NcActionGrant } from '../action-token.js'
import { groupWindowSubject } from '../group-window-summary.js'
import { mintButtons, type MintButtonsHost } from '../mint-buttons.js'
import type { NcOutboxEntry } from '../outbox.js'
import { NC_SYSTEM_DEVICE_ID } from '../rule-engine.js'
import { pressedDevicesOf, spokenDevicesOf } from '../silenced-devices.js'
import { NcTextCatalog } from '../text-catalog.js'

const RULE = NcRuleSchema.parse({
  id: 'r',
  name: 'Problems',
  delivery: 'system-event',
  conditions: { systemEvent: { kinds: ['device-offline', 'alert-critical'] } },
  targets: [{ targetId: 't' }],
  createdBy: 'admin',
  createdAt: 1,
  updatedAt: 1,
})

function row(kind: NcSystemEventKind, deviceId?: number): NcOutboxEntry {
  const filed = deviceId ?? NC_SYSTEM_DEVICE_ID
  return {
    id: `r:${kind}:${String(filed)}`,
    ruleId: 'r',
    targetId: 't',
    deviceId: filed,
    recordKind: 'system-event',
    recordId: `ev-${kind}-${String(filed)}`,
    status: 'pending',
    attempts: 0,
    nextAttemptAt: 0,
    createdAt: 1,
    updatedAt: 1,
    payload: {
      ruleName: 'Problems',
      delivery: 'system-event',
      priority: 3,
      media: 'none',
      subject: {
        deviceId: filed,
        className: 'event',
        zones: [],
        timestamp: 1_000,
        systemEvent: {
          kind,
          subject: `${kind}:${String(filed)}`,
          ...(deviceId !== undefined ? { deviceId } : {}),
          data: {},
        },
      },
    },
  }
}

function listOf(entries: readonly NcOutboxEntry[]) {
  const subject = groupWindowSubject({
    rule: RULE,
    entries,
    texts: new NcTextCatalog({ language: 'en' }),
    nowMs: 2_000,
    openedAt: 1_000,
    targetId: 't',
  })
  const systemEvent = subject?.systemEvent
  if (systemEvent === undefined) throw new Error('no list')
  return systemEvent
}

async function silencesOf(systemEvent: ReturnType<typeof listOf>) {
  const puts: NcActionGrant[] = []
  const host: MintButtonsHost = {
    rules: { get: () => RULE },
    actionRunner: {},
    actionCatalog: { knownIds: () => new Set() },
    actionTokens: { put: (grant: NcActionGrant) => puts.push(grant) },
    deps: { dispatcher: {}, mintActionUrl: ({ id }) => Promise.resolve(`url://${id}`) },
    logger: makeSilentLogger(),
    now: () => 1_000,
    alarmPanel: null,
    addonEventKinds: { get: () => undefined },
    actionStepsOf: () => undefined,
    texts: { text: () => 'x' },
    snoozeButtonLabel: () => 'x',
  }
  await mintButtons(host, {
    ruleId: 'r',
    ruleName: 'Problems',
    deviceId: NC_SYSTEM_DEVICE_ID,
    targetId: 't',
    ownerUserId: 'bob',
    systemEvent,
  })
  return puts.flatMap((grant) => (grant.kind === 'snooze' ? [grant.deviceIds] : []))
}

describe('the devices of a list', () => {
  it('a plain list: every device, and a press silences them all', async () => {
    const list = listOf([row('device-offline', 5), row('device-offline', 7)])
    expect(list.coveredDeviceIds).toEqual([5, 7])
    const silences = await silencesOf(list)
    expect(silences.length).toBeGreaterThan(0)
    for (const devices of silences) expect(devices).toEqual([5, 7])
  })

  it('a danger of no device among them: the press covers the devices, never the whole rule', async () => {
    const list = listOf([row('device-offline', 5), row('alert-critical')])
    expect(list.coveredDeviceIds).toBeUndefined()
    expect(list.listedDevices).toEqual([{ deviceId: 5 }])
    const silences = await silencesOf(list)
    expect(silences.length).toBeGreaterThan(0)
    for (const devices of silences) expect(devices).toEqual([5])
  })

  it('a device in danger is named and left out of the press, and a list of only such offers none', async () => {
    const mixed = listOf([row('device-offline', 5), row('alert-critical', 7)])
    expect(mixed.listedDevices).toEqual([{ deviceId: 5 }, { deviceId: 7, danger: true }])
    expect(pressedDevicesOf(mixed)).toEqual([5])
    const dangers = listOf([row('alert-critical', 5), row('alert-critical', 7)])
    expect(pressedDevicesOf(dangers)).toEqual([])
    expect(await silencesOf(dangers)).toEqual([])
  })

  it('the send gate is asked about its devices AND where it is filed', () => {
    const systemEvent = listOf([row('device-offline', 5), row('alert-critical')])
    const { payload, deviceId } = row('alert-critical')
    const filed = {
      deviceId,
      payload: { ...payload, subject: { ...payload.subject, systemEvent } },
    }
    expect(spokenDevicesOf(filed)).toEqual([5, NC_SYSTEM_DEVICE_ID])
  })
})
