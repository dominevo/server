/**
 * What a reader does with one row of a list (D1352): silence its device for themselves, or, as an
 * administrator, take the device out of the rule that sent it. Run on a whole centre, so the rule
 * is written by the provider's own `updateRule`.
 * Disarm: write `{ systemEvent: { kinds, excludeDeviceIds } }` as the patch -> "every other
 * condition survives" fails; drop the `last-device` refusal -> that case fails; drop the
 * `ruleUpdatedAt` comparison -> "an edit in between" fails; skip `rowNamesDevice` -> `not-listed`
 * fails; skip the owner read -> the `not-allowed` case fails; write without comparing the stored
 * rule -> "two devices at the same moment" loses one.
 */
import {
  type CapCaller,
  createEvent,
  DeviceType,
  NcRuleInputSchema,
  type NcRule,
  type SystemEvent,
} from '@dominevo/types'
import type { InMemoryRecords } from '@dominevo/types'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { makeSilentLogger } from '../../pipeline-analytics/__tests__/test-helpers.js'
import { NcDeliveryIndex } from '../delivery-index.js'
import type { NcTargetRef } from '../dispatcher.js'
import { NotificationCenter } from '../index.js'
import { makeFakeDeviceSettings } from './fake-device-settings.js'
import { makeNcRecords, ncPruneWindowsPort, ncTable } from './support/nc-test-deps.js'

const PHONE: NcTargetRef = {
  id: 'tgt-bob',
  addonId: 'notifiers',
  name: 'bob-phone',
  kind: 'ntfy',
  enabled: true,
  ownerUserId: 'user-bob',
}
const DEVICES = [3395, 3502, 560] as const
const BASE = Date.UTC(2026, 10, 12, 8, 23, 20)
const WEEK_MS = 7 * 24 * 60 * 60_000
const ADMIN: CapCaller = { userId: 'admin', isAdmin: true, interactive: true }
const BOB: CapCaller = {
  userId: 'user-bob',
  isAdmin: false,
  features: [],
  viewableDevices: [...DEVICES],
}
const ANN: CapCaller = { ...BOB, userId: 'user-ann' }

const centers: NotificationCenter[] = []

afterEach(async () => {
  await Promise.all(centers.map((center) => center.stop()))
  centers.length = 0
})

function liveness(deviceId: number, online: boolean): SystemEvent {
  return createEvent(
    online ? 'device.online' : 'device.offline',
    { type: 'device', id: deviceId },
    { deviceId, providerId: 'reolink' },
  )
}

const rows = (world: InMemoryRecords): readonly Record<string, unknown>[] => [
  ...(ncTable(world, 'outbox')?.values() ?? []),
]

interface Box {
  readonly center: NotificationCenter
  readonly provider: ReturnType<NotificationCenter['buildProvider']>
  readonly clock: { now: number }
  readonly rule: NcRule
  /** The reference of the delivery the burst produced for the phone. */
  readonly n: string
}

/** A rule of device events, one burst of every device it hears, and the delivery that came of it. */
async function start(systemEvent: Record<string, unknown> = {}): Promise<Box> {
  const world = makeNcRecords()
  const clock = { now: BASE - 60_000 }
  const deliveryIndex = new NcDeliveryIndex(() => clock.now)
  const center = new NotificationCenter({
    deviceSettings: makeFakeDeviceSettings(),
    records: world.records,
    logger: makeSilentLogger(),
    pruneWindows: ncPruneWindowsPort(),
    now: () => clock.now,
    dispatcher: {
      sleep: async () => {},
      listTargets: async () => [PHONE],
      send: async () => ({ success: true }),
      getMediaForOwner: async () => [],
      getDeviceName: async (deviceId) => String(deviceId),
      deliveryIndex,
    },
    listObjectEventsSince: async () => [],
    listRecentTracks: async () => [],
    listDeviceIdentities: async () =>
      DEVICES.map((deviceId) => ({
        deviceId,
        type: DeviceType.Camera,
        name: `Cam ${deviceId}`,
        isCamera: true,
      })),
    drainIntervalMs: 3_600_000,
    ruleReloadIntervalMs: 3_600_000,
  })
  centers.push(center)
  await center.start({ evaluation: true })
  await center.whenHydrated()
  const provider = center.buildProvider()
  const { rule } = await provider.createRule({
    caller: ADMIN,
    rule: NcRuleInputSchema.parse({
      name: 'Devices',
      delivery: 'system-event',
      conditions: {
        systemEvent: {
          kinds: ['device-offline', 'device-online'],
          // An unrelated condition: it must survive every change of a device list.
          deviceTypes: ['camera'],
          ...systemEvent,
        },
      },
      targets: [{ targetId: PHONE.id }],
      media: { image: 'none' },
      throttle: { cooldownSec: 0, scope: 'rule-device' },
    }),
  })
  for (const deviceId of DEVICES) center.onSystemEvent(liveness(deviceId, true))
  await new Promise((resolve) => setTimeout(resolve, 30))
  await center.runDrainTickForTest()
  const before = rows(world).length
  clock.now = BASE
  for (const deviceId of DEVICES) center.onSystemEvent(liveness(deviceId, false))
  await vi.waitFor(() => expect(rows(world).length).toBeGreaterThan(before), { timeout: 2_000 })
  await new Promise((resolve) => setTimeout(resolve, 30))
  clock.now = BASE + 5_000
  await center.runDrainTickForTest()
  // The list when several devices spoke (filed under the system device), else the one notice.
  const made = [...(ncTable(world, 'outbox')?.entries() ?? [])].filter(
    ([, row]) => row['ruleId'] === rule.id,
  )
  const [deliveryId] = made.find(([, row]) => row['deviceId'] === 0) ?? made[0] ?? []
  if (deliveryId === undefined) throw new Error('the burst produced no delivery')
  const n = deliveryIndex.register({ deliveryId, ownerUserId: 'user-bob', media: [] })
  return { center, provider, clock, rule, n }
}

