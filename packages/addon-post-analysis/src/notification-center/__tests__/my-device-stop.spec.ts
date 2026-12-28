/**
 * A person stops the notifications of ONE camera for themselves (planning#1504), through the real
 * centre: what leaves, what does not, and what the history says of it.
 */
import { type CapCaller, createEvent, type SystemEvent } from '@dominevo/types'
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { NcDeviceIdentity } from '../device-directory.js'
import type { NcTargetRef } from '../dispatcher.js'
import { capAction } from './fake-actions.js'
import { cameraIdentities, event, type Harness, makeHarness, rule, T0 } from './grouped-harness.js'
import { ncTable } from './support/nc-test-deps.js'

const ADMIN = { userId: 'admin-42', isAdmin: true }
/** A person who signed in, as the hub stamps them: with a feature list, empty here. */
const ALICE = { userId: 'alice', isAdmin: false, features: [], viewableDevices: [104, 105] }
const BOB = { ...ALICE, userId: 'bob' }
const TARGETS: readonly NcTargetRef[] = [
  phone('alice-phone', 'alice'),
  phone('bob-phone', 'bob'),
  phone('hallway-screen'),
]
const ALL = TARGETS.map(({ id }) => ({ targetId: id }))

function phone(id: string, ownerUserId?: string): NcTargetRef {
  return {
    id,
    addonId: 'notifiers',
    name: id,
    kind: 'ntfy',
    enabled: true,
    ...(ownerUserId === undefined ? {} : { ownerUserId }),
  }
}

function offline(deviceId: number): SystemEvent {
  return createEvent(
    'device.offline',
    { type: 'device', id: deviceId },
    { deviceId, providerId: 'provider' },
  )
}

function online(deviceId: number): SystemEvent {
  return createEvent(
    'device.online',
    { type: 'device', id: deviceId },
    { deviceId, providerId: 'provider' },
  )
}

const live: Harness[] = []

afterEach(async () => {
  await Promise.all(live.map(({ center }) => center.stop()))
  live.length = 0
})

function harness(options: Parameters<typeof makeHarness>[0] = {}): Harness {
  const h = makeHarness({
    targets: TARGETS,
    listDeviceIdentities: async () => cameraIdentities(104, 105),
    ...options,
  })
  live.push(h)
  return h
}

async function start(overrides: Record<string, unknown> = {}): Promise<Harness> {
  const h = harness()
  await h.center.start({ evaluation: true })
  await h.center.whenHydrated()
  await h.center.buildProvider().createRule({
    rule: rule({ groupingSec: undefined, targets: ALL, ...overrides }),
    caller: ADMIN,
  })
  return h
}

const reached = (h: Harness): readonly string[] => h.sends.map((s) => s.targetId).toSorted()

function stop(h: Harness, caller: typeof ALICE, deviceId: number, stopped = true) {
  return h.center.buildProvider().setMyDeviceStop({ deviceId, stopped, caller })
}

async function history(h: Harness) {
  const { entries } = await h.center
    .buildProvider()
    .getHistory({ caller: ADMIN, filter: { limit: 50 } })
  return entries
}

