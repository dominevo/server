/**
 * "Silence" pressed on a list (D1352): it covers the devices the list names, each with a window
 * of its own, and never the device the list is filed under. What the press opened is answered, so
 * taking it back ends exactly those windows.
 * Disarm: open one window on `grant.deviceId` -> every case fails.
 */
import { describe, expect, it } from 'vitest'
import { makeSilentLogger } from '../../pipeline-analytics/__tests__/test-helpers.js'
import type { NcSnoozeGrant } from '../action-token.js'
import { applyGrantedSnooze } from '../granted-snooze.js'
import { NC_SYSTEM_DEVICE_ID } from '../rule-engine.js'
import { NcSnoozeStore } from '../snooze-store.js'
import { rule } from './device-prune-fixtures.js'
import { makeNcRecords } from './support/nc-test-deps.js'

const NOW = 1_000_000
const RULE = rule('r-list')

function grant(over: Partial<NcSnoozeGrant>): NcSnoozeGrant {
  return {
    kind: 'snooze',
    id: 'g1',
    ruleId: RULE.id,
    ruleName: RULE.name,
    userId: 'bob',
    minutes: 60,
    deviceId: NC_SYSTEM_DEVICE_ID,
    actionId: 'snooze-60',
    expiresAt: NOW + 60_000,
    ...over,
  }
}

async function world() {
  const snoozes = new NcSnoozeStore({
    records: makeNcRecords().records,
    logger: makeSilentLogger(),
    now: () => NOW,
  })
  await snoozes.load()
  const host = {
    snoozes,
    logger: makeSilentLogger(),
    actionStepsOf: () => undefined,
    rules: { get: () => RULE },
    dispatcher: { snoozeOwnerOf: async () => ({ known: true as const, ownerUserId: 'bob' }) },
  }
  return { snoozes, host }
}

describe('a silence pressed on a list', () => {
  it('opens one device window per device the list names, none for where it is filed', async () => {
    const { snoozes, host } = await world()
    const opened = await applyGrantedSnooze(
      host,
      grant({ deviceIds: [NC_SYSTEM_DEVICE_ID, 5, 7, 5] }),
    )
    expect(opened.map(({ scope, deviceId, userId }) => [scope, deviceId, userId])).toEqual([
      ['device', 5, 'bob'],
      ['device', 7, 'bob'],
    ])
    expect(
      snoozes
        .list()
        .map(({ deviceId }) => deviceId)
        .toSorted(),
    ).toEqual([5, 7])
  })

  it('a message that names no device silences its rule, never the system device', async () => {
    const { snoozes, host } = await world()
    const opened = await applyGrantedSnooze(host, grant({}))
    expect(opened.map(({ scope, ruleId, deviceId }) => [scope, ruleId, deviceId])).toEqual([
      ['rule', RULE.id, undefined],
    ])
    expect(snoozes.list()).toHaveLength(1)
  })

  it('a list that names only devices in danger silences nothing, its rule included', async () => {
    const { snoozes, host } = await world()
    await expect(applyGrantedSnooze(host, grant({ deviceIds: [] }))).rejects.toThrow(/danger/)
    expect(snoozes.list()).toEqual([])
  })

  it('taking the press back ends what it opened and nothing older', async () => {
    const { snoozes, host } = await world()
    const older = await snoozes.create({
      userId: 'bob',
      scope: 'device',
      deviceId: 5,
      durationMinutes: 30,
      global: false,
      summary: true,
    })
    const opened = await applyGrantedSnooze(host, grant({ deviceIds: [5, 7] }))
    for (const { id } of opened) await snoozes.cancel(id)
    const left = snoozes.list().filter(({ expiresAt }) => expiresAt > NOW)
    expect(left.map(({ id }) => id)).toEqual([older.id])
  })

  it('a notification about one device still opens that device’s window', async () => {
    const { host } = await world()
    const opened = await applyGrantedSnooze(host, grant({ deviceId: 104, classes: ['cat'] }))
    expect(opened.map(({ scope, deviceId, classes }) => [scope, deviceId, classes])).toEqual([
      ['device', 104, ['cat']],
    ])
  })
})