const stored = async (box: Box): Promise<NcRule> => {
  const { rules } = await box.provider.listRules({})
  const rule = rules.find(({ id }) => id === box.rule.id)
  if (rule === undefined) throw new Error('the rule is gone')
  return rule
}

describe('silence the device of a row, for me', () => {
  it('opens my own device window for a week, and refuses what the delivery does not grant', async () => {
    const box = await start()
    const done = await box.provider.silenceRowDevice({
      n: box.n,
      deviceId: 3395,
      minutes: 10080,
      caller: BOB,
    })
    expect(done).toMatchObject({
      ok: true,
      snooze: { userId: 'user-bob', scope: 'device', deviceId: 3395, global: false },
    })
    if (done.ok) expect(done.snooze.expiresAt - done.snooze.startedAt).toBe(WEEK_MS)

    const ask = (over: Partial<{ n: string; deviceId: number; caller: CapCaller }>) =>
      box.provider.silenceRowDevice({
        n: box.n,
        deviceId: 3502,
        minutes: 1440,
        caller: BOB,
        ...over,
      })
    expect(await ask({ deviceId: 999, caller: { ...BOB, viewableDevices: [999] } })).toEqual({
      ok: false,
      reason: 'not-listed',
    })
    expect(await ask({ caller: ANN })).toEqual({ ok: false, reason: 'not-allowed' })
    expect(await ask({ caller: { ...BOB, viewableDevices: [] } })).toEqual({
      ok: false,
      reason: 'not-allowed',
    })
    expect(await ask({ n: 'dlv_nothing' })).toEqual({ ok: false, reason: 'unknown-notification' })
    const { snoozes } = await box.provider.listSnoozes({ caller: BOB })
    expect(snoozes.map(({ deviceId }) => deviceId)).toEqual([3395])
  })
})