describe('a camera a person stopped for themselves', () => {
  it('is silent on their phone only: not on another person’s, not on a shared destination', async () => {
    const h = await start()
    await stop(h, ALICE, 104)

    h.center.onObjectEventPersisted(event({ deviceId: 104 }))
    await h.settle()
    await h.tick(T0 + 30_000)

    expect(reached(h)).toEqual(['bob-phone', 'hallway-screen'])
  })

  it('the history says why, and the line carries the camera', async () => {
    const h = await start()
    await stop(h, ALICE, 104)
    h.center.onObjectEventPersisted(event({ deviceId: 104 }))
    await h.settle()
    await h.tick(T0 + 30_000)

    const entries = await history(h)
    expect(entries.find((e) => e.targetId === 'alice-phone')?.stoppedByRecipient).toBe(true)
    expect(entries.find((e) => e.targetId === 'bob-phone')?.stoppedByRecipient).toBeUndefined()
    const lines = h.linesOf('notification not sent: its recipient stopped this camera')
    expect(lines.map((l) => l.tags)).toEqual([{ deviceId: 104 }])
  })

  it('leaves the other cameras of the same rule alone, and starting again restores it', async () => {
    const h = await start({ targets: [{ targetId: 'alice-phone' }] })
    await stop(h, ALICE, 104)
    h.center.onObjectEventPersisted(event({ deviceId: 104, trackId: 'a' }))
    h.center.onObjectEventPersisted(event({ deviceId: 105, trackId: 'b' }))
    await h.settle()
    await h.tick(T0 + 30_000)
    expect(h.sends).toHaveLength(1)

    await stop(h, ALICE, 104, false)
    h.setNow(T0 + 200_000)
    h.center.onObjectEventPersisted(event({ deviceId: 104, trackId: 'c', timestamp: T0 + 200_000 }))
    await h.settle()
    await h.tick(T0 + 230_000)
    expect(h.sends).toHaveLength(2)
  })

  it('survives a restart', async () => {
    const h = await start({ targets: [{ targetId: 'alice-phone' }] })
    await stop(h, ALICE, 104)
    await h.center.stop()
    live.length = 0

    const again = harness({ world: h.world, startAt: T0 + 100_000 })
    await again.center.start({ evaluation: true })
    await again.center.whenHydrated()
    again.center.onObjectEventPersisted(event({ deviceId: 104, timestamp: T0 + 100_000 }))
    await again.settle()
    await again.tick(T0 + 130_000)

    expect(ncTable(again.world, 'outbox').size).toBe(1)
    expect(again.sends).toEqual([])
  })

  it('goes away when the camera is removed', async () => {
    const h = await start()
    await stop(h, ALICE, 104)
    await h.center.removeDeviceData(104)
    const mine = await h.center.buildProvider().listMyDeviceStops({ caller: ALICE })
    expect(mine.stoppedDeviceIds).toEqual([])
  })

  it('owes no digest: a snooze of the same person counts nothing of it', async () => {
    for (const groupingSec of [undefined, 20]) {
      const h = await start({ targets: [{ targetId: 'alice-phone' }], groupingSec })
      await h.center.buildProvider().createSnooze({
        caller: ALICE,
        snooze: {
          scope: 'device',
          deviceId: 104,
          durationMinutes: 60,
          global: false,
          summary: true,
        },
      })
      await stop(h, ALICE, 104)
      h.center.onObjectEventPersisted(event({ deviceId: 104 }))
      await h.settle()
      await h.tick(T0 + 30_000)
      await h.tick(T0 + 60_000)

      expect(ncTable(h.world, 'snooze-suppressed').size).toBe(0)
      expect((await history(h)).map((e) => e.stoppedByRecipient)).toEqual([true])
      expect(h.sends).toEqual([])
    }
  })

  it('never silences an alarm rule: a detection rule that sets off the panel still notifies', async () => {
    for (const [actionId, sent] of [
      ['switch.on', 0],
      ['alarm.trigger', 1],
    ] as const) {
      const h = await start({
        targets: [{ targetId: 'alice-phone' }],
        actions: { onTrigger: [capAction(900, actionId)] },
      })
      await stop(h, ALICE, 104)
      h.center.onObjectEventPersisted(event({ deviceId: 104 }))
      await h.settle()
      await h.tick(T0 + 30_000)
      expect(h.sends).toHaveLength(sent)
    }
  })

  it('a burst grouped into one message loses only the stopped camera, for that person', async () => {
    const h = await start({
      delivery: 'system-event',
      conditions: { systemEvent: { kinds: ['device-offline'] } },
      groupWithinSec: 5,
      throttle: { cooldownSec: 0, scope: 'rule-device' },
      targets: [{ targetId: 'alice-phone' }, { targetId: 'bob-phone' }],
    })
    await stop(h, ALICE, 104)
    for (const id of [104, 105]) h.center.onSystemEvent(online(id))
    await new Promise((resolve) => setTimeout(resolve, 30))
    await h.settle()
    for (const id of [104, 105]) h.center.onSystemEvent(offline(id))
    await vi.waitFor(() => expect(ncTable(h.world, 'outbox').size).toBe(4))
    await h.tick(T0 + 6_000)

    const titleOf = (targetId: string) =>
      h.sends.filter((s) => s.targetId === targetId).map((s) => s.notification.title)
    expect(titleOf('bob-phone')).toEqual(['2 devices offline'])
    expect(titleOf('alice-phone')).toHaveLength(1)
    expect(titleOf('alice-phone')).not.toEqual(['2 devices offline'])
    const stopped = (await history(h)).filter((e) => e.stoppedByRecipient === true)
    expect(stopped.map((e) => [e.targetId, e.deviceId])).toEqual([['alice-phone', 104]])
  })

  it('a target catalog that cannot be read silences nobody, and says so', async () => {
    let down = false
    const h = harness({
      targetCacheTtlMs: 0,
      listTargets: async () => {
        if (down) throw new Error('catalog down')
        return TARGETS
      },
    })
    await h.center.start({ evaluation: true })
    await h.center.whenHydrated()
    await h.center.buildProvider().createRule({
      caller: ADMIN,
      rule: rule({
        groupingSec: undefined,
        delivery: 'system-event',
        conditions: { systemEvent: { kinds: ['device-offline'] } },
        groupWithinSec: 5,
        throttle: { cooldownSec: 0, scope: 'rule-device' },
        targets: [{ targetId: 'alice-phone' }],
      }),
    })
    await stop(h, ALICE, 104)
    for (const id of [104, 105]) h.center.onSystemEvent(online(id))
    await new Promise((resolve) => setTimeout(resolve, 30))
    await h.settle()
    for (const id of [104, 105]) h.center.onSystemEvent(offline(id))
    await vi.waitFor(() => expect(ncTable(h.world, 'outbox').size).toBe(2))
    down = true
    await h.tick(T0 + 6_000)
    down = false
    await h.tick(T0 + 600_000)

    expect(h.sends.map((s) => s.notification.title)).toEqual(['2 devices offline'])
    const lines = h.linesOf('the owner of a target could not be read: a stopped camera is kept')
    expect(lines.map((l) => l.tags)).toEqual([{ deviceId: 104 }])
  })
})

