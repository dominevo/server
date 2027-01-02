/**
 * A silence is asked about the devices a message names, never about the device the message is
 * filed under (D1352). `silencedDevicesOfTarget` is the question a list and a summary ask before
 * they are built; the decision is the send gate's own.
 * Disarm: ask `snoozeCoverage` without `deviceIds` -> the "filed under" cases fail; judge a group
 * on one member -> the group case fails; drop the exemption -> the alarm case fails.
 */
import type { NcSnooze, NcSystemEventKind } from '@dominevo/types'
import { describe, expect, it } from 'vitest'
import { makeSilentLogger } from '../../pipeline-analytics/__tests__/test-helpers.js'
import type { NcSnoozeGateInput } from '../dispatcher.js'
import type { NcStopRecipients } from '../my-device-stop-verdict.js'
import { isRowSilencedForTarget, silencedDevicesOfTarget } from '../silenced-devices.js'
import type { SnoozeExemptRule } from '../snooze-exempt.js'
import { activeSnoozeFor } from '../snooze-policy.js'
import { snoozeCoverage, snoozeVerdict } from '../snooze-verdict.js'

const SYSTEM = 0
const AT = 1_000

function window(userId: string, deviceId: number, over: Partial<NcSnooze> = {}): NcSnooze {
  return {
    id: `sn-${userId}-${deviceId}`,
    userId,
    scope: 'device',
    deviceId,
    startedAt: 0,
    expiresAt: 60_000,
    global: false,
    summary: false,
    ...over,
  }
}

const PLAIN: SnoozeExemptRule = { conditions: {}, actions: {} }
const ALARM: SnoozeExemptRule = {
  conditions: { systemEvent: { kinds: ['alarm-triggered'] } },
  actions: {},
}

function host(
  windows: readonly NcSnooze[],
  owners: NcStopRecipients,
  rule: SnoozeExemptRule = PLAIN,
) {
  const decide = (input: NcSnoozeGateInput) =>
    snoozeVerdict(input, {
      activeFor: (query) => activeSnoozeFor(windows, query),
      ruleFor: () => rule,
    })
  return {
    decide,
    recipientsOf: async () => owners,
    anyWindow: () => windows.length > 0,
    logger: makeSilentLogger(),
  }
}

const one = (userId: string | undefined): NcStopRecipients => ({ known: true, owners: [userId] })
const query = { ruleId: 'r1', ruleName: 'Devices', targetId: 't', deviceIds: [5, 7], at: AT }

describe('a message that names several devices', () => {
  const ask: NcSnoozeGateInput = {
    ruleId: 'r1',
    ruleName: 'Devices',
    targetId: 't',
    deviceId: SYSTEM,
    deviceIds: [5, 7],
    ownerUserId: 'bob',
    at: AT,
  }
  const covered = (windows: readonly NcSnooze[], rule = PLAIN): boolean =>
    snoozeCoverage(ask, host(windows, one('bob'), rule).decide) !== null

  it('is silenced only when every device it names is', () => {
    expect(covered([window('bob', 5), window('bob', 7)])).toBe(true)
    expect(covered([window('bob', 5)])).toBe(false)
  })

  it('is not silenced by a window on the device it is filed under', () => {
    expect(covered([window('bob', SYSTEM)])).toBe(false)
  })

  it('is never silenced for an alarm rule', () => {
    expect(covered([window('bob', 5), window('bob', 7)], ALARM)).toBe(false)
  })
})

describe('the devices silenced for a target', () => {
  it('are the ones its person silenced, and nobody else’s', async () => {
    const windows = [window('bob', 5), window('ann', 7)]
    expect([...(await silencedDevicesOfTarget(host(windows, one('bob')), query))]).toEqual([5])
    expect([...(await silencedDevicesOfTarget(host(windows, one('ann')), query))]).toEqual([7])
  })

  it('a group loses a device only when every person behind it silenced it', async () => {
    const group: NcStopRecipients = { known: true, owners: ['bob', 'ann'] }
    const bobOnly = [window('bob', 5)]
    expect((await silencedDevicesOfTarget(host(bobOnly, group), query)).size).toBe(0)
    const both = [window('bob', 5), window('ann', 5)]
    expect([...(await silencedDevicesOfTarget(host(both, group), query))]).toEqual([5])
    // A phone of the group that belongs to nobody has no silence of its own.
    const withShared: NcStopRecipients = { known: true, owners: ['bob', undefined] }
    expect((await silencedDevicesOfTarget(host(bobOnly, withShared), query)).size).toBe(0)
  })

  it('a window set for everybody silences it for a target nobody owns', async () => {
    const forAll = [window('admin', 7, { global: true })]
    expect([...(await silencedDevicesOfTarget(host(forAll, one(undefined)), query))]).toEqual([7])
  })

  it('a silence pressed on a list, limited to its class, reaches a summary that asks with it', async () => {
    const pressed = host([window('bob', 5, { classes: ['event'] })], one('bob'))
    const asked = { ...query, className: 'event' }
    expect([...(await silencedDevicesOfTarget(pressed, asked))]).toEqual([5])
    expect((await silencedDevicesOfTarget(pressed, query)).size).toBe(0)
  })

  it('an owner that cannot be read keeps every device', async () => {
    const unread: NcStopRecipients = { known: false, reason: 'directory down' }
    expect((await silencedDevicesOfTarget(host([window('bob', 5)], unread), query)).size).toBe(0)
  })

  it('an alarm rule keeps every device', async () => {
    const windows = [window('bob', 5), window('bob', 7)]
    expect((await silencedDevicesOfTarget(host(windows, one('bob'), ALARM), query)).size).toBe(0)
  })
})

describe('one row of a burst', () => {
  const rowOf = (kind: NcSystemEventKind) => ({
    ruleId: 'r1',
    targetId: 't',
    deviceId: 5,
    payload: {
      ruleName: 'Devices',
      delivery: 'system-event' as const,
      priority: 3,
      media: 'none' as const,
      subject: {
        deviceId: 5,
        className: 'event',
        zones: [],
        timestamp: AT,
        systemEvent: { kind, subject: 'device:5', deviceId: 5, data: {} },
      },
    },
  })
  const row = rowOf('device-offline')
  const ask = { ruleId: 'r1', ruleName: 'Devices', deviceId: 5, at: AT }

  it('is silenced for the person who silenced its device', async () => {
    expect(await isRowSilencedForTarget(host([window('bob', 5)], one('bob')), row, ask)).toBe(true)
    expect(await isRowSilencedForTarget(host([window('bob', 5)], one('ann')), row, ask)).toBe(false)
  })

  it('a row that tells of a danger is never left out of a list', async () => {
    const asked = host([window('bob', 5)], one('bob'))
    expect(await isRowSilencedForTarget(asked, rowOf('alert-critical'), ask)).toBe(false)
  })

  it('a row that announces an intrusion is never silenced', async () => {
    const intrusion = { ...ask, alarmIntrusion: true as const }
    expect(await isRowSilencedForTarget(host([window('bob', 5)], one('bob')), row, intrusion)).toBe(
      false,
    )
  })
})