describe('take the device of a row out of its rule', () => {
  it('a rule that hears every device ignores it from then on; every other condition survives', async () => {
    const box = await start()
    const other = await box.provider.createRule({
      caller: ADMIN,
      rule: NcRuleInputSchema.parse({
        name: 'Also offline',
        delivery: 'system-event',
        conditions: { systemEvent: { kinds: ['device-offline'] } },
        targets: [{ targetId: PHONE.id }],
      }),
    })
    await box.provider.createRule({
      caller: ADMIN,
      rule: NcRuleInputSchema.parse({
        name: 'Ignores it',
        delivery: 'system-event',
        conditions: { systemEvent: { kinds: ['device-offline'], excludeDeviceIds: [3395] } },
        targets: [{ targetId: PHONE.id }],
      }),
    })
    const input = { n: box.n, deviceId: 3395, caller: ADMIN }
    expect(await box.provider.previewRowDeviceRemoval(input)).toEqual({
      ok: true,
      ruleId: box.rule.id,
      ruleName: 'Devices',
      change: 'added-to-excluded',
      kinds: ['device-offline', 'device-online'],
      otherRules: [{ ruleId: other.rule.id, ruleName: 'Also offline' }],
    })
    expect((await stored(box)).conditions).toEqual(box.rule.conditions)

    const removed = await box.provider.removeRowDeviceFromRule(input)
    expect(removed).toMatchObject({ ok: true, change: 'added-to-excluded' })
    expect((await stored(box)).conditions).toEqual({
      ...box.rule.conditions,
      systemEvent: { ...box.rule.conditions.systemEvent, excludeDeviceIds: [3395] },
    })
    expect(await box.provider.removeRowDeviceFromRule(input)).toEqual({
      ok: false,
      reason: 'already-out',
    })
    expect((await box.provider.listRuleDeviceScopes({})).rules).toContainEqual({
      ruleId: box.rule.id,
      ruleName: 'Devices',
      enabled: true,
      kinds: ['device-offline', 'device-online'],
      excludedDeviceIds: [3395],
    })

    if (!removed.ok) throw new Error('not removed')
    expect(await box.provider.undoRuleDeviceChange({ ...removed.undo, caller: ADMIN })).toEqual({
      ok: true,
      ruleId: box.rule.id,
    })
    expect((await stored(box)).conditions).toEqual(box.rule.conditions)
  })

  it('a rule that hears some devices loses it from that list, and gets it back where it stood', async () => {
    const box = await start({ deviceIds: [...DEVICES] })
    const removed = await box.provider.removeRowDeviceFromRule({
      n: box.n,
      deviceId: 3502,
      caller: ADMIN,
    })
    expect(removed).toMatchObject({ ok: true, change: 'removed-from-included' })
    expect((await stored(box)).conditions.systemEvent).toEqual({
      ...box.rule.conditions.systemEvent,
      deviceIds: [3395, 560],
    })
    if (!removed.ok) throw new Error('not removed')
    await box.provider.undoRuleDeviceChange({ ...removed.undo, caller: ADMIN })
    expect((await stored(box)).conditions).toEqual(box.rule.conditions)
  })

  it('never removes the last device a rule hears', async () => {
    const box = await start({ deviceIds: [3395] })
    const input = { n: box.n, deviceId: 3395, caller: ADMIN }
    expect(await box.provider.previewRowDeviceRemoval(input)).toEqual({
      ok: false,
      reason: 'last-device',
    })
    expect(await box.provider.removeRowDeviceFromRule(input)).toEqual({
      ok: false,
      reason: 'last-device',
    })
    expect((await stored(box)).conditions).toEqual(box.rule.conditions)
  })

  it('an edit in between is never overwritten by taking the change back', async () => {
    const box = await start()
    const removed = await box.provider.removeRowDeviceFromRule({
      n: box.n,
      deviceId: 3395,
      caller: ADMIN,
    })
    if (!removed.ok) throw new Error('not removed')
    // The rule store stamps a write with the wall clock: the edit lands on a later millisecond.
    await new Promise((resolve) => setTimeout(resolve, 5))
    await box.provider.updateRule({ ruleId: box.rule.id, patch: { priority: 5 }, caller: ADMIN })
    expect(await box.provider.undoRuleDeviceChange({ ...removed.undo, caller: ADMIN })).toEqual({
      ok: false,
      reason: 'rule-changed',
    })
    expect((await stored(box)).conditions.systemEvent?.excludeDeviceIds).toEqual([3395])

    // From the page: the rule speaks of the device again, whatever was edited since.
    const back = { ruleId: box.rule.id, deviceId: 3395, caller: ADMIN }
    expect(await box.provider.restoreRuleDevice(back)).toEqual({ ok: true, ruleId: box.rule.id })
    expect((await stored(box)).conditions).toEqual(box.rule.conditions)
    expect(await box.provider.restoreRuleDevice(back)).toEqual({
      ok: false,
      reason: 'not-excluded',
    })
  })

  it('two devices at the same moment both leave it: neither write undoes the other', async () => {
    const box = await start()
    const remove = (deviceId: number) =>
      box.provider.removeRowDeviceFromRule({ n: box.n, deviceId, caller: ADMIN })
    const done = await Promise.all([remove(3395), remove(3502)])
    expect(done.map(({ ok }) => ok)).toEqual([true, true])
    const { excludeDeviceIds } = (await stored(box)).conditions.systemEvent ?? {}
    expect(excludeDeviceIds?.toSorted()).toEqual([3395, 3502])
  })

  it('a device the delivery does not name is refused', async () => {
    const box = await start()
    expect(
      await box.provider.removeRowDeviceFromRule({ n: box.n, deviceId: 999, caller: ADMIN }),
    ).toEqual({ ok: false, reason: 'not-listed' })
  })
})