describe('listMyDeviceStops / setMyDeviceStop', () => {
  it('answers the caller’s own stops and the house-wide ones apart, only of cameras they may see', async () => {
    const h = await start()
    const provider = h.center.buildProvider()
    await stop(h, ALICE, 104)
    await stop(h, BOB, 105)
    await provider.setDeviceMuted({ deviceId: 105, muted: true })
    await provider.setDeviceMuted({ deviceId: 999, muted: true })

    expect(await provider.listMyDeviceStops({ caller: ALICE })).toEqual({
      stoppedDeviceIds: [104],
      mutedForAllDeviceIds: [105],
    })
    // A camera they may no longer see leaves both lists.
    expect(
      await provider.listMyDeviceStops({ caller: { ...ALICE, viewableDevices: [105] } }),
    ).toEqual({ stoppedDeviceIds: [], mutedForAllDeviceIds: [105] })
  })

  it('refuses a camera the caller may not see, and stores nothing', async () => {
    const h = await start()
    await expect(stop(h, ALICE, 999)).rejects.toThrow('not available')
    expect(ncTable(h.world, 'my-device-stops').size).toBe(0)
  })

  it('refuses an id that is no device, 0 included, even to an administrator; a stop can always end', async () => {
    const h = await start()
    const root = { ...ADMIN, interactive: true as const }
    const provider = h.center.buildProvider()
    for (const deviceId of [0, -1, 999]) {
      await expect(
        provider.setMyDeviceStop({ deviceId, stopped: true, caller: root }),
      ).rejects.toThrow('not available')
    }
    expect(ncTable(h.world, 'my-device-stops').size).toBe(0)
    await provider.setMyDeviceStop({ deviceId: 999, stopped: false, caller: root })
    await provider.setMyDeviceStop({ deviceId: 104, stopped: true, caller: root })
    expect((await provider.listMyDeviceStops({ caller: root })).stoppedDeviceIds).toEqual([104])
  })

  it('a device added since the last read is found; a list that cannot be read is no "no"', async () => {
    let read: () => Promise<readonly NcDeviceIdentity[]> = async () => cameraIdentities(104)
    const h = harness({ listDeviceIdentities: () => read() })
    await h.center.start({ evaluation: true })
    await h.center.whenHydrated()
    read = async () => {
      throw new Error('the device list is away')
    }
    await expect(stop(h, ALICE, 105)).rejects.toThrow('try again')
    read = async () => cameraIdentities(104, 105)
    await expect(stop(h, ALICE, 105)).resolves.toEqual({ success: true })
  })

  it('answers a signed-in person only: not a device, a share link, a token or a call for them', async () => {
    const h = await start()
    const provider = h.center.buildProvider()
    const { features: _features, ...unstamped } = ALICE
    const refused: readonly CapCaller[] = [
      unstamped,
      ADMIN,
      { ...ALICE, viaToken: true },
      { ...ALICE, shareView: true },
      { ...ALICE, deviceBinding: 7 },
      { ...ADMIN, interactive: true as const, viaToken: true },
    ]
    for (const caller of refused) {
      await expect(provider.listMyDeviceStops({ caller })).rejects.toThrow('signed-in person')
      await expect(
        provider.setMyDeviceStop({ deviceId: 104, stopped: true, caller }),
      ).rejects.toThrow('signed-in person')
    }
    expect(ncTable(h.world, 'my-device-stops').size).toBe(0)
  })

  it('does not touch the house-wide mute the alarm and the camera switches read', async () => {
    const h = await start()
    await stop(h, ALICE, 104)
    expect(await h.center.buildProvider().listDeviceMutes({})).toEqual({ mutedDeviceIds: [] })
  })
})
